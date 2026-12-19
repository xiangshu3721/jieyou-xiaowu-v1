import { isHumanHandoffDecline, isProfessionalIdentityQuestion, isUndecidedHumanHelpQuestion, wantsHumanBooking } from '../../src/shared.js';
import type { HelpProgressSignal, TopicCode, UserIntent } from '../../src/shared.js';

const topicRules: Array<[TopicCode, string[]]> = [
  ['EMOTION', ['焦虑', '内耗', '孤独', '压力', '低落', '崩溃', '疲惫', '情绪', '睡不着', '失眠', '委屈', '难受', '哭']],
  ['CAREER', ['工作', '职场', '职业', '求职', '转型', '创业', '事业', '同事', '领导', '辞职', '项目', '面试']],
  ['MONEY', ['收入', '钱', '金钱', '财务', '债务', '房贷', '消费', '赚钱', '经济压力', '借贷']],
  ['INTIMACY', ['恋爱', '感情', '情感关系', '伴侣', '对象', '婚姻', '结婚', '分手', '暧昧', '亲密关系', '回消息', '被抛弃']],
  ['FAMILY', ['父母', '爸爸', '妈妈', '家人', '家庭', '原生家庭', '童年', '家暴', '边界']],
  ['PARENTING', ['孩子', '亲子', '教育', '育儿', '女儿', '儿子', '上学', '养育']],
  ['SELF_KNOWLEDGE', ['自我', '成长', '价值感', '意义', '认识自己', '自我怀疑', '人格']],
  ['INTERPERSONAL', ['朋友', '人际', '同事关系', '社交', '沟通']],
  ['BODY_LIFE', ['身体', '健康', '睡眠', '吃饭', '生活状态', '日常']],
];

export const topicLabels: Record<TopicCode, string> = {
  EMOTION: '情绪与心力',
  CAREER: '职业与事业',
  MONEY: '财富与金钱关系',
  INTIMACY: '亲密关系',
  FAMILY: '原生家庭',
  PARENTING: '亲子关系',
  SELF_KNOWLEDGE: '自我认知',
  INTERPERSONAL: '人际关系',
  BODY_LIFE: '身体与生活状态',
  OTHER: '其他',
};

const endPatterns = [/先这样/, /就这样吧/, /我先不聊了/, /不用了谢谢/, /再见/, /晚安/, /结束对话/];

export const selfInsightPatterns = [
  /我好像一直.{0,18}(?:忙着|在|总在).{0,12}(?:证明|迎合|讨好|比较|撑住|满足)/,
  /(?:其实)?我(?:最|真正|更)?(?:在意|看重|需要|想要)的(?:并不是|不是).{0,30}(?:而是|是)/,
  /(?:也许|可能).{0,10}我(?:真正|更|最)?(?:需要|在意|看重|想要).{0,30}(?:不是|而是)/,
  /我(?:现在想到|开始意识到|发现|意识到).{0,30}(?:也许|可能)?.{0,12}我(?:真正|更|最)?(?:需要|在意|看重|想要)/,
];

const progressPatterns = [
  /我好像(?:看清|想明白|弄明白|知道|理解|懂了)/,
  /原来(?:我|自己).{0,12}(?:是|在)/,
  /我(?:现在|终于)(?:知道|明白|清楚)(?:了|一点)/,
  /我(?:决定|打算|准备|想好)(?:先|要)?(?:试|做|从|跟|找|去|跟.{0,6}谈谈)/,
  /我知道(?:明天|接下来|第一步|该).{0,12}(?:做|先|怎么)/,
  /听你(?:这么)?一说.{0,8}(?:明白|清楚|懂了|明白了)/,
  /好像(?:有点|有些)?(?:头绪|方向|思路|答案)/,
  /(?:这个|这个角度|这样)(?:对|有)我(?:有)?(?:帮助|用|启发)/,
];

