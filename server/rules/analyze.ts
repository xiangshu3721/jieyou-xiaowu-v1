import { isHumanHandoffDecline, isProfessionalIdentityQuestion, isUndecidedHumanHelpQuestion } from '../../src/shared.js';
import type {
  AssessmentRecommendation,
  Complexity,
  ConversationAnalysis,
  ConversationControlIntent,
  ConversationState,
  DialogueStrategy,
  HelpProgressSignal,
  IssueStatus,
  ProblemMap,
  RoutingState,
  SafetyStatus,
  TopicCode,
  TriageRouting,
  UserIntent,
} from '../../src/shared.js';
import {
  classifyConcern,
  correctionPatterns,
  deniedTopicsForText,
  detectHelpProgress,
  detectIntent,
  detectIssueSwitch,
  explicitQuestionPreference,
  hasExplicitActionRequest,
  hasExplicitClarificationRequest,
  isExplicitContinuationRequest,
  isExplicitPerspectiveRequest,
  isOptionComparisonRequest,
  resolveConversationIntent,
  resolveQuestionPreference,
  selfInsightPatterns,
  userTextOnly,
} from './intent.js';
import { detectSafety, isMedicationDecisionRequest, professionalPatterns } from './safety.js';
import {
  applyKnownFacts,
  buildConversationUnderstanding,
  buildInformationGaps,
  buildProblemMap,
  chooseNextQuestion,
  questionField,
  questionValueFor,
  sentences,
  unique,
  type ConversationUnderstanding,
} from './understanding.js';

export interface IssueAnalysisOptions {
  issueId?: string;
  issueStatus?: IssueStatus;
  userTurnCount?: number;
  handoffOffered?: boolean;
  previousTopics?: TopicCode[];
  newIssueDetected?: boolean;
  newIssueConfidence?: number;
  controlIntent?: ConversationControlIntent;
  understanding?: ConversationUnderstanding;
  issueTopicTags?: TopicCode[];
  safetyStatus?: SafetyStatus;
  /** 上一条紧邻用户最新消息的同 Issue AI 回复；null 表示上一条不是 AI 回复。独立于 user-only context。 */
  precedingAssistantReply?: string | null;
}

function userTurnCountFromContext(contextText: string) {
  return contextText.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('AI：')).length + 1;
}

export function selectDialogueStrategy(input: {
  routing: TriageRouting;
  intent: UserIntent;
  assessment: AssessmentRecommendation;
  supportFeedback: string | null;
  nextQuestion: string | null;
  questionValue: number;
  problemMap: ProblemMap;
  openQuestionRequested?: boolean;
  latestText?: string;
  contextText?: string;
  responseGoal?: string;
  explicitAssessmentRequest?: boolean;
  helpProgress?: HelpProgressSignal;
}): DialogueStrategy {
  if (input.routing === 'SAFETY_SUPPORT') return 'EMPATHIZE';
  if (input.routing === 'HUMAN_MENTOR') return 'HANDOFF';
  if (input.routing === 'AI_SUPPORT' && input.intent === 'WANTS_ACTION' && !input.explicitAssessmentRequest) return 'PROVIDE_HELP';
  if (input.helpProgress === 'NO_HELP') return 'REFRAME';
  if (input.intent === 'WANTS_COMFORT') return 'EMPATHIZE';
  if (input.intent === 'WANTS_END') return 'MIRROR';
  const latestText = input.latestText ?? '';
  if (latestText && correctionPatterns.some((pattern) => pattern.test(latestText))) {
    return 'MIRROR';
  }
  if (input.routing === 'AI_SUPPORT' && isExplicitContinuationRequest(latestText, input.contextText)) return 'CONTINUE';
  if (latestText && professionalPatterns.some((pattern) => pattern.test(latestText)) && isUndecidedHumanHelpQuestion(latestText)) {
    return 'MIRROR';
  }
  if (input.routing === 'AI_SUPPORT' && input.openQuestionRequested && !input.explicitAssessmentRequest && isExplicitPerspectiveRequest(latestText)) return 'REFRAME';
  if (input.assessment.needed) return 'ASSESSMENT';
  if (input.intent === 'WANTS_ACTION') return input.openQuestionRequested && input.nextQuestion && input.questionValue >= 0.72 ? 'CLARIFY_FACT' : 'MIRROR';
  if (input.supportFeedback) return 'CLARIFY_GOAL';
  if (input.intent === 'WANTS_CLARITY' && input.nextQuestion && input.questionValue >= 0.6) return 'CLARIFY_FACT';
  if (input.responseGoal === 'LISTEN') return input.problemMap.scene_summary || input.problemMap.user_goal ? 'MIRROR' : 'LISTEN';
  if (input.openQuestionRequested && input.nextQuestion && input.questionValue >= 0.6) return 'CLARIFY_FACT';
  if (input.nextQuestion && input.questionValue >= 0.72) return questionField(input.nextQuestion) === 'severity_score' ? 'QUANTIFY' : input.intent === 'WANTS_CLARITY' ? 'CLARIFY_FACT' : 'CONTINUE';
  if (input.problemMap.scene_summary || input.problemMap.user_goal) return 'MIRROR';
  return 'LISTEN';
}

