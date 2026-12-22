import type {
  AskedQuestion,
  ChatMessage,
  ConversationAnalysis,
  FactField,
  KnownFact,
  ProblemMap,
  TopicCode,
  UserIntent,
} from '../../src/shared.js';
import {
  classifyConcern,
  correctionPatterns,
  deniedTopicsForText,
  detectIntent,
  effectiveUserLines,
  explicitQuestionPreference,
  hasExplicitClarificationRequest,
} from './intent.js';

export interface ConversationUnderstanding {
  known_facts: Partial<Record<FactField, KnownFact>>;
  asked_fields: FactField[];
  unresolved_fields: FactField[];
  asked_questions: AskedQuestion[];
}

export function unique(values: string[], max = 5) {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean))).slice(0, max);
}

function limitText(value: string | null | undefined, max = 160) {
  const text = value?.trim() || '';
  return text ? text.slice(0, max) : null;
}

export function sentences(text: string) {
  return text.split(/[。！？!?；;\n]+/).map((item) => item.trim()).filter((item) => item.length >= 4);
}

function firstMatch(text: string, pattern: RegExp) {
  return text.match(pattern)?.[0] || null;
}

function extractDuration(text: string) {
  const durationText = text
    .replace(/(?:未来|接下来|往后)\s*(?:[0-9一二两三四五六七八九十]+(?:年|个月|周|天)|几年|好几年|数年|半年|一年多)/g, '')
    .replace(/(?:[0-9一二两三四五六七八九十]+(?:年|个月|周|天)|几年|好几年|数年|半年|一年多)\s*(?:后|以后|之后)/g, '');
  const specific = firstMatch(durationText, /[0-9一二两三四五六七八九十]+\s*(?:年|个月|周|天)|半年|一年多|几个月|几周|好几年|几年|数年|这些年|多年来|多年|一阵子|很久|长期|一直以来/);
  return specific || firstMatch(durationText, /最近一段时间|最近|这段时间/);
}

function extractFrequency(text: string) {
  return firstMatch(text, /几乎每天|每天|经常|反复|每次|偶尔|有时|总是|一直|周期性/);
}

function extractSeverity(text: string) {
  const numeric = text.match(/(?:现在|目前|大概|大约|强度|严重程度|焦虑|痛苦|难受)?[^0-9]{0,8}(10|[0-9])\s*(?:分|\/10)/);
  if (numeric) return Math.max(0, Math.min(10, Number(numeric[1])));
  return null;
}

function extractFunctionalImpacts(text: string) {
  const impacts: string[] = [];
  if (/睡眠|失眠|睡不着|睡不好|早醒|噩梦/.test(text)) impacts.push('sleep');
  const workImpactPattern = /(?:影响|耽误|拖累)[^，。！？；,!?;]{0,8}(?:工作能力|工作效率|工作状态|工作表现|工作|学习|上班)|(?:工作能力|工作效率|工作状态|工作表现|工作|学习|上班)[^，。！？；,!?;]{0,8}(?:受到影响|受影响|被影响|受损)|(?:无法|没法|做不下去)(?:工作|上班|学习)/;
  const deniedWorkImpactPattern = /(?:没有|没|并没有|并没|未|不曾|未曾)\s*(?:影响|耽误|拖累)[^，。！？；,!?;]{0,8}(?:工作能力|工作效率|工作状态|工作表现|工作|学习|上班)|(?:工作能力|工作效率|工作状态|工作表现|工作|学习|上班)[^，。！？；,!?;]{0,8}(?:不受影响|没有受影响|没受影响|未受影响)|不会\s*(?:影响|耽误|拖累)[^，。！？；,!?;]{0,8}(?:工作能力|工作效率|工作状态|工作表现|工作|学习|上班)/;
  if (text.split(/[，。！？；,!?;]/).some((clause) => workImpactPattern.test(clause) && !deniedWorkImpactPattern.test(clause))) impacts.push('work_study');
  if (/关系|伴侣|家里|父母|孩子|吵架/.test(text) && /影响|冲突|吵|疏远|没法|无法/.test(text)) impacts.push('relationship');
  if (/吃饭|起床|出门|生活|日常|状态|照顾自己/.test(text) && /影响|没法|无法|不想|做不到/.test(text)) impacts.push('daily_life');
  if (/身体|心慌|胸闷|头痛|胃口|疼/.test(text)) impacts.push('body');
  if (sentences(text).some((sentence) => !deniedTopicsForText(sentence).includes('MONEY') && /收入|房贷|债务|经济|钱/.test(sentence) && /影响|压力|担心|无法/.test(sentence))) impacts.push('finance');
  return unique(impacts);
}

