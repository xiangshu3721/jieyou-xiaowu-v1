import type { ConversationAnalysis } from '../src/shared.js';
import { selectMethodHint } from './method-selection.js';

/**
 * Keep the model-facing control plane small. The full analysis remains on the
 * server for routing, auditing, booking and safety; repeating it in every
 * prompt adds cost without giving the model a new instruction.
 */
export function modelGuidanceFor(analysis: ConversationAnalysis, latestUserMessage = '') {
  const methodId = latestUserMessage ? selectMethodHint(analysis, latestUserMessage).method_id : 'NONE';
  const q06MethodHint = methodId === 'MM_05_Q06_FRIEND_VIEW' || methodId === 'MM_05_Q06_FUTURE_VIEW' ? methodId : undefined;
  return {
    current_issue_id: analysis.current_issue_id,
    issue_status: analysis.issue_status,
    user_intent: analysis.user_intent,
    response_goal: analysis.response_goal,
    reply_length: analysis.reply_length,
    ask_question: analysis.ask_question,
    no_more_questions: analysis.no_more_questions,
    // `ask_question` is only the server's suggested structured gap. When it is
    // false but `no_more_questions` is also false, the model may still ask one
    // natural, context-specific open question if that is the most useful move.
    open_question_allowed: !analysis.no_more_questions,
    response_strategy: analysis.primary_response_strategy,
    // D11: carry one current-Issue user-stated anchor so open questions stay concrete.
    question_anchor: analysis.no_more_questions ? null : analysis.problem_map.scene_summary,
    autonomy_boundary: '普通对话不得给答案、步骤、练习、行动清单或替用户决定；即使用户要求方法，也先镜像已知处境，帮助其看见感受、矛盾、需要或可选方向。普通探索若确有价值，只问一个问题：优先以 question_anchor 或用户最新明确表达中的具体事件、行为、选择或冲突为锚点，只探一个尚未说清且会改变理解/支持的未知点。next_question 是信息缺口提示，不是必须照抄的问卷；应转写成自然、可自由叙述的问题。不要列举用户未提及的睡眠、工作、关系等领域，不默认使用二选一、是非题或量表，也不要在已有具体场景时泛问“你最在意什么/能多说吗”。没有可靠锚点或没有高价值未知点时可以留白。只在安全、专业边界或明确预约时遵循相应服务义务。',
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