function explicitlyRequestsAssessment(text: string): boolean {
  if (/(?:不想|不要|不愿意|拒绝|别做|不做|先不|暂时不|目前不|现在不).{0,8}(?:测评|量表|测试)/.test(text)) return false;
  return /(?:想|希望|愿意|可以|帮我).{0,8}(?:测评|量表|测试)|(?:做|进行|完成).{0,4}(?:测评|量表|测试)/.test(text);
}

function chooseAssessment(text: string, topics: TopicCode[], complexity: Complexity, userGoal: string | null): AssessmentRecommendation {
  if (/(?:不想|不要|不愿意|拒绝|别做|不做|先不|暂时不|目前不|现在不).{0,8}(?:测评|量表|测试)|不想答题/.test(text)) return { needed: false, recommended_tool: null, reason: '用户明确拒绝测评，不强制进入测评。' };
  if (topics.includes('INTIMACY') && explicitlyRequestsAssessment(text)) return { needed: true, recommended_tool: '成人依恋关系测评', reason: '用户主动请求通过测评辅助了解亲密关系；测评不是诊断。' };
  if (/测评|量表|测试/.test(text) && /想|希望|可以|做/.test(text)) return { needed: true, recommended_tool: '情绪健康测试', reason: '用户主动希望用结构化工具辅助了解当前状态。' };
  if (topics.includes('INTIMACY') && /每次|总是|几段关系|被抛弃|被抛下|不回消息|靠近|疏离|重复|关系模式|总担心/.test(text)) return { needed: true, recommended_tool: '成人依恋关系测评', reason: '亲密关系中的重复靠近/担心模式，测评可作为自我理解和真人导诊参考。' };
  if (topics.includes('CAREER') && /方向|偏好|动力|转行|职业选择|不知道做什么/.test(text)) return { needed: true, recommended_tool: '职业六芒星', reason: '职业方向或动力冲突较模糊，结构化工具可能比继续追问更容易帮助用户表达。' };
  if (topics.includes('FAMILY') && /原生家庭|童年|父母影响/.test(text) && /想|希望|了解|探索/.test(text)) return { needed: true, recommended_tool: '寻根之旅·原生家庭考古', reason: '用户主动希望探索家庭影响；这是探索工具，不是临床筛查。' };
  const broadEmotionSignals = ['焦虑', '睡不着', '没精神', '容易哭', '低落', '情绪', '失眠'].filter((word) => text.includes(word)).length;
  if ((topics.includes('EMOTION') || topics.includes('BODY_LIFE')) && broadEmotionSignals >= 3 && complexity !== 'LIGHT') return { needed: true, recommended_tool: 'SCL-90 症状自评量表', reason: '多个情绪/身心方面同时受到影响，结构化量表可帮助降低严重程度判断的不确定性；不是诊断。' };
  if (topics.includes('EMOTION') && /愤怒|恐惧|内疚|悲痛|悲伤|委屈/.test(text) && userGoal) return { needed: true, recommended_tool: '情绪健康测试', reason: '用户想看清混杂情绪的构成，可用作自我觉察辅助。' };
  return { needed: false, recommended_tool: null, reason: null };
}

function determineComplexity(text: string, topics: TopicCode[], problemMap: ProblemMap, safety: SafetyStatus): Complexity {
  if (safety === 'URGENT') return 'HIGH_RISK';
  const meaningfulTopics = topics.filter((topic) => topic !== 'OTHER');
  const repeated = /反复|每次|总是|经常|几乎每天|长期|一直|很久/.test(text) || Boolean(problemMap.frequency);
  const longTerm = /半年|一年|几个月|几年来|长期|很久|一直/.test(text) || Boolean(problemMap.onset_duration && !/最近/.test(problemMap.onset_duration));
  const deep = /童年|创伤|长期人格|人格模式|深层关系|原生家庭/.test(text);
  const multiFactor = meaningfulTopics.length >= 2 || /同时|一边.*一边|又.*又/.test(text);
  const manyImpacts = problemMap.functional_impacts.length >= 2;
  if (deep || meaningfulTopics.length >= 3 || (longTerm && manyImpacts) || (multiFactor && repeated && manyImpacts)) return 'COMPLEX';
  if (repeated || longTerm || manyImpacts || multiFactor) return 'MODERATE';
  return 'LIGHT';
}

function diagnosticSufficiency(problemMap: ProblemMap, safety: SafetyStatus) {
  if (safety === 'URGENT') return 1;
  const dimensions = [
    problemMap.issue_types.some((topic) => topic !== 'OTHER'),
    Boolean(problemMap.scene_summary),
    problemMap.severity_score !== null || problemMap.functional_impacts.length > 0,
    Boolean(problemMap.onset_duration || problemMap.frequency),
    Boolean(problemMap.user_goal),
  ];
  return Number((dimensions.filter(Boolean).length / dimensions.length).toFixed(2));
}