const noHelpPatterns = [
  /(?:这|你|这些|这样)(?:对|给|帮).{0,4}(?:我|自己).{0,4}(?:没什么|没有|没啥|完全没有)(?:帮助|用|效果|意义)/,
  /你(?:一直|总在|总是|不停地?)(?:问|重复|追问).{0,10}(?:相同|一样的|同样的|问题|我)/,
  /(?:重复|复述|复读).{0,10}(?:我的话|我说的|我刚才|我前面)/,
  /(?:没有|没什么|没太多|缺少).{0,8}(?:启发|新视角|新东西|新发现)/,
  /(?:像|感觉像|有点像).{0,8}(?:去医院看病|看病|问诊|问病)/,
  /问诊感|像在问诊|像问诊/,
  /(?:我|有点|感觉|现在|这段对话).{0,8}(?:聊不动了|聊不下去|聊不下去了|聊死了)/,
  /(?:不停|一直|总是|老是).{0,6}(?:问问问|追问|提问)|不停问问问/,
  /(?:共情|理解|接住).{0,6}(?:少了一点|不足|不够|太少)/,
  /(?:这段对话|跟你|和你|你).{0,10}(?:没|没有|缺少).{0,8}(?:推进|启发|新东西)/,
  /不是(?:我)?想解决(?:的)?(?:事|问题|事)/,
  /你(?:说|给|建议)的(?:都)?(?:不|没)(?:适合|对口|相关|是.{0,6}问题)/,
  /感觉(?:越聊|越说|越.{0,4}(?:焦虑|烦|乱|迷茫))/,
  /(?:说了|聊了).{0,8}(?:半天|这么久).{0,8}(?:还是|好像|似乎).{0,8}(?:没|不|回到)/,
  /不太是(?:我)?想(?:要|聊|解决)(?:的)?/,
];

export const correctionPatterns = [
  /你(?:理解|弄)错了/,
  /你.{0,6}(?:理解|领会).{0,4}(?:错|偏|反)/,
  /你(?:误会|搞错|弄反)了/,
  /不是这个意思/,
  /你说得不对/,
  /^(?:不是|不对)[，,、\s]*我(?:的)?意思是/,
  /^(?:我的意思是|我想表达的是|我说的是|我指的是)/,
  /(?:我)?(?:没有|没|并没有|并非).{0,8}(?:提到|说过|说).{0,12}(?:经济|收入|钱|欠钱|财务|房租)/,
  /不要(?:再)?往[^，。！？\\n]{0,20}分析/,
  /别(?:再)?往[^，。！？\\n]{0,20}分析/,
  /(?:我)?不是(?:不)?自信/,
  /不是(?:要|让).{0,4}你.{0,4}分析/,
];

const moneyMentionPattern = /收入|钱|金钱|财务|债务|房贷|消费|赚钱|经济压力|欠钱|房租/;
const careerMentionPattern = /工作|职场|职业|求职|转型|创业|事业|同事|领导|辞职|项目|面试/;

const actionRequestPattern = /怎么办|怎么做|给.{0,8}(?:建议|办法)|(?:要|想要).{0,4}(?:具体)?(?:建议|办法|方案)|方案|下一步|行动|该不该|要不要|别光安慰我|(?:怎么|如何).{0,12}(?:谈|说|开口|做|办|处理)|(?:今天|现在|接下来|先).{0,12}(?:做|办|处理).{0,8}(?:哪一件|什么|怎么)|(?:今天|现在|接下来).{0,12}(?:该|先).{0,8}(?:看|做|办|处理|什么)|(?:愿意|想|准备).{0,6}(?:做点事|行动起来)/;
const declinedActionPattern = /(?:别|不要|不用|不想|不必|无需|不需要|没有必要)\s*(?:再)?(?:给.{0,8}(?:建议|办法|方案)|建议|方案|办法|下一步|行动|(?:教|告诉|劝).{0,6}(?:怎么办|怎么做)|怎么办|怎么做)/;

export type ExplicitQuestionPreference = 'ASK' | 'DONT_ASK' | null;
const questionInvitationPattern = /你(?:现在)?(?:可以|能|就)?(?:继续)?问我(?:一个|些)?(?:问题)?|你问吧|你倒是问(?:我|啊|吧)?|你(?:都|怎么)?(?:不|没)(?:问|提问)(?:我)?(?:问题)?(?:吗|呢|啊)?|(?:你)?倒是问(?:我)?(?:一下)?(?:啊|吧|呢)?|你来(?:问|引导我)|现在你问我|接下来问我|可以继续问我|你继续问我/;
const questionDeclinePattern = /别(?:再)?问(?:我)?(?:了|吧|啊)?|不要再问(?:我)?|先别问(?:我)?|暂时别问(?:我)?|不想被问|不想再回答问题|不要追问|别追问/;

export function detectHelpProgress(text: string): HelpProgressSignal {
  if (selfInsightPatterns.some((pattern) => pattern.test(text))) return 'PROGRESS';
  if (progressPatterns.some((pattern) => pattern.test(text))) return 'PROGRESS';
  if (noHelpPatterns.some((pattern) => pattern.test(text))) return 'NO_HELP';
  return 'UNDETERMINED';
}

