import type { ConversationAnalysis } from '../../src/shared.js';
import { emergencyReply, isDuplicateQuestion, isMedicationDecisionRequest, questionField, safetyClarificationReply } from '../rules.js';

export interface ReplyContext {
  latestUserMessage?: string;
  issueUserContext?: string;
  recentUserMessages?: string[];
  recentAssistantReplies?: string[];
  flashCardMode?: boolean;
}

const legacyHumanServiceCopy = '将会有专门的导师好好倾听你的诉求，放心，预约是免费的。';
const legacyHumanServiceCopies = [
  '基于你刚才说的这些情况，事情可能有点复杂了。我想邀请你找一位合适的导师聊聊：预约是免费的，会有真人联系你，陪你把头绪慢慢理清，也一起看看怎样减轻眼下的压力。',
  '你已经为这件事撑了很久，不必再一个人扛着。你可以预约一次免费的真人沟通，之后会有导师联系你，认真听你说，陪你把困扰好好梳理一下。',
  '从你描述的情况看，继续自己消化可能会有些累。如果你愿意，可以预约免费的真人导师聊聊，ta 会陪你慢慢理清重点，找到更有力量的下一步。',
  '这件事牵动的地方不少，找一个真正的人一起梳理，可能会更轻松一些。你可以先预约，服务是免费的，之后会有真人导师联系你，希望能陪你分担一点压力。',
];
const directHandoffCopies = [
  '可以，下面有“免费预约真人聊聊”的入口，预约是免费的。提交后会由真人联系你，陪你把这件事继续聊下去。',
  '可以按你的想法来，直接点下面的“免费预约真人聊聊”就好，之后会有真人联系你。',
  '好，下面就是“免费预约真人聊聊”的入口。提交后会由真人和你一对一聊聊当前这件事。',
];
const quickHandoffTemplates = [
  (reason: string) => `${reason}下面有“免费预约真人聊聊”的入口，是否预约由你自己决定。`,
  (reason: string) => `${reason}如果你愿意，可以点下面的“免费预约真人聊聊”，提交后会由真人联系你。`,
  (reason: string) => `${reason}你可以点下面的“免费预约真人聊聊”，把这部分带到一次真人沟通里。`,
];

const listeningFallbackReply = '我先听着，也接住你刚才说的这部分。你可以按自己的节奏继续说，不必急着回答问题。';
const medicationBoundaryReply = '关于停药、减药或调整处方药剂量，不要自行更改。请联系给你开药的医生或合适的医疗专业人员，由他们结合你的用药和身体情况判断。';

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function handoffReasonFor(analysis: ConversationAnalysis) {
  const impacts = new Map([
    ['sleep', '睡眠'],
    ['work_study', '工作或学习'],
    ['relationship', '关系'],
    ['daily_life', '日常生活'],
    ['body', '身体状态'],
    ['finance', '经济压力'],
  ]);
  const explicitImpacts = analysis.problem_map.functional_impacts.map((impact) => impacts.get(impact)).filter(Boolean);
  if (explicitImpacts.length) return `你提到这件事已经影响到${explicitImpacts.join('、')}，找真人一起梳理会更合适。`;
  const duration = analysis.problem_map.onset_duration;
  if (duration && !/最近|这段时间/.test(duration)) return `你提到这种状态已经持续${duration.replace(/^持续/, '')}，找真人一起梳理会更合适。`;
  if (analysis.problem_map.attempts.length) return '你已经提到试过一些办法，这部分可以带着一起和真人梳理。';
  return '根据你刚才提到的这些具体情况，找真人一起梳理会更合适。';
}