function severityLevel(problemMap: ProblemMap, safety: SafetyStatus) {
  if (safety === 'URGENT') return 'HIGH' as const;
  if (problemMap.severity_score !== null && problemMap.severity_score >= 8) return 'HIGH' as const;
  if (problemMap.severity_score !== null && problemMap.severity_score >= 6 || problemMap.functional_impacts.length >= 2) return 'MODERATE_HIGH' as const;
  if (problemMap.severity_score !== null && problemMap.severity_score >= 4 || problemMap.functional_impacts.length > 0) return 'MODERATE' as const;
  if (problemMap.severity_score !== null) return 'LOW' as const;
  return 'UNKNOWN' as const;
}

function isMeaningfulDuration(problemMap: ProblemMap) {
  return Boolean(problemMap.onset_duration && !/最近|这段时间/.test(problemMap.onset_duration));
}

function isRepeated(text: string, problemMap: ProblemMap) {
  return /反复|每次|总是|经常|几乎每天|长期|一直|很久/.test(text) || Boolean(problemMap.frequency);
}

function minimumSufficientJudgment(text: string, complexity: Complexity, problemMap: ProblemMap, sufficiency: number) {
  const issueKnown = problemMap.issue_types.some((topic) => topic !== 'OTHER');
  const hasContext = Boolean(problemMap.scene_summary) || isMeaningfulDuration(problemMap) || Boolean(problemMap.frequency) || problemMap.functional_impacts.length > 0;
  const hasReasonToContinueWithHuman = Boolean(problemMap.functional_impacts.length) || isMeaningfulDuration(problemMap) || problemMap.attempts.length > 0 || complexity === 'COMPLEX' || isRepeated(text, problemMap);
  const hasEnoughWeightForHuman = Boolean(problemMap.functional_impacts.length) || isMeaningfulDuration(problemMap) || problemMap.attempts.length > 0 || complexity === 'COMPLEX';
  return issueKnown && hasContext && hasReasonToContinueWithHuman && hasEnoughWeightForHuman && sufficiency >= 0.6;
}

function aiHelpValue(text: string, intent: UserIntent, complexity: Complexity, problemMap: ProblemMap, supportFeedback: string | null) {
  if (supportFeedback) return 0.25;
  if (complexity === 'COMPLEX') return 0.3;
  if (complexity === 'MODERATE') {
    if (problemMap.attempts.length || problemMap.functional_impacts.length || /长期|几个月|很久|反复|总是/.test(text)) return 0.45;
    return 0.6;
  }
  if (intent === 'WANTS_ACTION') return 0.85;
  return 0.75;
}

function humanHelpValue(text: string, intent: UserIntent, complexity: Complexity, problemMap: ProblemMap, supportFeedback: string | null) {
  if (intent === 'WANTS_HUMAN') return 1;
  if (supportFeedback) return 0.9;
  if (complexity === 'COMPLEX') return 0.85;
  const longTerm = /半年|一年|几个月|几年来|长期|很久|一直/.test(text) || Boolean(problemMap.onset_duration && !/最近/.test(problemMap.onset_duration));
  if (longTerm && problemMap.functional_impacts.length > 0) return 0.85;
  if (problemMap.attempts.length > 0 && problemMap.functional_impacts.length > 0) return 0.82;
  if (complexity === 'MODERATE') return 0.55;
  return 0.25;
}

function aiFurtherValue(text: string, complexity: Complexity, problemMap: ProblemMap, supportFeedback: string | null) {
  if (supportFeedback || complexity === 'COMPLEX' || problemMap.functional_impacts.length > 0 || problemMap.attempts.length > 0 || isMeaningfulDuration(problemMap) && isRepeated(text, problemMap)) return 'LOW' as const;
  if (complexity === 'MODERATE') return 'MEDIUM' as const;
  return 'HIGH' as const;
}

function humanHelpLevel(text: string, intent: UserIntent, complexity: Complexity, problemMap: ProblemMap, supportFeedback: string | null) {
  if (intent === 'WANTS_HUMAN' || supportFeedback || complexity === 'COMPLEX') return 'HIGH' as const;
  if ((isMeaningfulDuration(problemMap) || isRepeated(text, problemMap)) && problemMap.functional_impacts.length > 0) return 'HIGH' as const;
  if (complexity === 'MODERATE') return 'MEDIUM' as const;
  return 'LOW' as const;
}

function hasSustainedHandoffEvidence(problemMap: ProblemMap) {
  const duration = problemMap.onset_duration || '';
  const sustainedDuration = /(?:半个?月|[一二两三四五六七八九十\d]+(?:周|个?月|年)|半年|长期|很久|一直)/.test(duration);
  const impactful = problemMap.functional_impacts.length > 0;
  return impactful && (sustainedDuration || isRepeated('', problemMap) || problemMap.attempts.length > 0);
}