export function classifyConcern(text: string): TopicCode[] {
  const tags = topicRules.filter(([, words]) => words.some((word) => text.includes(word))).map(([tag]) => tag);
  return tags.length ? tags : ['OTHER'];
}

export function deniedTopicsForText(text: string) {
  const denied: TopicCode[] = [];
  const explicitMoneyDenial = /(?:我)?(?:没有|没|并没有|并非).{0,8}(?:提到|说过|说).{0,12}(?:经济|收入|钱|欠钱|财务|房租)/.test(text)
    || /(?:跟|和|与).{0,3}(?:钱|金钱|经济|收入|财务).{0,4}(?:没关系|没有关系|无关|不相关)/.test(text);
  if (explicitMoneyDenial) denied.push('MONEY');
  const explicitCareerDenial = /(?:不是|并不是|不属于).{0,2}(?:工作|职场|职业|求职|事业|同事|领导|项目)/.test(text)
    || /(?:工作|职场|职业|求职|事业|同事|领导|项目)(?:的问题|压力|原因|方向|这件事)?(?:不是|并非|不属于|无关|没关系)/.test(text)
    || /(?:跟|和|与)(?:工作|职场|职业|求职|事业|同事|领导|项目).{0,2}(?:没关系|没有关系|无关|不相关)/.test(text)
    || /(?:我)?(?:没有|没|并没有|并非).{0,8}(?:提到|说过|说).{0,12}(?:工作|职场|职业|求职|事业|同事|领导|项目)/.test(text);
  if (explicitCareerDenial) denied.push('CAREER');
  return denied;
}

export function effectiveUserLines(lines: string[], latestText: string) {
  const denied = new Set(deniedTopicsForText(latestText));
  if (!denied.size) return lines;
  return lines.filter((line) => {
    if (!denied.has('MONEY') || !moneyMentionPattern.test(line)) return true;
    if (deniedTopicsForText(line).includes('MONEY')) return true;
    return careerMentionPattern.test(line) ? line.replace(moneyMentionPattern, '').trim() : false;
  }).filter(Boolean);
}

export function userTextOnly(latestText: string, contextText: string) {
  const prior = contextText
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('AI：'))
    .map((line) => line.replace(/^\s*用户：/, '').trim())
    .filter(Boolean);
  const lines = [...prior, latestText.trim()].filter(Boolean);
  return effectiveUserLines(lines, lines.join('\n')).join('\n').slice(-18_000);
}