function extractTriggers(text: string) {
  const triggers: string[] = [];
  for (const match of text.matchAll(/(?:因为|由于|遇到|当|每当|一到)([^，。！？\n]{2,60})/g)) {
    const matchIndex = match.index ?? -1;
    const prefix = matchIndex >= 0 ? text.slice(Math.max(0, matchIndex - 12), matchIndex) : '';
    if (/(?:不是|并不是|并非|没有|没)\s*$/.test(prefix)) continue;
    triggers.push(match[1].trim());
  }
  const negatedCause = /(?:不是|并不是|并非|没有|没)\s*(?:因为|由于)[^，。！？\n]{2,60}/.test(text);
  if (!negatedCause && /加班|工作量|工作压力|领导|同事|项目/.test(text)) triggers.push('work_pressure');
  if (!negatedCause && /吵架|冲突|不回消息|关系变化|分手/.test(text)) triggers.push('relationship_conflict');
  if (!negatedCause && /父母|家人|原生家庭|孩子/.test(text)) triggers.push('family_context');
  return unique(triggers);
}

function extractAttempts(text: string) {
  return unique(sentences(text).filter((sentence) => /试过|尝试|做过|努力|休假|请假|沟通|运动|咨询|吃药|记录|练习/.test(sentence)).map((sentence) => sentence.slice(0, 90)));
}

function extractGoal(text: string, intent: UserIntent) {
  const explicit = text.match(/(?:希望|想要|想先|最想|需要|想把|想知道|想)([^。！？\n]{2,60})/);
  if (explicit) return limitText(explicit[0], 100);
  if (intent === 'WANTS_HUMAN') return '希望获得真人导师的进一步支持';
  if (intent === 'WANTS_ACTION') return '希望得到一个现实可行的下一步';
  if (intent === 'WANTS_CLARITY') return '希望把当前问题理清楚';
  if (intent === 'WANTS_COMFORT') return '希望先被倾听和陪伴';
  return null;
}

function chooseMainIssue(topics: TopicCode[], text: string) {
  if (topics.length === 0 || topics[0] === 'OTHER') return null;
  const goalText = text.match(/(?:最想|希望|想先|需要|主要|先处理)([^。！？\n]{0,30})/)?.[1] || '';
  const goalTopics = classifyConcern(goalText).filter((topic) => topic !== 'OTHER');
  return (goalTopics[0] || topics[0]).toLowerCase();
}

export function buildProblemMap(text: string, topics: TopicCode[], intent: UserIntent, latestText = ''): ProblemMap {
  const userSentences = sentences(text);
  const deniedCurrentTopics = new Set(deniedTopicsForText(latestText));
  const latestPositiveTopics = classifyConcern(latestText)
    .filter((topic) => topic !== 'OTHER' && !deniedCurrentTopics.has(topic));
  const explicitTopicCorrection = deniedCurrentTopics.size > 0 && latestPositiveTopics.length > 0;
  const latestCorrectionTopics = correctionPatterns.some((pattern) => pattern.test(latestText)) || explicitTopicCorrection
    ? latestPositiveTopics
    : [];
  const correctedScene = latestCorrectionTopics.length ? sentences(latestText).at(-1) : null;
  return {
    main_issue: chooseMainIssue(topics, text),
    issue_types: topics,
    scene_summary: limitText(correctedScene || userSentences.find((sentence) => /最近|当|每次|工作|回家|和|在/.test(sentence)) || userSentences[0]),
    onset_duration: extractDuration(text),
    frequency: extractFrequency(text),
    severity_score: extractSeverity(text),
    functional_impacts: extractFunctionalImpacts(text),
    known_triggers: extractTriggers(text),
    attempts: extractAttempts(text),
    user_goal: extractGoal(text, intent),
  };
}