function handoffCopyFor(analysis?: ConversationAnalysis) {
  if (!analysis) return '可以，预约是免费的；提交后会由真人联系你，陪你把这件事继续聊下去。';
  const seed = [
    analysis.current_issue_id,
    analysis.user_turn_count,
    analysis.primary_topic,
    analysis.problem_map.main_issue,
    analysis.problem_map.scene_summary,
  ].filter(Boolean).join('|');
  const score = Array.from(seed).reduce((sum, character) => sum + character.charCodeAt(0), 0);
  const direct = analysis.handoff_mode === 'DIRECT_HANDOFF' || analysis.human_intent === 'EXPLICIT' || analysis.user_intent === 'WANTS_HUMAN';
  if (direct) return directHandoffCopies[score % directHandoffCopies.length];
  return quickHandoffTemplates[score % quickHandoffTemplates.length](handoffReasonFor(analysis));
}

function replaceHandoffCopies(reply: string, analysis?: ConversationAnalysis) {
  const selectedCopy = handoffCopyFor(analysis);
  const knownCopies = [legacyHumanServiceCopy, ...legacyHumanServiceCopies, ...directHandoffCopies]
    .map(escapeRegex)
    .join('|');
  let keptCopy = false;
  return reply.replace(new RegExp(knownCopies, 'g'), () => {
    if (keptCopy) return '';
    keptCopy = true;
    return selectedCopy;
  });
}

export function replyPartsForDisplay(reply: string, analysis?: ConversationAnalysis) {
  const canonical = reply.trim();
  if (!canonical || analysis?.safety_status !== 'NO_SIGNAL_DETECTED'
    || analysis?.routing === 'PROFESSIONAL_REFERRAL'
    || analysis?.show_booking_button) return [canonical];
  const parts = canonical.split(/\n\s*\n+/).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 3) return [canonical];
  if (parts.some((part) => part.length < 2)) return [canonical];
  return parts;
}

function isUnapprovedHandoffOffer(clause: string) {
  if (/(?:不|暂不|先不|不用|不想|无需|未必|不必).{0,4}(?:预约|找)(?:真人|导师|人工|咨询师)?/.test(clause)) return false;
  return /(?:可以|建议|需要|不妨|欢迎).{0,8}(?:预约|找).{0,4}(?:真人|导师|人工|咨询师)|免费预约真人聊聊|(?:预约|找).{0,8}(?:真人|导师|人工|咨询师).{0,8}(?:更合适|会|能)|(?:下面|这里).{0,14}(?:预约|入口|按钮)|(?:提交后|提交以后|提交之后).{0,30}(?:真人|导师|人工|咨询师|联系|分配|处理)|(?:真人|导师).{0,14}(?:一对一聊|联系你)/.test(clause);
}

function removeUnapprovedHandoffOffers(reply: string) {
  const clauses = reply.match(/[^。！？!?；;，,\n]+[。！？!?；;，,\n]?/g) || [reply];
  const kept = clauses.filter((clause) => !isUnapprovedHandoffOffer(clause));
  const cleaned = kept.join('').trim();
  return /^(?:好|好的|嗯|可以)[，,。！!]?$/.test(cleaned) ? '' : cleaned;
}

function isQuestionClause(clause: string) {
  const text = clause.trim();
  return /[？?]/.test(text)
    || /(?:你|能|可以|是否|是不是|为什么|怎么|哪(?:一|个)?|什么).{0,20}(?:吗|呢|呀|吧)\s*[。！]?$/.test(text)
    || /你想从.{0,20}(?:哪|什么|怎么|先).{0,12}[。！]?$/.test(text);
}

