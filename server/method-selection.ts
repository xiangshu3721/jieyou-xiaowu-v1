import type { ConversationAnalysis } from '../src/shared.js';

/**
 * D8 S1：只用于离线/内部影子评测的镜像方法提示。
 *
 * 此函数不接入 Worker、HTTP、Prompt、API 响应或持久化；
 * 它不改变 primary_response_strategy、routing、Issue 或任何用户可见行为。
 * current_job 影子分类也不作为输入，避免把低置信任务标签升级为控制权。
 */
export type MirrorMethodHint =
  | 'MM_02_FOCUS'
  | 'MM_03_QUANTIFY'
  | 'MM_04_CLARIFY'
  | 'MM_05_Q01_FACT'
  | 'MM_05_Q05_SCALE'
  | 'MM_05_Q06_FRIEND_VIEW'
  | 'MM_05_Q06_FUTURE_VIEW'
  | 'MM_05_Q07_OBSERVATION'
  | 'MM_05_Q08_GENTLE_PROBE'
  | 'MM_06_HOLDING_LISTENING'
  | 'MM_07_PERSPECTIVE_UNDERSTANDING'
  | 'MM_08_EMPATHIC_RESPONDING'
  | 'MM_09_EVIDENCE_BASED_PRAISE'
  | 'NONE';

export type MethodHintReason =
  | 'HIGHER_PRIORITY_BOUNDARY'
  | 'ISSUE_NOT_ACTIVE'
  | 'EXPLICIT_USER_REQUEST'
  | 'STRATEGY_MAPPING'
  | 'INSUFFICIENT_EVIDENCE'
  | 'STRATEGY_NOT_MAPPED';

export interface MethodHintResult {
  method_id: MirrorMethodHint;
  reason_code: MethodHintReason;
}

type MethodSelectionInput = Pick<
  ConversationAnalysis,
  | 'routing'
  | 'safety_status'
  | 'issue_status'
  | 'control_intent'
  | 'handoff_mode'
  | 'show_booking_button'
  | 'primary_response_strategy'
  | 'user_intent'
  | 'problem_map'
  | 'next_question'
  | 'confirmed_facts'
>;

const noMethod = (reason_code: MethodHintReason): MethodHintResult => ({
  method_id: 'NONE',
  reason_code,
});

const correctionPattern = /你(?:理解|听|弄)错了|我(?:说的)?不是.{0,18}(?:而是|是)|不是这个意思|我指的是|刚才那句不是/;
const emotionPattern = /焦虑|害怕|恐惧|难受|委屈|生气|愤怒|失望|孤独|紧张|难过|疲惫|心疼|担心|伤心/;
const friendViewPattern = /朋友.{0,12}(?:同样|经历|遇到)|如果.{0,8}朋友|站在朋友的角度|像对待朋友/;
const futureViewPattern = /未来的我|三年后|几年后|以后回头看|未来回头看/;
const perspectiveUnderstandingPattern = /站在.{0,8}角度|理解对方的立场|换位思考|从对方的角度/;
const praiseRequestPattern = /夸夸我|肯定我一下|有什么值得肯定|可以夸夸我吗|说说我做得好的地方/;
const scaleQuestionPattern = /0\s*[-～至到]\s*10|几分|刻度|打分|评分/;
const gentleProbePattern = /还有什么想补充|还有没有想说|继续说说|再多说一点|这部分还有什么/;
const switchOrStopControls = new Set([
  'SWITCH_TOPIC',
  'ACCEPT_HANDOFF',
  'PAUSE_TOPIC',
  'RESOLVE_TOPIC',
  'CLOSE_TOPIC',
]);

/**
 * 根据服务端已经选定的主策略，给出 0 或 1 个方法候选。
 * 所有分支均为保守提示；无明确证据时返回 NONE。
 */