function factValue(understanding: ConversationUnderstanding | undefined, field: FactField) {
  return understanding?.known_facts[field]?.value;
}

export function applyKnownFacts(problemMap: ProblemMap, understanding?: ConversationUnderstanding) {
  const duration = factValue(understanding, 'duration');
  const frequency = factValue(understanding, 'frequency');
  const severity = factValue(understanding, 'severity_score');
  const functionalImpact = factValue(understanding, 'functional_impact');
  const trigger = factValue(understanding, 'trigger');
  const attempts = factValue(understanding, 'attempts');
  const goal = factValue(understanding, 'user_goal');
  if (typeof duration === 'string') problemMap.onset_duration = duration;
  if (typeof frequency === 'string') problemMap.frequency = frequency;
  if (typeof severity === 'number') problemMap.severity_score = severity;
  if (typeof functionalImpact === 'string' && !problemMap.functional_impacts.length) problemMap.functional_impacts = [functionalImpact];
  if (typeof trigger === 'string' && !problemMap.known_triggers.length) problemMap.known_triggers = [trigger];
  if (Array.isArray(attempts) && attempts.length) problemMap.attempts = attempts.filter((item): item is string => typeof item === 'string');
  if (typeof goal === 'string') problemMap.user_goal = goal;
  return problemMap;
}

function isSpecificDuration(value: unknown): value is string {
  return typeof value === 'string' && Boolean(value.trim()) && !/^(?:最近|最近一段时间|这段时间)$/.test(value.trim());
}

export function buildInformationGaps(problemMap: ProblemMap, understanding?: ConversationUnderstanding) {
  const gaps: string[] = [];
  const asked = new Set(understanding?.asked_fields || []);
  if (problemMap.issue_types.includes('OTHER') && !asked.has('main_issue')) gaps.push('主要问题/主诉');
  if (!problemMap.scene_summary && !asked.has('scene')) gaps.push('最近一次最典型的场景');
  if (problemMap.severity_score === null && !problemMap.functional_impacts.length && !asked.has('severity_score')) gaps.push('严重程度与日常功能影响');
  if (!problemMap.functional_impacts.length && !asked.has('functional_impact')) gaps.push('日常功能影响');
  if (!isSpecificDuration(problemMap.onset_duration) && !asked.has('duration')) gaps.push('持续时间');
  if (!problemMap.frequency && !asked.has('frequency')) gaps.push('出现频率');
  if (!problemMap.user_goal && !asked.has('user_goal')) gaps.push('用户希望先获得的帮助');
  return unique(gaps, 6);
}

export function chooseNextQuestion(gaps: string[], latestText = '', problemMap?: ProblemMap) {
  if (explicitQuestionPreference(latestText) === 'ASK') {
    const scene = problemMap?.scene_summary?.trim().replace(/[。！？!?]+$/g, '');
    return scene
      ? `你刚才提到“${scene}”，最近哪件事最让你想先理清？`
      : '你现在最想先理清的是哪件事？';
  }
  if (/(?:然后|接下来|所以)呢|具体写什么/.test(latestText)) {
    if (problemMap?.issue_types.includes('CAREER')) return '你说的工作压力，最近具体卡在哪一件事上？';
    return '你希望我先帮你把哪一件具体的事说清楚？';
  }
  if (/(?:事情|思绪|脑子).{0,8}(?:乱|一团)|心里(?:很|有点)?着急/.test(latestText)) return '现在最让你着急的，是哪一件具体的事？';
  if (correctionPatterns.some((pattern) => pattern.test(latestText))) {
    if (problemMap?.issue_types.includes('CAREER')) return '那工作压力最近具体卡在哪一件事上？';
    return '你刚刚纠正的这件事，具体发生在哪个场景里？';
  }
  const gap = gaps[0];
  if (!gap) return null;
  if (gap.includes('功能')) return '它现在有没有影响睡眠、工作、关系或日常生活？';
  if (gap.includes('严重')) return '如果用 0-10 分估计，现在的难受程度大概是多少？';
  if (gap.includes('持续')) return '这种状态大概持续多久了？';
  if (gap.includes('频率')) return '这种情况一般多久会出现一次？';
  if (gap.includes('场景')) return '最近一次最典型的情况是什么？';
  if (gap.includes('主诉')) return '如果今天只先看一件事，你最想先解决什么？';
  if (gap.includes('帮助')) return '你希望这次先得到哪一种帮助：缓解当下、理清问题，还是找下一步？';
  return '你自己试过哪些办法？有哪一点稍微有用吗？';
}