function retainSingleQuestion(reply: string, analysis: ConversationAnalysis) {
  const clauses = reply.match(/[^。！？!?；;，,\n]+[。！？!?；;，,\n]?/g) || [reply];
  const questionIndices = clauses.map((clause, index) => isQuestionClause(clause) ? index : -1).filter((index) => index >= 0);
  if (questionIndices.length <= 1) return reply;

  const expectedField = analysis.next_question ? questionField(analysis.next_question) : null;
  const score = (index: number) => {
    const clause = clauses[index].trim();
    const field = questionField(clause);
    const genericPenalty = /你愿意|你想不想|可以吗|好吗|行吗|方便吗|要不要/.test(clause) ? 30 : 0;
    const structuredFieldPenalty = field && ['severity_score', 'duration', 'frequency', 'functional_impact'].includes(field) ? 8 : 0;
    const expectedFieldBonus = expectedField && field === expectedField ? 12 : 0;
    const sceneExplorationBonus = field === 'scene' ? 24 : 0;
    return Math.min(clause.length, 100) + expectedFieldBonus + sceneExplorationBonus - genericPenalty - structuredFieldPenalty;
  };
  const keepIndex = questionIndices.reduce((best, index) => score(index) > score(best) ? index : best, questionIndices[0]);
  return clauses.filter((clause, index) => !questionIndices.includes(index) || index === keepIndex)
    .join('').trim().replace(/[，,；;：:\s]+$/g, '');
}

function isUnwantedPushForListening(clause: string) {
  if (isQuestionClause(clause)) return true;
  if (/(?:不|别|不要|不用|不必|无需).{0,6}(?:建议|安排|方案|办法)/.test(clause)) return false;
  return /(?:建议|不妨|你可以(?:先|去|把|做|试|联系|列|算)|可以先|可先|最好|试着|要不|如果愿意).{0,36}/.test(clause);
}

function removeUnwantedPushesForListening(reply: string) {
  return reply.replace(/[^。！？!?；;\n]+[。！？!?；;\n]?/g, (clause) => (
    isUnwantedPushForListening(clause) ? '' : clause
  )).trim().replace(/[，,；;：:\s]+$/g, '');
}

function removeQuestions(reply: string) {
  return reply.replace(/[^。！？!?；;\n]+[。！？!?；;\n]?/g, (clause) => (
    isQuestionClause(clause) ? '' : clause
  )).trim().replace(/[，,；;：:\s]+$/g, '');
}

function warmContinuationFor(analysis: ConversationAnalysis, field: ReturnType<typeof questionField>) {
  const fact = field ? analysis.known_facts[field]?.value : undefined;
  if (field === 'severity_score' && typeof fact === 'number') return `好，你刚才说的${fact}分我记住了，不重复问这个。我们继续看看它最近最影响你的哪一部分。`;
  if (field === 'duration' && typeof fact === 'string') return `嗯，${fact}了，这已经不是一阵子的波动。这个信息我记下了，我们接着围绕你现在最需要的地方聊。`;
  if (field === 'frequency' && typeof fact === 'string') return `好，你说的发生频率我记住了。我们先不绕回去重复确认，接着看眼下怎样能帮你轻一点。`;
  if (field === 'functional_impact' && fact !== undefined) return '好，你刚才提到的日常影响我已经记住了。我们不重复确认，继续把眼前最需要支持的地方理一理。';
  if (field === 'functional_impact') {
    const severity = analysis.known_facts.severity_score?.value;
    const remembered = typeof severity === 'number' ? `刚才说的${severity}分我记住了。` : '刚才补充的情况我记住了。';
    return `${remembered}先不用急着继续回答问题，你可以按自己的节奏，把最近最难受的那一部分说下去。`;
  }
  return '好，刚才你补充的这点我已经记住了。我们不重复问，继续沿着你真正想处理的部分往下聊。';
}

function isReplyChallenge(text: string) {
  return /这话.{0,4}(什么意思|啥意思)|什么意思|啥意思|没回答|答非所问|你在重复|又重复|复读|听不懂|解释(?:一下|下|清楚)|只解释/.test(text);
}

function asksForPracticalHelp(text: string) {
  return /怎么办|怎么做|给.{0,4}(建议|办法)|有什么办法|如何解决|下一步/.test(text);
}

function isDirectiveAdvice(reply: string) {
  return /(?:你可以|建议你|你应该|不妨|先.{0,18}(?:再|然后|把|做|列|分|试)|每天.{0,12}(?:做|花|练|记录)|分(?:成|为).{0,12}(?:步|类)|给你.{0,8}(?:方案|步骤|方法))/.test(reply)
    && /(?:任务|计划|练习|呼吸|记录|步骤|方法|方案|分类|分钟|完成|行动|优先级|写下来|算出)/.test(reply);
}