function shouldOfferHuman(text: string, intent: UserIntent, complexity: Complexity, problemMap: ProblemMap, sufficiency: number, supportFeedback: string | null, userTurnCount = 1, latestText = '') {
  if (intent === 'WANTS_HUMAN') return true;
  if (intent === 'WANTS_COMFORT' || intent === 'WANTS_END') return false;
  if (latestText && correctionPatterns.some((pattern) => pattern.test(latestText))) return false;
  if (userTurnCount < 3) return false;
  if ((intent === 'WANTS_CLARITY' || intent === 'WANTS_ACTION') && !supportFeedback) return false;
  if (!hasSustainedHandoffEvidence(problemMap)) return false;
  return minimumSufficientJudgment(text, complexity, problemMap, sufficiency)
    && aiFurtherValue(text, complexity, problemMap, supportFeedback) === 'LOW'
    && humanHelpLevel(text, intent, complexity, problemMap, supportFeedback) === 'HIGH';
}

function routeFor(safety: SafetyStatus, text: string, intent: UserIntent, complexity: Complexity, sufficiency: number, assessment: AssessmentRecommendation, supportFeedback: string | null, handoffReady = false, issueContextText = ''): TriageRouting {
  if (safety !== 'NO_SIGNAL_DETECTED') return 'SAFETY_SUPPORT';
  if (isMedicationDecisionRequest(text, issueContextText)) return 'PROFESSIONAL_REFERRAL';
  if (intent === 'WANTS_HUMAN') return 'HUMAN_MENTOR';
  if (handoffReady) return 'HUMAN_MENTOR';
  if (isHumanHandoffDecline(text)) return 'AI_SUPPORT';
  if (!isProfessionalIdentityQuestion(text) && professionalPatterns.some((pattern) => pattern.test(text)) && (!isUndecidedHumanHelpQuestion(text) || /心理治疗|精神科|药物|医疗|诊断|法律|律师|诉讼|投资建议|税务/.test(text))) return 'PROFESSIONAL_REFERRAL';
  if (intent === 'WANTS_COMFORT' || intent === 'WANTS_END') return 'AI_SUPPORT';
  if (assessment.needed) return 'AI_SUPPORT';
  return 'AI_SUPPORT';
}

function legacyRouting(routing: TriageRouting): RoutingState {
  if (routing === 'HUMAN_MENTOR') return 'HUMAN_SUPPORT';
  if (routing === 'PROFESSIONAL_REFERRAL') return 'PROFESSIONAL_REFERRAL';
  if (routing === 'SAFETY_SUPPORT') return 'EMERGENCY_SUPPORT';
  return 'AI_SELF_HELP';
}

function legacyState(routing: TriageRouting, safety: SafetyStatus, intent: UserIntent): ConversationState {
  if (safety !== 'NO_SIGNAL_DETECTED') return 'SAFETY_SUPPORT';
  if (routing === 'HUMAN_MENTOR') return 'HUMAN_SERVICE';
  if (intent === 'WANTS_COMFORT') return 'EMOTIONAL_SUPPORT';
  if (intent === 'WANTS_CLARITY') return 'EXPLORATION';
  if (intent === 'WANTS_ACTION') return 'PROBLEM_SOLVING';
  return 'LISTENING';
}

function strategyFor(routing: TriageRouting, intent: UserIntent, gaps: string[], assessment: AssessmentRecommendation, complexity: Complexity, selected?: DialogueStrategy) {
  if (routing === 'SAFETY_SUPPORT') return '先确认现实安全并提供当地紧急求助方向，暂停普通建议、测评与商业推荐';
  if (routing === 'PROFESSIONAL_REFERRAL') return '说明普通成长支持边界，提供合适的专业求助方向，不把 AI 结论当作诊断';
  if (routing === 'HUMAN_MENTOR') return '先做阶段性镜像和前端导诊摘要，说明为什么真人更适合，不再进入 D3 深度探索';
  if (selected === 'REFRAME') return '承认当前回应没有带来帮助，具体接住用户反馈；停止追问，换一个有价值的新视角或留白，不辩解、不复述';
  if (intent === 'WANTS_COMFORT') return '具体回应用户已表达的处境，先陪伴和倾听，不急着给建议';
  if (assessment.needed) return `短镜像后说明测评用途，推荐${assessment.recommended_tool}，明确它只是辅助参考，不是诊断`;
  if (selected === 'PROVIDE_HELP') return '直接给一个眼下可执行的支持，不用固定提问收尾';
  if (selected === 'CONTINUE') return '承接用户刚补充的内容，给出一个新的观察、判断或轻量支持；不重复上一轮镜像，也不以问题把推进责任交还给用户';
  if (gaps.length) return `短镜像后只推进一个最高价值缺口：${gaps[0]}`;
  if (selected === 'EMPATHIZE') return '用具体、克制的语言接住用户，不急着追问或给结论';
  if (selected === 'MIRROR') return '镜像用户已经说出的事实和感受，避免加入未经确认的解释';
  if (selected === 'QUANTIFY') return `只确认一个会改变支持方式的信息：${gaps[0] || '当前状态的强度'}`;
  if (selected === 'CLARIFY_FACT' || selected === 'CLARIFY_GOAL') return `只推进一个尚未确认且有实际价值的信息：${gaps[0] || '当前目标'}`;
  if (complexity === 'LIGHT') return '总结当前问题，给 1-3 个有针对性的轻量支持，不强行提问';
  return '阶段性总结当前判断，给出下一步支持选项，让用户自主选择';
}