function questionLike(text: string) {
  return /[？?]|(?:吗|呢)[。！？!?]?$/.test(text.trim());
}

export function questionField(text: string): FactField | null {
  const value = text.trim();
  if (!questionLike(value)) return null;
  if (/0\s*[-～到]\s*10|几分|严重程度|难受程度|痛苦程度|强度/.test(value)) return 'severity_score';
  if (/持续多久|多长时间|从什么时候|什么时候开始|多久了|多久以来|几年|几个月|多年来/.test(value)) return 'duration';
  if (/多久.*一次|多频繁|频率|每天.*发生|经常.*发生|多常发生/.test(value)) return 'frequency';
  if (/影响.*(?:睡眠|工作|关系|日常|生活)|有没有影响|白天.*状态|功能影响/.test(value)) return 'functional_impact';
  if (/什么.*导致|什么时候.*加重|诱因|触发/.test(value)) return 'trigger';
  if (/试过哪些|尝试过|做过什么|什么办法/.test(value)) return 'attempts';
  if (/希望.*帮助|想要.*帮助|最想|先解决什么|先处理什么/.test(value)) return 'user_goal';
  if (/最近一次|最典型|具体发生了什么|什么情况|哪一件.*事|哪件事|卡在哪/.test(value)) return 'scene';
  if (/只先看一件事|主要问题|最困扰/.test(value)) return 'main_issue';
  return null;
}

function semanticKey(field: FactField) {
  return {
    main_issue: 'primary_concern',
    scene: 'recent_scene',
    severity_score: 'subjective_severity',
    duration: 'issue_duration',
    frequency: 'issue_frequency',
    functional_impact: 'functional_impact',
    trigger: 'trigger_context',
    attempts: 'previous_attempts',
    user_goal: 'support_goal',
  }[field];
}

function addFact(facts: Partial<Record<FactField, KnownFact>>, field: FactField, value: string | number | string[] | null | undefined) {
  if (value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0)) return;
  facts[field] = { value, source: 'user_explicit', confidence: 1 };
}

function standaloneSeverity(messages: ChatMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (message.role !== 'user' || !/^(?:10|[0-9])(?:\s*分)?$/.test(message.content.trim())) continue;
    const previousAssistant = messages.slice(0, index).reverse().find((item) => item.role === 'assistant');
    if (previousAssistant && /0\s*[-～到]\s*10|几分|严重程度|难受程度|强度/.test(previousAssistant.content)) return Number(message.content.match(/10|[0-9]/)?.[0]);
  }
  return null;
}