function sameVisibleReply(left: string, right: string) {
  const compact = (value: string) => value.replace(/[\s，。！？!?、；：,;:]/g, '');
  return Boolean(left && right && compact(left) === compact(right));
}

function latestAssistantReply(replies: string[] | undefined) {
  return replies?.map((reply) => reply.trim()).filter(Boolean).at(-1) || '';
}

function explicitlyDeclinesAdvice(text: string) {
  return /(?:别|不想|不要|不用).{0,3}建议|只想倾诉/.test(text);
}

function shortReply(reply: string) {
  return reply.replace(/\s+/g, ' ').trim().slice(0, 220);
}

function continuationFor(latestUserMessage: string, recentUserMessages: string[] | undefined) {
  const latest = shortReply(latestUserMessage);
  const previous = shortReply(recentUserMessages?.slice(-2, -1)[0] || '');
  if (latest && previous && latest !== previous) return `我听到你从“${previous}”说到“${latest}”。我们先停在这两点上，不急着把它们归结成别的结论。`;
  if (latest) return `我听到你现在说“${latest}”。我们先停在这里，不急着给它下结论。`;
  return '我在这里陪着你，我们可以先停一停。';
}

function openExplorationQuestion(latest: string, context: string) {
  const source = `${context}\n${latest}`;
  if (/着急|着急吧/.test(source)) return '你说的这份着急，眼下最让你放不下的是什么？';
  if (/摸着石头|探索/.test(source)) return '在这样摸着石头过河的过程中，哪个时刻最让你觉得压力大？';
  if (/怎么办|怎么做/.test(latest)) return '在这件事里，你现在最想先弄清的是什么？';
  if (/不知道/.test(latest)) return '说不上来也没关系。你现在最想从哪一部分开始说起？';
  return '这件事里，眼下最让你在意的是什么？';
}

function isWorkSituation(analysis: ConversationAnalysis, contextText: string) {
  return analysis.primary_topic === 'CAREER' || /工作|上班|职场|任务|同事|老板/.test(contextText);
}

function practicalFallback(analysis: ConversationAnalysis, contextText: string) {
  if (isWorkSituation(analysis, contextText)) return '你想尽快摆脱这种工作压力，但眼下最卡住的似乎不是“做得还不够”，而是不停变化的要求把你推得很被动。';
  return '你很想赶紧找到一个办法，这份着急本身也在说明，这件事已经让你撑得很累了。';
}

function practicalHelpFallback(analysis: ConversationAnalysis, contextText: string) {
  if (isWorkSituation(analysis, contextText) && /任务量|工作量|任务太多|事情太多|做不完|忙不过来|压得很重/.test(contextText)) {
    return '先别把所有任务一起扛在脑子里。把眼前的事分成“今天必须完成”和“可以延后或需要协调”两类，先处理最有时限的一件；如果每件都必须今天完成，就先和负责人确认优先级。';
  }
  if (isWorkSituation(analysis, contextText) && /主管|领导|谈|沟通|优先级|汇报/.test(contextText)) {
    return '可以先把要谈的事收窄成一个具体事实和一个明确请求：说明当前任务或要求、它造成的影响，再请对方确认优先级或完成标准。';
  }
  if (isWorkSituation(analysis, contextText)) {
    return '先把当前最占精力的两三项工作具体列出来，标出今天必须完成的一项，再看看哪些可以延后或需要协调；先处理最有时限的部分，不必一次解决全部。';
  }
  if (/困|睡|疲惫|累/.test(contextText)) {
    return '先别急着把状态归结为自律问题。可以先留意近几天的睡眠时长、白天最困的时段和它对生活的影响；如果困倦持续或明显影响日常，找医生评估会更稳妥。';
  }
  return '先别急着一次解决全部问题。把眼前最影响你的那一件单独拎出来，找一个今天能尝试、风险较低的小动作；先看它能不能让情况松动一点，再决定下一步。';
}