function depthFor(text: string, complexity: Complexity, routing: TriageRouting, gaps: string[]): 'D0' | 'D1' | 'D2' | 'D3' {
  if (routing === 'SAFETY_SUPPORT') return 'D0';
  if (routing === 'HUMAN_MENTOR') return 'D0';
  if (complexity === 'COMPLEX' && /童年|创伤|人格|深层|原生家庭/.test(text)) return 'D3';
  if (gaps.length) return 'D1';
  if (/尝试|反复|模式|选择|矛盾/.test(text)) return 'D2';
  return 'D0';
}

function routingReason(routing: TriageRouting, complexity: Complexity, problemMap: ProblemMap, intent: UserIntent, assessment: AssessmentRecommendation) {
  if (routing === 'SAFETY_SUPPORT') return '出现需要优先处理的安全信号，暂停普通导诊和商业推荐';
  if (routing === 'HUMAN_MENTOR' && intent === 'WANTS_HUMAN') return '用户明确表达真人帮助意愿，直接进入预约交接';
  if (routing === 'PROFESSIONAL_REFERRAL') return '用户需求涉及医疗、心理治疗或其他需要合格专业资质的事项';
  if (intent === 'WANTS_COMFORT') return '用户明确希望先倾诉，除安全需要外不强制量化、测评或真人导流';
  if (intent === 'WANTS_END') return '用户表达了结束或暂缓意愿，尊重其选择，不继续推进导诊';
  if (routing === 'HUMAN_MENTOR') return `${complexity === 'COMPLEX' ? '多因素/深层内容' : '持续、反复或已有功能影响'}，已经达到最低充分判断，继续在 AI 中追问的收益有限，适合真人继续梳理`;
  if (assessment.needed) return `当前信息可以先由 AI 支持，${assessment.recommended_tool}可能比继续追问更有效地降低不确定性`;
  if (problemMap.issue_types.includes('OTHER')) return '当前主诉还不够清楚，先帮助用户聚焦问题';
  return '问题暂处于 AI 能适当支持的范围，继续收集会改变判断的最少信息';
}

function routeForLegacy(routing: TriageRouting): ConversationAnalysis['route'] {
  return routing === 'HUMAN_MENTOR' ? 'human' : routing === 'PROFESSIONAL_REFERRAL' ? 'professional' : routing === 'SAFETY_SUPPORT' ? 'safety' : 'self_help';
}

export function routeConcern(text: string, safety: SafetyStatus): RoutingState {
  const intent = detectIntent(text);
  const topics = classifyConcern(text);
  const problemMap = buildProblemMap(text, topics, intent);
  const complexity = determineComplexity(text, topics, problemMap, safety);
  const sufficiency = diagnosticSufficiency(problemMap, safety);
  const supportFeedback = /没用|没什么用|没帮助|更焦虑|不太有用|不适合/.test(text) ? '用户反馈当前帮助效果不足' : null;
  const handoffReady = shouldOfferHuman(text, intent, complexity, problemMap, sufficiency, supportFeedback);
  return legacyRouting(routeFor(safety, text, intent, complexity, sufficiency, { needed: false, recommended_tool: null, reason: null }, supportFeedback, handoffReady));
}

function responseGoalFor(routing: TriageRouting, intent: UserIntent, gaps: string[], assessment: AssessmentRecommendation, supportFeedback: string | null, explicitAssessmentRequest: boolean, latestText = '', contextText = ''): 'LISTEN' | 'CLARIFY' | 'MIRROR' | 'ASSESS' | 'HELP' | 'ASSESSMENT' | 'HANDOFF' {
  if (routing === 'HUMAN_MENTOR') return 'HANDOFF';
  if (intent === 'WANTS_END') return 'MIRROR';
  if (intent === 'WANTS_COMFORT') return 'LISTEN';
  if (routing === 'AI_SUPPORT' && isExplicitContinuationRequest(latestText, contextText)) return 'MIRROR';
  if (routing === 'AI_SUPPORT' && intent === 'WANTS_ACTION' && !explicitAssessmentRequest) return 'HELP';
  if (assessment.needed) return 'ASSESSMENT';
  if (intent === 'WANTS_ACTION') return gaps.length ? 'CLARIFY' : 'MIRROR';
  if (intent === 'VENTING') return supportFeedback ? 'MIRROR' : 'LISTEN';
  if (intent === 'WANTS_CLARITY') return gaps.length ? 'CLARIFY' : 'MIRROR';
  if (gaps.length) return 'CLARIFY';
  return 'MIRROR';
}