/** V1.7 在进入模型前从当前 Issue 建立事实和已问问题记忆。 */
export function buildConversationUnderstanding(messages: ChatMessage[], issueTopicTags: TopicCode[] = []): ConversationUnderstanding {
  const userMessages = messages.filter((message) => message.role === 'user');
  const latestUserText = userMessages.at(-1)?.content || '';
  const rawUserLines = userMessages.map((message) => message.content.trim()).filter(Boolean);
  const userText = effectiveUserLines(rawUserLines, rawUserLines.join('\n')).join('\n').slice(-18_000);
  const intent = detectIntent(latestUserText);
  const deniedTopics = new Set(deniedTopicsForText(userText));
  const correctionTopics = correctionPatterns.some((pattern) => pattern.test(latestUserText))
    ? classifyConcern(latestUserText).filter((topic) => topic !== 'OTHER' && !deniedTopics.has(topic))
    : [];
  const topics = Array.from(new Set([...correctionTopics, ...issueTopicTags.filter((topic) => topic !== 'OTHER' && !deniedTopics.has(topic)), ...classifyConcern(userText).filter((topic) => !deniedTopics.has(topic))]));
  const problemMap = buildProblemMap(userText, topics, intent, latestUserText);
  const facts: Partial<Record<FactField, KnownFact>> = {};
  const latestExtracted = <T>(extractor: (text: string) => T | null) => {
    for (const message of [...userMessages].reverse()) {
      const value = extractor(message.content);
      if (value !== null) return value;
    }
    return null;
  };
  addFact(facts, 'main_issue', problemMap.main_issue);
  addFact(facts, 'scene', problemMap.scene_summary);
  addFact(facts, 'severity_score', latestExtracted(extractSeverity) ?? standaloneSeverity(messages) ?? problemMap.severity_score);
  const duration = latestExtracted(extractDuration) ?? problemMap.onset_duration;
  addFact(facts, 'duration', isSpecificDuration(duration) ? duration : null);
  addFact(facts, 'frequency', latestExtracted(extractFrequency) ?? problemMap.frequency);
  addFact(facts, 'functional_impact', problemMap.functional_impacts.length ? problemMap.functional_impacts.join(', ') : null);
  addFact(facts, 'trigger', problemMap.known_triggers.length ? problemMap.known_triggers.join(', ') : null);
  addFact(facts, 'attempts', problemMap.attempts);
  addFact(facts, 'user_goal', latestExtracted((text) => extractGoal(text, detectIntent(text))) ?? problemMap.user_goal);

  const askedQuestions: AskedQuestion[] = [];
  for (const message of messages.filter((item) => item.role === 'assistant')) {
    const field = questionField(message.content);
    if (!field || askedQuestions.some((item) => item.field === field)) continue;
    askedQuestions.push({ field, semantic_key: semanticKey(field), question: message.content.trim().slice(-240), answered: facts[field] !== undefined });
  }
  const askedFields = askedQuestions.map((item) => item.field);
  const unresolvedFields = (['main_issue', 'scene', 'severity_score', 'duration', 'frequency', 'functional_impact', 'trigger', 'attempts', 'user_goal'] as FactField[])
    .filter((field) => facts[field] === undefined);
  return { known_facts: facts, asked_fields: askedFields, unresolved_fields: unresolvedFields, asked_questions: askedQuestions };
}

export function isDuplicateQuestion(text: string, analysis: Pick<ConversationAnalysis, 'known_facts' | 'asked_questions'>) {
  const field = questionField(text);
  if (!field) return false;
  if (field === 'scene') return analysis.asked_questions.some((item) => item.field === field && item.answered);
  return analysis.known_facts[field] !== undefined || analysis.asked_questions.some((item) => item.field === field && item.answered);
}

function fieldForNextQuestion(question: string | null) {
  return question ? questionField(question.replace(/[。！？!?]$/, '') + '？') : null;
}

export function questionValueFor(intent: UserIntent, question: string | null, problemMap: ProblemMap, userTurnCount: number, latestText = '') {
  const field = fieldForNextQuestion(question);
  if (!field) return 0;
  if (intent === 'WANTS_CLARITY' || intent === 'WANTS_ACTION' || hasExplicitClarificationRequest(latestText) || correctionPatterns.some((pattern) => pattern.test(latestText))) return 0.85;
  if (field === 'severity_score' && problemMap.functional_impacts.length) return 0.8;
  if (field === 'functional_impact' && problemMap.severity_score !== null) return 0.78;
  if (userTurnCount > 1) return 0.68;
  return 0.45;
}