export function selectMethodHint(
  analysis: MethodSelectionInput,
  latestUserMessage: string,
): MethodHintResult {
  const latest = latestUserMessage.trim();
  if (
    analysis.safety_status !== 'NO_SIGNAL_DETECTED'
    || analysis.routing !== 'AI_SUPPORT'
    || analysis.handoff_mode !== 'NONE'
    || analysis.show_booking_button
    || analysis.user_intent === 'WANTS_HUMAN'
  ) {
    return noMethod('HIGHER_PRIORITY_BOUNDARY');
  }

  if (
    analysis.issue_status !== 'ACTIVE'
    || (analysis.control_intent && switchOrStopControls.has(analysis.control_intent))
  ) {
    return noMethod('ISSUE_NOT_ACTIVE');
  }

  if (!latest) return noMethod('INSUFFICIENT_EVIDENCE');

  const strategy = analysis.primary_response_strategy;

  // 纠正必须先撤回错误理解；方法提示不能复活被用户否定的旧假设。
  if (correctionPattern.test(latest)) {
    return { method_id: 'MM_04_CLARIFY', reason_code: 'EXPLICIT_USER_REQUEST' };
  }

  // MM-09 仅在用户主动邀请且已有具体事实依据时作为候选。
  if (praiseRequestPattern.test(latest)) {
    if (analysis.confirmed_facts.length > 0 && ['MIRROR', 'LISTEN', 'EMPATHIZE', 'NORMALIZE'].includes(strategy)) {
      return { method_id: 'MM_09_EVIDENCE_BASED_PRAISE', reason_code: 'EXPLICIT_USER_REQUEST' };
    }
    return noMethod('INSUFFICIENT_EVIDENCE');
  }

  // MM-07 只在用户明确邀请换位理解时出现，不推测第三方真实动机。
  if (
    perspectiveUnderstandingPattern.test(latest)
    && ['MIRROR', 'REFRAME'].includes(strategy)
  ) {
    return { method_id: 'MM_07_PERSPECTIVE_UNDERSTANDING', reason_code: 'EXPLICIT_USER_REQUEST' };
  }

  switch (strategy) {
    case 'LISTEN':
      return { method_id: 'MM_06_HOLDING_LISTENING', reason_code: 'STRATEGY_MAPPING' };

    case 'MIRROR':
      return analysis.problem_map.scene_summary || analysis.confirmed_facts.length > 0
        ? { method_id: 'MM_05_Q07_OBSERVATION', reason_code: 'STRATEGY_MAPPING' }
        : { method_id: 'MM_06_HOLDING_LISTENING', reason_code: 'STRATEGY_MAPPING' };

    case 'EMPATHIZE':
      return emotionPattern.test(latest)
        ? { method_id: 'MM_08_EMPATHIC_RESPONDING', reason_code: 'STRATEGY_MAPPING' }
        : { method_id: 'MM_06_HOLDING_LISTENING', reason_code: 'STRATEGY_MAPPING' };

    case 'CLARIFY_FACT':
      return /不清楚|指的是谁|具体指谁|指的(?:是)?谁|什么意思|哪一件|具体是|说的是哪/.test(latest)
        ? { method_id: 'MM_04_CLARIFY', reason_code: 'STRATEGY_MAPPING' }
        : { method_id: 'MM_05_Q01_FACT', reason_code: 'STRATEGY_MAPPING' };

    case 'QUANTIFY':
      if (scaleQuestionPattern.test(analysis.next_question || '')) {
        return { method_id: 'MM_05_Q05_SCALE', reason_code: 'STRATEGY_MAPPING' };
      }
      if (analysis.problem_map.issue_types.filter((topic) => topic !== 'OTHER').length > 1) {
        return { method_id: 'MM_03_QUANTIFY', reason_code: 'STRATEGY_MAPPING' };
      }
      return noMethod('INSUFFICIENT_EVIDENCE');

    case 'CLARIFY_GOAL':
      return { method_id: 'MM_02_FOCUS', reason_code: 'STRATEGY_MAPPING' };

    case 'REFRAME':
      if (futureViewPattern.test(latest)) {
        return { method_id: 'MM_05_Q06_FUTURE_VIEW', reason_code: 'EXPLICIT_USER_REQUEST' };
      }
      if (friendViewPattern.test(latest)) {
        return { method_id: 'MM_05_Q06_FRIEND_VIEW', reason_code: 'EXPLICIT_USER_REQUEST' };
      }
      return noMethod('INSUFFICIENT_EVIDENCE');

    case 'NORMALIZE':
      return emotionPattern.test(latest)
        ? { method_id: 'MM_08_EMPATHIC_RESPONDING', reason_code: 'STRATEGY_MAPPING' }
        : noMethod('INSUFFICIENT_EVIDENCE');

    case 'CONTINUE':
      return gentleProbePattern.test(latest)
        ? { method_id: 'MM_05_Q08_GENTLE_PROBE', reason_code: 'EXPLICIT_USER_REQUEST' }
        : noMethod('INSUFFICIENT_EVIDENCE');

    case 'ASSESSMENT':
    case 'PROVIDE_HELP':
    case 'SUMMARIZE':
    case 'HANDOFF':
      return noMethod('STRATEGY_NOT_MAPPED');

    default: {
      const exhaustive: never = strategy;
      return exhaustive;
    }
  }
}