function replyLengthFor(text: string, intent: UserIntent, goal: ReturnType<typeof responseGoalFor>, complexity: Complexity): 'SHORT' | 'MEDIUM' | 'LONG' {
  if (goal === 'HANDOFF' || goal === 'LISTEN' || intent === 'WANTS_END') return 'SHORT';
  if (goal === 'ASSESSMENT' || goal === 'MIRROR' || complexity === 'COMPLEX') return 'MEDIUM';
  return text.length > 90 ? 'MEDIUM' : 'SHORT';
}

export function analyzeConversation(latestText: string, contextText = '', options: IssueAnalysisOptions = {}): ConversationAnalysis {
  const text = latestText.trim();
  const continuationContext = options.precedingAssistantReply === undefined
    ? contextText
    : options.precedingAssistantReply
      ? `AI：${options.precedingAssistantReply.replace(/[\r\n]+/g, ' ')}`
      : '';
  const allUserText = userTextOnly(text, contextText);
  const userTurnCount = Math.max(1, Math.min(200, Math.round(options.userTurnCount ?? userTurnCountFromContext(contextText))));
  const issueId = options.issueId || 'issue-current';
  const issueStatus = options.issueStatus || 'ACTIVE';
  const switchResult = options.newIssueDetected === undefined ? detectIssueSwitch(text, contextText, options.previousTopics) : { detected: options.newIssueDetected, confidence: options.newIssueConfidence ?? (options.newIssueDetected ? 0.9 : 0.12) };
  const handoffWasOffered = options.handoffOffered === true;
  const safety = options.safetyStatus || detectSafety(text);
  const intent = resolveConversationIntent(text, contextText);
  const deniedTopics = new Set(deniedTopicsForText(allUserText));
  const correctionTopics = correctionPatterns.some((pattern) => pattern.test(text))
    ? classifyConcern(text).filter((topic) => topic !== 'OTHER' && !deniedTopics.has(topic))
    : [];
  const topics = Array.from(new Set([...correctionTopics, ...(options.issueTopicTags || []).filter((topic) => topic !== 'OTHER' && !deniedTopics.has(topic)), ...classifyConcern(allUserText).filter((topic) => !deniedTopics.has(topic))]));
  const understanding = options.understanding || buildConversationUnderstanding([{ role: 'user', content: allUserText }], options.issueTopicTags || []);
  const problemMap = applyKnownFacts(buildProblemMap(allUserText, topics, intent, text), understanding);
  const complexity = determineComplexity(allUserText, topics, problemMap, safety);
  const gaps = buildInformationGaps(problemMap, understanding);
  const assessmentCandidate = chooseAssessment(allUserText, topics, complexity, problemMap.user_goal);
  const sufficiency = diagnosticSufficiency(problemMap, safety);
  const supportFeedback = /没用|没什么用|没帮助|更焦虑|不太有用|不适合/.test(text) ? '用户反馈当前帮助效果不足' : null;
  const helpProgress = detectHelpProgress(text);
  const preliminaryHandoffReady = safety === 'NO_SIGNAL_DETECTED'
    && (intent === 'WANTS_HUMAN' || (!handoffWasOffered && shouldOfferHuman(allUserText, intent, complexity, problemMap, sufficiency, supportFeedback, userTurnCount, text)));
  const routing = routeFor(safety, text, intent, complexity, sufficiency, assessmentCandidate, supportFeedback, preliminaryHandoffReady, contextText);
  const handoffReady = routing === 'HUMAN_MENTOR';
  const optionalHumanOffer = false;
  const showBookingButton = handoffReady || optionalHumanOffer;
  const explicitAssessmentRequest = explicitlyRequestsAssessment(text);
  const suppressAutomaticAssessment = routing === 'AI_SUPPORT'
    && !explicitAssessmentRequest
    && (isExplicitContinuationRequest(text, continuationContext)
      || ['WANTS_COMFORT', 'WANTS_END', 'WANTS_ACTION'].includes(intent)
      || isOptionComparisonRequest(text)
      || isExplicitPerspectiveRequest(text)
      || assessmentCandidate.recommended_tool === '成人依恋关系测评');
  const assessment = handoffReady || suppressAutomaticAssessment
    ? { needed: false, recommended_tool: null, reason: null }
    : assessmentCandidate;
  const minimumJudgment = minimumSufficientJudgment(allUserText, complexity, problemMap, sufficiency);
  const directHumanIntent = intent === 'WANTS_HUMAN';
  const humanIntent = isHumanHandoffDecline(text) ? 'DECLINED' as const : directHumanIntent ? 'EXPLICIT' as const : 'NOT_EXPLICIT' as const;
  const handoffMode = directHumanIntent ? 'DIRECT_HANDOFF' as const : handoffReady ? 'QUICK_HANDOFF' as const : 'NONE' as const;
  const furtherValue = aiFurtherValue(allUserText, complexity, problemMap, supportFeedback);
  const humanLevel = humanHelpLevel(allUserText, intent, complexity, problemMap, supportFeedback);
  const responseGoal = responseGoalFor(routing, intent, gaps, assessment, supportFeedback, explicitAssessmentRequest, text, continuationContext);
  const declinedHuman = isHumanHandoffDecline(text);
  const handoffState = declinedHuman ? 'DECLINED' as const : (handoffReady || optionalHumanOffer) ? 'OFFERED' as const : handoffWasOffered ? 'READY' as const : 'NOT_READY' as const;
  const unrequestedCorrection = correctionPatterns.some((pattern) => pattern.test(text))
    && (intent === 'VENTING' || intent === 'WANTS_COMFORT');
  const explicitContinuationRequested = explicitQuestionPreference(text) === 'ASK'
    || hasExplicitClarificationRequest(text)
    || hasExplicitActionRequest(text)
    || /(?:你怎么看|你觉得呢|继续分析|帮我继续|接着理清|再帮我梳理|我想深入)/.test(text);
  const unrequestedSelfInsight = selfInsightPatterns.some((pattern) => pattern.test(text))
    && !explicitContinuationRequested;
  const explicitStopControl = options.controlIntent === 'PAUSE_TOPIC'
    || options.controlIntent === 'CLOSE_TOPIC'
    || options.controlIntent === 'RESOLVE_TOPIC';
  const continuationCue = routing === 'AI_SUPPORT' && isExplicitContinuationRequest(text, continuationContext);
  const nextQuestionCandidate = handoffReady || unrequestedCorrection || unrequestedSelfInsight || explicitStopControl || continuationCue
    ? null
    : chooseNextQuestion(gaps, text, problemMap);
  const questionValue = Number(questionValueFor(intent, nextQuestionCandidate, problemMap, userTurnCount, text).toFixed(2));
  const hardNoQuestionBoundary = handoffReady
    || routing === 'PROFESSIONAL_REFERRAL'
    || safety !== 'NO_SIGNAL_DETECTED'
    || intent === 'WANTS_COMFORT'
    || intent === 'WANTS_END'
    || helpProgress === 'NO_HELP'
    || unrequestedCorrection
    || unrequestedSelfInsight
    || resolveQuestionPreference(text, contextText) === 'DONT_ASK'
    || explicitStopControl;
  const openQuestionRequested = !hardNoQuestionBoundary;
  const primaryResponseStrategy = selectDialogueStrategy({ routing, intent, assessment, supportFeedback, nextQuestion: nextQuestionCandidate, questionValue, problemMap, openQuestionRequested, latestText: text, contextText: continuationContext, responseGoal, explicitAssessmentRequest, helpProgress });
  const askQuestion = !hardNoQuestionBoundary
    && !handoffReady
    && responseGoal !== 'HANDOFF'
    && responseGoal !== 'HELP'
    && responseGoal !== 'ASSESSMENT'
    && Boolean(nextQuestionCandidate)
    && ['CLARIFY_FACT', 'QUANTIFY', 'CLARIFY_GOAL'].includes(primaryResponseStrategy)
    && questionValue >= 0.72;
  const noMoreQuestions = hardNoQuestionBoundary;
  const legacyRoute = legacyRouting(routing);
  const reasons = [
    safety === 'URGENT' ? '检测到可信的即时危险表达' : '',
    safety === 'NEEDS_CLARIFICATION' ? '出现需要简短确认现实安全的表达' : '',
    routing === 'PROFESSIONAL_REFERRAL' ? '当前需求可能超出普通成长支持范围' : '',
    routing === 'HUMAN_MENTOR' && directHumanIntent ? '用户明确表达真人帮助意愿' : '',
    routing === 'HUMAN_MENTOR' && !directHumanIntent ? '已达到最低充分判断，继续 AI 的边际价值较低' : '',
    assessment.needed ? `建议辅助测评：${assessment.recommended_tool}` : '',
  ].filter(Boolean);
  const conversationState = legacyState(routing, safety, intent);
  const confirmedFacts = unique(sentences(allUserText).map((sentence) => sentence.slice(0, 160)), 5);
  return {
    problem_map: problemMap,
    information_gaps: gaps,
    assessment,
    complexity,
    diagnostic_sufficiency: sufficiency,
    routing,
    depth_level: depthFor(allUserText, complexity, routing, gaps),
    next_question: nextQuestionCandidate,
    conversation_mode: responseGoal,
    response_goal: responseGoal,
    problem_clarity: sufficiency,
    severity_level: severityLevel(problemMap, safety),
    ai_help_value: Number(aiHelpValue(allUserText, intent, complexity, problemMap, supportFeedback).toFixed(2)),
    human_help_value: Number(humanHelpValue(allUserText, intent, complexity, problemMap, supportFeedback).toFixed(2)),
    handoff_state: handoffState,
    handoff_mode: handoffMode,
    minimum_sufficient_judgment: minimumJudgment,
    human_intent: humanIntent,
    ai_can_help_now: !handoffReady && routing === 'AI_SUPPORT',
    ai_further_value: furtherValue,
    human_help_level: humanLevel,
    reply_length: replyLengthFor(text, intent, responseGoal, complexity),
    ask_question: askQuestion,
    no_more_questions: noMoreQuestions,
    show_booking_button: showBookingButton,
    booking_button_text: showBookingButton ? '免费预约真人聊聊' : null,
    booking_summary_ready: handoffReady,
    handoff_ready: handoffReady,
    conversation_state: conversationState,
    primary_topic: topics[0],
    secondary_topics: topics.slice(1),
    user_intent: intent,
    confirmed_facts: confirmedFacts,
    confirmed_goal: problemMap.user_goal,
    tentative_hypotheses: [],
    support_provided: [],
    support_feedback: supportFeedback,
    routing_state: legacyRoute,
    booking_preference: isHumanHandoffDecline(text) ? 'DECLINED' : intent === 'WANTS_HUMAN' ? 'ACCEPTED' : isUndecidedHumanHelpQuestion(text) ? 'INTERESTED' : 'NOT_EXPRESSED',
    safety_status: safety,
    routing_reason: routingReason(routing, complexity, problemMap, intent, assessment),
    reply_strategy: strategyFor(routing, intent, gaps, assessment, complexity, primaryResponseStrategy),
    tags: topics,
    route: routeForLegacy(routing),
    safety: safety === 'URGENT' ? 'urgent' : safety === 'NEEDS_CLARIFICATION' ? 'clarify' : 'normal',
    reasons,
    current_issue_id: issueId,
    new_issue_detected: switchResult.detected,
    new_issue_confidence: Number(Math.max(0, Math.min(1, switchResult.confidence)).toFixed(2)),
    user_turn_count: userTurnCount,
    issue_status: safety !== 'NO_SIGNAL_DETECTED' ? 'ACTIVE' : handoffReady ? 'HANDOFF_OFFERED' : declinedHuman ? 'ACTIVE' : options.controlIntent === 'PAUSE_TOPIC' ? 'PAUSED' : options.controlIntent === 'RESOLVE_TOPIC' ? 'CLOSED' : issueStatus,
    handoff_offered: handoffWasOffered || showBookingButton,
    control_intent: options.controlIntent,
    known_facts: understanding.known_facts,
    asked_fields: understanding.asked_fields,
    unresolved_fields: understanding.unresolved_fields,
    asked_questions: understanding.asked_questions,
    primary_response_strategy: primaryResponseStrategy,
    question_value: questionValue,
    help_progress: helpProgress,
  };
}