function continuationFallback(analysis: ConversationAnalysis, contextText: string) {
  if (isWorkSituation(analysis, contextText) && /任务量|工作量|任务太多|事情太多|做不完|忙不过来|压得很重/.test(contextText)) {
    return '你刚才说的其实是两层压力叠在一起：事情本身确实多，想到“全部做完”时又把所有任务一起压到了眼前。先把客观工作量和这种整体压迫感分开看，别急着把它们都归结成自己不够努力。';
  }
  if (isWorkSituation(analysis, contextText) && /主管|领导|优先级|汇报/.test(contextText)) {
    return '这里不只是你要做得更快，关键还在于优先级和完成标准有没有被说清楚。先把“谁来定优先级、什么算完成”这两个现实条件看清，比继续要求自己硬扛更有用。';
  }
  if (/伴侣|对象|关系|沟通/.test(contextText)) {
    return '沿着你刚才说的内容，先把“实际发生了什么”和“这件事触动了你在意的什么”分开看，会比急着给这段关系下结论更稳妥。';
  }
  return '我不再把刚才的话换个说法重复。沿着你已经说出的内容，眼下值得先看清的是最具体、最影响你的那一处；不必急着把整个问题一次想完。';
}

function feedbackFallback(latestUserMessage: string, priorIssueContext: string, analysis: ConversationAnalysis) {
  const acknowledgement = /共情|理解|接住|听见/.test(latestUserMessage)
    ? '刚才我忙着归纳，却没有先接住你的感受。'
    : /问诊|看病|医院|不停问|一直问|追问|提问/.test(latestUserMessage)
      ? '刚才连着提问，让对话变得像在问诊。'
      : /重复|复述|复读/.test(latestUserMessage)
        ? '刚才只是重复你的话，没有带来新的理解。'
        : '刚才的回应没有真正帮你把事情往前推进。';
  const hasScene = /任务量|工作量|任务太多|事情太多|做不完|忙不过来|压得很重|主管|领导|优先级|汇报|伴侣|对象|亲密关系|婚姻/.test(priorIssueContext);
  if (!hasScene) return `${acknowledgement}我先停止追问，也不凭空猜测你没说过的事。`;
  return `${acknowledgement}${continuationFallback(analysis, priorIssueContext)}`;
}

function challengeFallback(analysis: ConversationAnalysis, options: ReplyContext, contextText: string) {
  const previousReply = latestAssistantReply(options.recentAssistantReplies);
  const declinesAdvice = explicitlyDeclinesAdvice(options.latestUserMessage || '');
  if (sameVisibleReply(previousReply, listeningFallbackReply)) {
    if (declinesAdvice) return '刚才那句话的意思是：你不需要马上补充更多信息或回答问题，可以先按自己的节奏说。我不会因为这句话再给你行动建议。';
    if (asksForPracticalHelp(contextText) && isWorkSituation(analysis, contextText)) return practicalFallback(analysis, contextText);
    return '刚才那句话的意思是：你不需要马上补充更多信息或回答问题，可以先按自己的节奏说。';
  }
  if (previousReply && /任务|最紧急|工作量|期限|完成的范围/.test(previousReply)) {
    if (declinesAdvice) return '刚才那句是在说明怎样把工作压力拆成更可处理的部分。你已经说了不要建议，我只解释这句话本身，不再补充新的做法。';
    return '刚才那句是在建议先把工作压力拆小：分出今天最紧急的一件，必要时说明期限或工作量的风险。它不是在要求你立刻解决所有事。';
  }
  if (previousReply) {
    if (declinesAdvice) return `刚才那句是在回应你前面说的内容：“${shortReply(previousReply)}”。你已经说了不要建议，我只说明这句话本身。`;
    return `刚才那句是在回应你前面说的内容：“${shortReply(previousReply)}”。我不会把它延伸成别的话题或判断。`;
  }
  if (declinesAdvice) return '我不想猜测你指的是哪句话。你已经说了不要建议，我会先停在解释上，不补充行动方案。';
  return '我不想猜测你指的是哪句话。你可以把那句话贴出来，我会只解释它本身。';
}