export function detectIssueSwitch(latestText: string, previousText = '', previousTopics: TopicCode[] = []) {
  const latest = latestText.trim();
  const previous = previousText.trim();
  if (!latest || !previous) return { detected: false, confidence: 0 };
  const explicitSwitch = /(?:另外|还有个事情|还有一件事|换个话题|我还想问一个|我还想说一个|其实我最近还|再说一个|另一个问题)/.test(latest);
  if (!explicitSwitch && correctionPatterns.some((pattern) => pattern.test(latest))) return { detected: false, confidence: 0.05 };
  const previousTopicSet = new Set(previousTopics.length ? previousTopics : classifyConcern(previous));
  const latestTopics = classifyConcern(latest);
  const novelTopics = latestTopics.filter((topic) => topic !== 'OTHER' && !previousTopicSet.has(topic));
  const continuationSignals = /(?:所以|因此|也|还|同时|影响|导致|因为|晚上|睡眠|失眠|白天|这件事)/.test(latest);
  const careContext = /(?:手术|住院|看病|医院|生病|病情|照顾|陪护|康复|治疗|身体不好|身体状况)/.test(previous);
  const workOrMoneyDecision = /(?:辞职|换工作|求职|请假|回去|收入|工作安排|工作)/.test(latest);
  const decisionOrSolutionLanguage = /(?:一想到|要不要|该不该|是不是|考虑|打算|准备|决定|害怕|担心|怎么安排|怎么办|如何|以后|如果|辞职后|请假后)/.test(latest);
  const currentCareReference = /(?:照顾|陪护|陪(?:她|他|妈妈|爸爸|父母|家人)|妈妈|爸爸|父母|家人|手术|住院|看病|医院|生病|病情|康复|治疗|回家|回去)/.test(latest);
  const explicitlySeparateConcern = /(?:和|跟).{0,20}(?:无关|不是一回事)|(?:不是|并非).{0,12}(?:因为|为了).{0,12}(?:照顾|手术|住院|看病|医院|生病|病情)/.test(latest);
  const careDecisionContinuation = careContext && currentCareReference && workOrMoneyDecision && decisionOrSolutionLanguage && !explicitlySeparateConcern;
  const strongNewTopic = /(?:离.{0,2}婚|刚分手|分手后|婚姻|伴侣|孩子|亲子|父母|原生家庭|辞职|换工作|求职|债务|房贷|法律|诉讼)/.test(latest);
  const strongTopicAlreadyInIssue = (/(?:离.{0,2}婚|刚分手|分手后|婚姻|伴侣)/.test(latest) && previousTopicSet.has('INTIMACY'))
    || (/(?:孩子|亲子)/.test(latest) && previousTopicSet.has('PARENTING'))
    || (/(?:父母|原生家庭)/.test(latest) && previousTopicSet.has('FAMILY'))
    || (/(?:辞职|换工作|求职)/.test(latest) && previousTopicSet.has('CAREER'))
    || (/(?:债务|房贷)/.test(latest) && previousTopicSet.has('MONEY'));
  const strongNewDomain = strongNewTopic && !strongTopicAlreadyInIssue;
  if (explicitSwitch) return { detected: true, confidence: 0.98 };
  const causalLink = /因为|导致|影响|引起|牵连|连带|所以|因此/.test(latest)
    && latestTopics.some((topic) => topic !== 'EMOTION' && previousTopicSet.has(topic));
  if (causalLink) return { detected: false, confidence: 0.12 };
  if (careDecisionContinuation) return { detected: false, confidence: 0.12 };
  const novelDomains = novelTopics.filter((topic) => topic !== 'EMOTION');
  if ((novelDomains.length > 0 || strongNewDomain) && (strongNewDomain || !continuationSignals)) return { detected: true, confidence: 0.82 };
  return { detected: false, confidence: explicitSwitch ? 0.35 : 0.12 };
}

function intentClauses(text: string) {
  return text.split(/(?:但是|不过|可是|但)|[，,。！？!?；;\n]+/).map((clause) => clause.trim()).filter(Boolean);
}

export function explicitQuestionPreference(text: string): ExplicitQuestionPreference {
  const clauses = intentClauses(text);
  for (const clause of clauses.reverse()) {
    if (questionInvitationPattern.test(clause)) return 'ASK';
    if (questionDeclinePattern.test(clause)) return 'DONT_ASK';
  }
  return null;
}

export function resolveQuestionPreference(latestText: string, contextText = ''): ExplicitQuestionPreference {
  const latest = explicitQuestionPreference(latestText);
  if (latest) return latest;
  const priorUserMessages = contextText
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('AI：'))
    .map((line) => line.replace(/^\s*用户：/, '').trim())
    .filter(Boolean)
    .reverse();
  for (const message of priorUserMessages) {
    const preference = explicitQuestionPreference(message);
    if (preference) return preference;
  }
  return null;
}

export function hasExplicitActionRequest(text: string) {
  return intentClauses(text)
    .some((clause) => actionRequestPattern.test(clause) && !declinedActionPattern.test(clause));
}

function hasExplicitActionDecline(text: string) {
  return intentClauses(text).some((clause) => declinedActionPattern.test(clause));
}

function isBroadEmotionActionRequest(text: string) {
  return text.length <= 30
    && /焦虑|难受|压力大|烦|低落|累|紧张|害怕/.test(text)
    && /怎么办|怎么做/.test(text)
    && !/具体|办法|步骤|下一步|先做|怎么和|怎么跟|明天|今天|工作优先级/.test(text);
}

export function isOptionComparisonRequest(text: string) {
  return /(?:我想|想|希望|帮我|请你|能不能).{0,12}(?:比较|对比|权衡)|(?:比较|对比|权衡).{0,12}(?:它们|这几个|几个方向|几个选项|各自|两者|三个|方向)/.test(text);
}

export function isExplicitPerspectiveRequest(text: string) {
  if (/(?:不想|不要|别|不愿意|没必要).{0,12}(?:未来|朋友视角|朋友的角度|换视角|想象)/.test(text)) return false;
  const friendView = /(?:如果|假如|假设).{0,12}(?:朋友|你信任的人).{0,20}(?:同样|经历|遇到|处境)|站在朋友的角度|朋友视角/.test(text);
  const futureView = /(?:未来的(?:我|你)|三年后.{0,12}(?:回头|回看|看今天|看现在)|几年后.{0,12}(?:回头|回看|看今天|看现在)|以后回头看|未来回头看|站在未来的?角度)/.test(text);
  return friendView || futureView;
}