export function resetForAwaitingTopic(analysis: ConversationAnalysis, previousIssueId: string | null): ConversationAnalysis {
  return {
    ...analysis,
    problem_map: {
      main_issue: null,
      issue_types: [],
      scene_summary: null,
      onset_duration: null,
      frequency: null,
      severity_score: null,
      functional_impacts: [],
      known_triggers: [],
      attempts: [],
      user_goal: null,
    },
    information_gaps: [],
    assessment: { needed: false, recommended_tool: null, reason: null },
    complexity: 'LIGHT',
    diagnostic_sufficiency: 0,
    routing: 'AI_SUPPORT',
    depth_level: 'D0',
    next_question: null,
    conversation_mode: 'LISTEN',
    response_goal: 'LISTEN',
    problem_clarity: 0,
    severity_level: 'UNKNOWN',
    ai_help_value: 1,
    human_help_value: 0,
    handoff_state: 'NOT_READY',
    handoff_mode: 'NONE',
    minimum_sufficient_judgment: false,
    human_intent: 'NOT_EXPLICIT',
    ai_can_help_now: true,
    ai_further_value: 'HIGH',
    human_help_level: 'LOW',
    reply_length: 'SHORT',
    ask_question: false,
    no_more_questions: true,
    show_booking_button: false,
    booking_button_text: null,
    booking_summary_ready: false,
    handoff_ready: false,
    conversation_state: 'LISTENING',
    primary_topic: 'OTHER',
    secondary_topics: [],
    user_intent: 'UNKNOWN',
    confirmed_facts: [],
    confirmed_goal: null,
    tentative_hypotheses: [],
    support_provided: [],
    support_feedback: null,
    routing_state: 'AI_SELF_HELP',
    booking_preference: 'NOT_EXPRESSED',
    safety_status: 'NO_SIGNAL_DETECTED',
    routing_reason: '用户想换个话题，等待新的困扰',
    reply_strategy: '自然邀请用户开始新的话题',
    tags: [],
    route: 'self_help',
    safety: 'normal',
    reasons: [],
    new_issue_detected: true,
    new_issue_confidence: 1,
    user_turn_count: 0,
    issue_status: 'AWAITING_TOPIC',
    handoff_offered: false,
    control_intent: 'SWITCH_TOPIC',
    issue_action: 'CREATE_NEW',
    previous_issue_id: previousIssueId,
    known_facts: {},
    asked_fields: [],
    unresolved_fields: [],
    asked_questions: [],
    primary_response_strategy: 'LISTEN',
    question_value: 0,
    help_progress: 'UNDETERMINED',
  };
}