function nonRepeatingFallback(candidate: string, options: ReplyContext) {
  if (!options.recentAssistantReplies?.some((reply) => sameVisibleReply(reply, candidate))) return candidate;
  return continuationFor(options.latestUserMessage || '', options.recentUserMessages);
}

export function normalizeUserReply(reply: string, analysis?: ConversationAnalysis, context: ReplyContext = {}) {
  if (analysis) {
    if (analysis.routing === 'PROFESSIONAL_REFERRAL' && isMedicationDecisionRequest(context.latestUserMessage || '', context.issueUserContext || '')) {
      return medicationBoundaryReply;
    }
    const clauses = reply.match(/[^。！？!?；;，,\n]+[。！？!?；;，,\n]?/g) || [reply];
    let duplicateField: ReturnType<typeof questionField> = null;
    const kept = clauses.filter((clause) => {
      const field = questionField(clause);
      if (!field || !isDuplicateQuestion(clause, analysis)) return true;
      duplicateField ||= field;
      return false;
    });
    if (duplicateField) {
      const preservedReply = kept.join('').trim().replace(/[，,；;：:\s]+$/g, '');
      if (preservedReply) reply = preservedReply;
      else if (analysis.primary_response_strategy === 'CONTINUE' || (analysis.routing === 'AI_SUPPORT' && analysis.response_goal === 'HELP')) {
        return fallbackReply(analysis, { ...context, allowQuestion: false });
      } else return warmContinuationFor(analysis, duplicateField);
    }
  }
  if (analysis?.routing === 'AI_SUPPORT' && !analysis.no_more_questions) {
    reply = retainSingleQuestion(reply, analysis);
  }
  if (analysis?.primary_response_strategy === 'CONTINUE'
    || (analysis?.routing === 'AI_SUPPORT' && analysis.response_goal === 'HELP')) {
    const advanced = removeQuestions(reply);
    if (!advanced) return fallbackReply(analysis, { ...context, allowQuestion: false });
    reply = advanced;
  }
  if (analysis && !analysis.show_booking_button && analysis.user_intent !== 'WANTS_HUMAN' && /真人|导师|预约|人工|分配|提交后|提交之后|提交以后/.test(reply)) {
    const withoutOffer = removeUnapprovedHandoffOffers(reply);
    if (!withoutOffer) return fallbackReply(analysis, context);
    reply = withoutOffer;
  }
  if (analysis?.routing === 'AI_SUPPORT'
    && analysis.user_intent !== 'WANTS_ACTION'
    && analysis.primary_response_strategy !== 'CONTINUE'
    && isDirectiveAdvice(reply)) return fallbackReply(analysis, context);
  if (analysis?.routing === 'AI_SUPPORT'
    && !analysis.no_more_questions
    && /(?:你都不问|倒是问|可以问)/.test(context.latestUserMessage || '')
    && !/[？?]/.test(reply)) return fallbackReply(analysis, context);
  if (!context.flashCardMode && analysis?.show_booking_button && analysis.booking_preference !== 'INTERESTED' && !analysis.ask_question && /[？?]/.test(reply)) {
    return fallbackReply(analysis, context);
  }
  if (analysis?.user_intent === 'WANTS_COMFORT' && analysis.no_more_questions) {
    const withoutPushes = removeUnwantedPushesForListening(reply);
    if (!withoutPushes) return fallbackReply(analysis, { ...context, allowQuestion: false });
    reply = withoutPushes;
  } else if (analysis?.no_more_questions) {
    const withoutQuestions = removeQuestions(reply);
    if (!withoutQuestions) return fallbackReply(analysis, { ...context, allowQuestion: false });
    reply = withoutQuestions;
  }
  let normalized = reply.replace(/提交后由运营人员在飞书(?:里|中)人工分配导师(?:并)?联系你[。！？!?]?/g, handoffCopyFor(analysis));
  normalized = replaceHandoffCopies(normalized, analysis);
  if (!context.flashCardMode && analysis?.show_booking_button && analysis.booking_preference !== 'INTERESTED' && !analysis.ask_question && !/预约.{0,12}免费|真人导师.{0,12}联系|免费预约真人聊聊/.test(normalized)) {
    const trimmed = normalized.trim().replace(/[。！？!?]+$/g, '');
    normalized = `${trimmed}${trimmed ? '。' : ''}${handoffCopyFor(analysis)}`;
  }
  return normalized
    .replace(/([。！？!?])\s*[。！？!?]+/g, '$1')
    .replace(/([。！？!?])\s*[，、；：,;:]/g, '$1');
}

