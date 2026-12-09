import type { ConversationAnalysis } from '../src/shared.js';
import { isExplicitContinuationRequest } from './rules.js';
import { selectMethodHint } from './method-selection.js';

/**
 * Keep the model-facing control plane small. The full analysis remains on the
 * server for routing, auditing, booking and safety; repeating it in every
 * prompt adds cost without giving the model a new instruction.
 */
export function modelGuidanceFor(analysis: ConversationAnalysis, latestUserMessage = '') {
  const methodId = latestUserMessage ? selectMethodHint(analysis, latestUserMessage).method_id : 'NONE';
  const q06MethodHint = methodId === 'MM_05_Q06_FRIEND_VIEW' || methodId === 'MM_05_Q06_FUTURE_VIEW' ? methodId : undefined;
  const continuationRequested = isExplicitContinuationRequest(latestUserMessage);
  return {
    current_issue_id: analysis.current_issue_id,
    issue_status: analysis.issue_status,
    user_intent: analysis.user_intent,
    response_goal: analysis.response_goal,
    reply_length: analysis.reply_length,
    ask_question: analysis.ask_question,
    no_more_questions: analysis.no_more_questions,
    // HELP 请求本轮先提供实际支持，不允许用追问替代回答；NO_HELP 反馈本轮先承认并改变方式。
    open_question_allowed: !analysis.no_more_questions && analysis.response_goal !== 'HELP' && analysis.help_progress !== 'NO_HELP' && !continuationRequested,
    continue_without_question: continuationRequested,
    response_strategy: analysis.primary_response_strategy,
    // D11: carry one current-Issue user-stated anchor so open questions stay concrete.
    question_anchor: analysis.no_more_questions || analysis.response_goal === 'HELP' || analysis.help_progress === 'NO_HELP'
      ? null
      : analysis.problem_map.scene_summary,
    autonomy_boundary: '普通对话不得替用户拍板或给高负担长计划。用户明确问怎么办/怎么做/下一步时，response_goal=HELP：先基于已知事实给一个具体、低风险、可选择的方向或第一步，不要只反问，也不要先说不急着给方法；只有答案确实会改变建议时才补一个必要问题。用户只说“然后呢/接下来呢”时，continue_without_question=true：这表示请 AI 推进当前话题，不是继续盘问；基于已有事实给出一个新的观察、判断或轻量支持，不重复上一轮镜像，不以问题把推进责任交还给用户。用户只想倾诉或拒绝建议时不主动给方案。help_progress=NO_HELP 表示用户正在反馈当前对话无帮助：先具体承认哪里没做好，本轮停止追问，不辩解、不重复用户原话；改用新的理解、视角或实际回应。普通探索若确有价值，只问一个问题：优先以 question_anchor 或用户最新明确表达中的具体事件、行为、选择或冲突为锚点，只探一个尚未说清且会改变理解/支持的未知点。next_question 是信息缺口提示，不是必须照抄的问卷；不要列举用户未提及的领域，不默认使用二选一、是非题或量表，也不要在已有具体场景时泛问“你最在意什么/能多说吗”。没有可靠锚点或没有高价值未知点时可以留白。安全、专业边界和明确预约仍遵循服务端规则。',
    next_question: analysis.ask_question ? analysis.next_question : null,
    routing: analysis.routing,
    safety_status: analysis.safety_status,
    assessment: analysis.assessment,
    handoff_mode: analysis.handoff_mode,
    handoff_state: analysis.handoff_state,
    booking_preference: analysis.booking_preference,
    show_booking_button: analysis.show_booking_button,
    booking_button_text: analysis.booking_button_text,
    known_facts: analysis.known_facts,
    asked_fields: analysis.asked_fields,
    unresolved_fields: analysis.unresolved_fields,
    confirmed_goal: analysis.confirmed_goal,
    // JTBD-03：帮助进展信号，模型据此调整回应
    // PROGRESS：肯定用户说出的具体变化，不庆功
    // NO_HELP：改变帮助方式，不重复盘问
    // UNDETERMINED：不宣称已有进展或问题解决
    help_progress: analysis.help_progress,
    ...(q06MethodHint ? { selected_method_hint: q06MethodHint } : {}),
  };
}