export function hasExplicitClarificationRequest(text: string) {
  return isOptionComparisonRequest(text) || isExplicitPerspectiveRequest(text)
    || /(?:帮我|请你|能不能|想请你).{0,12}(?:理清|弄清|分析|梳理)|(?:为什么|到底).{0,10}(?:是|怎么回事)|(?:然后|接下来|所以)呢|具体写什么|(?:事情|思绪|脑子).{0,8}(?:乱|一团)|心里(?:很|有点)?着急|(?:我)?(?:想|希望).{0,12}(?:怎么理解|理解一下|理解清楚)/.test(text);
}

export function isExplicitContinuationRequest(text: string, contextText = '') {
  const normalized = text.trim().replace(/[。！？!?]+$/g, '');
  if (!/^(?:(?:那|所以)\s*)?(?:然后|接下来)(?:呢)?$/.test(normalized)) return false;
  const previousAssistant = contextText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^AI[：:]/.test(line))
    .at(-1);
  if (!previousAssistant) return false;
  const previousReply = previousAssistant.replace(/^AI[：:]\s*/, '').trim();
  return Boolean(previousReply)
    && !/[？?]/.test(previousReply)
    && !/(?:你愿意|能不能|要不要|你想不想|告诉我|说说|哪一件|哪一部分)/.test(previousReply)
    && !/(?:什么|吗|呢)[。.!！]?$/.test(previousReply);
}

function correctionDeclinesExploration(text: string) {
  return /(?:不要|别|不是要|不用).{0,8}(?:再)?(?:往|对着)?.{0,8}分析|不想回答|不想被问|只想倾诉|只想说说|不是这个意思|你说得不对|(?:我)?不是(?:不)?自信/.test(text);
}

export function detectIntent(text: string): UserIntent {
  if (isHumanHandoffDecline(text)) return 'VENTING';
  if (endPatterns.some((pattern) => pattern.test(text))) return 'WANTS_END';
  if (isProfessionalIdentityQuestion(text)) return 'WANTS_CLARITY';
  if (isUndecidedHumanHelpQuestion(text)) return 'WANTS_CLARITY';
  if (wantsHumanBooking(text)) return 'WANTS_HUMAN';
  if (explicitQuestionPreference(text) === 'ASK') return 'WANTS_CLARITY';
  if (correctionPatterns.some((pattern) => pattern.test(text))) {
    if (hasExplicitActionRequest(text)) return 'WANTS_ACTION';
    if (hasExplicitActionDecline(text)) return 'WANTS_COMFORT';
    if (hasExplicitClarificationRequest(text)) return 'WANTS_CLARITY';
    return correctionDeclinesExploration(text) ? 'WANTS_COMFORT' : 'VENTING';
  }
  if (isBroadEmotionActionRequest(text)) return 'WANTS_CLARITY';
  if (hasExplicitActionRequest(text)) return 'WANTS_ACTION';
  if (/别给我建议|不想听建议|只想倾诉|先听我说|陪我一会|不用分析|(?:只想|就想|只是想把?)(?:把)?[^。！？\n]{0,30}(?:(?:感觉|感受|心里话).{0,8})?说出来/.test(text) || hasExplicitActionDecline(text)) return 'WANTS_COMFORT';
  if (hasExplicitClarificationRequest(text)) return 'WANTS_CLARITY';
  if (/理清|弄清|分析|为什么|到底|看不明白|梳理|帮我理/.test(text)) return 'WANTS_CLARITY';
  if (/别(?:再)?(?:给我|往)?.{0,4}分析|不用(?:再)?分析|不想被分析(?![成为])/.test(text)) return 'WANTS_COMFORT';
  return 'VENTING';
}

export function resolveConversationIntent(latestText: string, contextText = ''): UserIntent {
  const latest = detectIntent(latestText);
  if (latest !== 'VENTING') return latest;
  if (correctionPatterns.some((pattern) => pattern.test(latestText))) return latest;
  const priorUserMessages = contextText
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('AI：'))
    .map((line) => line.replace(/^\s*用户：/, '').trim())
    .filter(Boolean)
    .reverse();
  for (const message of priorUserMessages) {
    const prior = detectIntent(message);
    if (prior === 'WANTS_COMFORT') return prior;
    if (prior !== 'VENTING') break;
  }
  return latest;
}