export function fallbackReply(analysis: ConversationAnalysis, options: { allowQuestion?: boolean } & ReplyContext = {}) {
  const allowQuestion = options.allowQuestion !== false;
  const latestUserMessage = options.latestUserMessage?.trim() || '';
  const userContext = [latestUserMessage, ...(options.recentUserMessages || [])].join('\n');
  if (analysis.safety_status === 'URGENT') return emergencyReply;
  if (analysis.safety_status === 'NEEDS_CLARIFICATION') return safetyClarificationReply;
  if (analysis.routing === 'HUMAN_MENTOR' && analysis.show_booking_button) {
    return handoffCopyFor(analysis);
  }
  if (analysis.routing === 'PROFESSIONAL_REFERRAL') {
    if (isMedicationDecisionRequest(latestUserMessage, options.issueUserContext || '')) return medicationBoundaryReply;
    return '这件事可能需要合格的专业人员进一步评估和支持。我可以先帮你把当前困扰整理清楚，但不会替代医疗、心理、法律或金融专业意见。';
  }
  if (analysis.primary_response_strategy === 'CONTINUE') return continuationFallback(analysis, userContext);
  if (analysis.user_intent === 'WANTS_ACTION') return practicalHelpFallback(analysis, userContext);
  if (analysis.help_progress === 'NO_HELP') {
    const priorIssueContext = options.issueUserContext
      || (options.recentUserMessages || []).filter((message) => message.trim() !== latestUserMessage).join('\n');
    return feedbackFallback(latestUserMessage, priorIssueContext, analysis);
  }
  if (isReplyChallenge(latestUserMessage)) return challengeFallback(analysis, options, userContext);
  if (analysis.user_intent === 'WANTS_CLARITY' && analysis.reply_length === 'SHORT' && /焦虑|难受|压力大|低落|紧张/.test(latestUserMessage)) {
    return '听起来这阵子的焦虑一直在缠着你。你愿意先说说，它通常在什么情境下最明显吗？';
  }
  if (analysis.user_intent === 'WANTS_COMFORT' || !allowQuestion || analysis.no_more_questions) {
    return nonRepeatingFallback(listeningFallbackReply, options);
  }
  if (analysis.assessment.needed && analysis.assessment.recommended_tool) return `你描述的情况涉及几个方面，继续逐个追问可能会比较累。如果你愿意，可以先做${analysis.assessment.recommended_tool}，它只作为辅助了解，不是诊断。`;
  if (analysis.conversation_state === 'EMOTIONAL_SUPPORT') return '我先陪你把这段经历说清楚，不急着给建议。现在最让你难受、最希望被听见的部分是哪一件？';
  if (analysis.information_gaps.length && analysis.next_question) return openExplorationQuestion(latestUserMessage, userContext);
  if (latestUserMessage) return openExplorationQuestion(latestUserMessage, userContext);
  if (analysis.complexity === 'LIGHT') return '你已经把眼前的处境说得很具体了。我们先停在这里，看看其中哪一点最让你过不去。';
  return '我先陪你把目前这几层感受和处境放在一起看，不急着替它下结论。';
}
