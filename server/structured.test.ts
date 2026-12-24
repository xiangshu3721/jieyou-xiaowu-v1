import { describe, expect, it } from 'vitest';
import { analyzeConversation, buildConversationUnderstanding, emergencyReply, safetyClarificationReply } from './rules.js';
import { applyDeclinedHandoff } from './issue.js';
import { fallbackReply, mergeAnalysis, naturalReply, normalizeUserReply, parseAssistantOutput, replyPartsForDisplay } from './structured.js';

describe('结构化 AI 输出校验', () => {
  it('解析合法 JSON，不把内部字段直接当成用户回复', () => {
    const parsed = parseAssistantOutput(JSON.stringify({
      conversation_state: 'EXPLORATION',
      primary_topic: 'CAREER',
      secondary_topics: ['EMOTION'],
      user_intent: 'WANTS_CLARITY',
      routing_state: 'AI_SELF_HELP',
      booking_preference: 'NOT_EXPRESSED',
      safety_status: 'NO_SIGNAL_DETECTED',
      confirmed_facts: ['最近工作压力很大'],
      assistant_reply: '我们先把你最想厘清的那一部分说具体一点。',
    }));
    expect(parsed?.reply).toContain('厘清');
    expect(parsed?.analysis.primary_topic).toBe('CAREER');
  });

  it('解析 V1.2 导诊字段，并限制枚举和值域', () => {
    const parsed = parseAssistantOutput(JSON.stringify({
      routing: 'AI_SUPPORT',
      complexity: 'MODERATE',
      depth_level: 'D1',
      diagnostic_sufficiency: 1.4,
      information_gaps: ['现实约束'],
      assessment: { needed: true, recommended_tool: '职业兴趣与决策辅助', reason: '帮助比较选项' },
      assistant_reply: '我们先看一个最关键的现实约束。',
    }));
    expect(parsed?.analysis.routing).toBe('AI_SUPPORT');
    expect(parsed?.analysis.complexity).toBe('MODERATE');
    expect(parsed?.analysis.depth_level).toBe('D1');
    expect(parsed?.analysis.diagnostic_sufficiency).toBe(1);
    expect(parsed?.analysis.assessment?.needed).toBe(true);
  });

  it('解析 V1.3 回复节奏和交接字段，并限制值域', () => {
    const parsed = parseAssistantOutput(JSON.stringify({
      conversation_mode: 'HANDOFF',
      response_goal: 'HANDOFF',
      problem_clarity: 1.4,
      severity_level: 'MODERATE_HIGH',
      ai_help_value: -1,
      human_help_value: 0.8,
      handoff_state: 'OFFERED',
      reply_length: 'SHORT',
      ask_question: true,
      show_booking_button: true,
      handoff_ready: true,
      assistant_reply: '我们先停在这里，不再继续追问。',
    }));
    expect(parsed?.analysis.conversation_mode).toBe('HANDOFF');
    expect(parsed?.analysis.problem_clarity).toBe(1);
    expect(parsed?.analysis.ai_help_value).toBe(0);
    expect(parsed?.analysis.handoff_state).toBe('OFFERED');
    expect(parsed?.analysis.reply_length).toBe('SHORT');
  });

  it('解析 V1.4 快速交接字段，并限制枚举和值域', () => {
    const parsed = parseAssistantOutput(JSON.stringify({
      handoff_mode: 'QUICK_HANDOFF',
      minimum_sufficient_judgment: true,
      human_intent: 'NOT_EXPLICIT',
      ai_can_help_now: false,
      ai_further_value: 'LOW',
      human_help_level: 'HIGH',
      no_more_questions: true,
      booking_button_text: '预约真人聊聊',
      booking_summary_ready: true,
      assistant_reply: '这个事情找真人完整聊一次会更合适。',
    }));
    expect(parsed?.analysis.handoff_mode).toBe('QUICK_HANDOFF');
    expect(parsed?.analysis.minimum_sufficient_judgment).toBe(true);
    expect(parsed?.analysis.human_intent).toBe('NOT_EXPLICIT');
    expect(parsed?.analysis.ai_further_value).toBe('LOW');
    expect(parsed?.analysis.human_help_level).toBe('HIGH');
    expect(parsed?.analysis.no_more_questions).toBe(true);
    expect(parsed?.analysis.booking_button_text).toBe('预约真人聊聊');
  });

  it('模型输出异常时返回安全降级结果', () => {
    expect(parseAssistantOutput('{not-json}')).toBeNull();
    const analysis = analyzeConversation('我最近工作压力很大');
    expect(fallbackReply(analysis)).toMatch(/[？?]/);
  });

  it('模型未遵守 JSON 协议时保留安全的自然语言回复，避免重复固定降级文案', () => {
    expect(naturalReply('抱歉，刚才的回复可能显示不全。我重新说一遍：\n\n我在听你说。')).toContain('显示不全');
    expect(naturalReply('{"assistant_reply":"内部字段"}')).toBeNull();
    expect(naturalReply('```json\n{"assistant_reply":"内部字段"}\n```')).toBeNull();
  });

  it('只把自然空行分成 1 到 3 个展示气泡，不拆句或拆安全交接回复', () => {
    const normal = analyzeConversation('最近有点自由散漫，不知道该怎么赚钱');
    expect(replyPartsForDisplay('先别急着把自己归成不自律。\n\n先把眼下要解决的收入问题看清。', normal))
      .toEqual(['先别急着把自己归成不自律。', '先把眼下要解决的收入问题看清。']);
    expect(replyPartsForDisplay('一句话也不拆。', normal)).toEqual(['一句话也不拆。']);
    expect(replyPartsForDisplay('第一。\n\n第二。\n\n第三。\n\n第四。', normal)).toEqual(['第一。\n\n第二。\n\n第三。\n\n第四。']);
    expect(replyPartsForDisplay('请先联系身边的人。\n\n现在不要独自待着。', { ...normal, safety_status: 'URGENT' }))
      .toEqual(['请先联系身边的人。\n\n现在不要独自待着。']);
  });

  it('Fallback 尊重倾诉意愿和 ask_question=false，不机械追问或给建议', () => {
    const comfort = analyzeConversation('我最近很累，只想倾诉，不想听建议');
    expect(fallbackReply(comfort)).toContain('先听着');
    expect(fallbackReply(comfort)).not.toMatch(/[？?]/);
    expect(fallbackReply(comfort)).not.toMatch(/建议你|可以先做|试试|应该/);

    const noQuestion = analyzeConversation('最近总是焦虑怎么办');
    expect(noQuestion).toMatchObject({ user_intent: 'WANTS_CLARITY', response_goal: 'CLARIFY', ask_question: true, reply_length: 'SHORT' });
    expect(fallbackReply(noQuestion, { latestUserMessage: '最近总是焦虑怎么办' })).toMatch(/焦虑一直在缠着你/);

    const clarification = analyzeConversation('最近很累，能帮我理清楚吗');
    expect(clarification.ask_question).toBe(true);
    expect(fallbackReply(clarification)).toMatch(/[？?]/);
    expect(fallbackReply(clarification, { allowQuestion: false })).not.toMatch(/[？?]/);

    const actionContext = '用户：最近任务量很大很重，想到全部做完就觉得压得慌。';
    const action = analyzeConversation('那怎么办呢？', actionContext, { userTurnCount: 5 });
    expect(action).toMatchObject({
      user_intent: 'WANTS_ACTION',
      response_goal: 'HELP',
      primary_response_strategy: 'PROVIDE_HELP',
      ask_question: false,
    });
    const actionFallback = fallbackReply(action, {
      latestUserMessage: '那怎么办呢？',
      recentUserMessages: ['最近任务量很大很重，想到全部做完就觉得压得慌。'],
    });
    expect(actionFallback).toContain('今天必须完成');
    expect(actionFallback).not.toMatch(/[？?]/);

    const feedback = analyzeConversation('我又聊不动了');
    expect(feedback.help_progress).toBe('NO_HELP');
    expect(fallbackReply(feedback, { latestUserMessage: '我又聊不动了' })).not.toMatch(/[？?]/);
  });

  it('D11.9：用户投诉问诊或无启发时，降级回复先止问，并在同 Issue 有事实时提供新视角', () => {
    const previous = '最近任务量很大很重，想到全部做完就觉得压得慌。';
    const feedback = '你一直问问问，像在医院问诊，没有启发';
    const analysis = analyzeConversation(feedback, `用户：${previous}`, { userTurnCount: 2 });
    expect(analysis.help_progress).toBe('NO_HELP');
    const reply = fallbackReply(analysis, {
      latestUserMessage: feedback,
      issueUserContext: `用户：${previous}`,
      recentUserMessages: [previous, feedback],
    });
    expect(reply).toContain('像在问诊');
    expect(reply).toContain('两层压力');
    expect(reply).not.toMatch(/[？?]/);
    expect(reply).not.toMatch(/预约|真人/);
    expect(reply).not.toContain('我会直接回应');

    // No previous scene: acknowledge the problem, but don't invent motives or circumstances.
    const noContextText = '你一直重复我的话';
    const noContext = analyzeConversation(noContextText);
    const noContextReply = fallbackReply(noContext, { latestUserMessage: noContextText });
    expect(noContextReply).toContain('不凭空猜测');
    expect(noContextReply).not.toMatch(/工作|伴侣|任务|[？?]/);
  });

  it('D11.6：模型降级时，“然后呢”也返回新理解，不退回问诊式提问', () => {
    const context = '用户：最近任务量很大很重，想到全部做完就觉得压得慌。\nAI：任务量压在那里，还没开始就先觉得重，这种卡确实很消耗人。';
    const analysis = analyzeConversation('然后呢', context, { userTurnCount: 5 });
    expect(analysis.primary_response_strategy).toBe('CONTINUE');
    const reply = fallbackReply(analysis, {
      latestUserMessage: '然后呢',
      recentUserMessages: ['最近任务量很大很重，想到全部做完就觉得压得慌。'],
    });
    expect(reply).toContain('两层压力叠在一起');
    expect(reply).not.toMatch(/[？?]/);
    expect(reply).not.toContain('你现在最想先弄清');
  });

  it('D11.8：CONTINUE 保留有效推进内容，拦截模型附加追问；纯追问降级', () => {
    const analysis = analyzeConversation(
      '然后呢',
      '用户：其实会感觉任务量很大很重',
      { userTurnCount: 2, precedingAssistantReply: '任务量压在那里，还没开始就先觉得重，这种卡确实很消耗人。' },
    );
    expect(analysis.primary_response_strategy).toBe('CONTINUE');
    const context = {
      latestUserMessage: '然后呢',
      recentUserMessages: ['其实会感觉任务量很大很重', '然后呢'],
    };
    const withQuestion = normalizeUserReply(
      '这里其实有两层压力：事情多，以及想到必须全部做完时的压迫感。你更想先处理哪一头？',
      analysis,
      context,
    );
    expect(withQuestion).toContain('两层压力');
    expect(withQuestion).not.toMatch(/[？?]/);
    const onlyQuestion = normalizeUserReply('那你想先处理哪一头？', analysis, context);
    expect(onlyQuestion).toContain('两层压力');
    expect(onlyQuestion).not.toMatch(/[？?]/);
  });

  it('D11.8：明确 HELP 不以反问代替实际帮助，也保留可用的一步支持', () => {
    const analysis = analyzeConversation('工作压力很大，我该怎么办，给我个下一步', '', { userTurnCount: 1 });
    expect(analysis).toMatchObject({ routing: 'AI_SUPPORT', response_goal: 'HELP' });
    const context = {
      latestUserMessage: '工作压力很大，我该怎么办，给我个下一步',
      recentUserMessages: ['工作压力很大，我该怎么办，给我个下一步'],
    };
    const reply = normalizeUserReply('先把今天最紧急的一项工作挑出来，明确它的交付边界。你觉得呢？', analysis, context);
    expect(reply).toContain('最紧急');
    expect(reply).not.toMatch(/[？?]/);

    const onlyQuestion = normalizeUserReply('那你现在最想先处理哪一件？', analysis, context);
    expect(onlyQuestion).not.toMatch(/[？?]/);
    expect(onlyQuestion).toMatch(/最占精力|今天必须完成|最紧急/);
  });

  it('明确只想倾诉时移除模型追问，但普通对话保留有价值的开放问题', () => {
    const comfort = analyzeConversation('我只想把这些乱七八糟的感觉说出来。');
    expect(normalizeUserReply('那就说吧。你最怕的是什么？', comfort)).toBe('那就说吧。');
    expect(normalizeUserReply('你最怕的是什么？', comfort)).not.toMatch(/[？?]/);
    expect(normalizeUserReply('房租这件事很实在。如果愿意，可以先把房租金额列出来。', comfort))
      .toBe('房租这件事很实在。');

    const normal = analyzeConversation('完全没有收入。');
    expect(normalizeUserReply('收入断了，压力会很具体。你现在还能撑多久？', normal))
      .toBe('收入断了，压力会很具体。你现在还能撑多久？');

    const explicitComfort = analyzeConversation('我只想说说，别给建议');
    expect(normalizeUserReply('我听见你很累。你最想先说哪一部分？', explicitComfort))
      .toBe('我听见你很累。');

    const action = analyzeConversation('现在我愿意做点事，但别给长计划。');
    expect(action.response_goal).toBe('HELP');
    expect(normalizeUserReply('今天先把下个月房租和手头可用的钱写下来。', action))
      .toContain('写下来');
  });


  it('用户只纠正理解、未邀请继续探索时，服务端移除模型追加的追问', () => {
    const context = '用户：我最近压力很大\\nAI：能多说说吗\\n用户：工作压力大，每天都累\\nAI：这种状态持续多久了\\n用户：好几个月了\\nAI：有没有试过什么办法\\n用户：试过沟通但没用';
    const analysis = analyzeConversation('你理解错了，不是工作的问题，是我和伴侣的沟通方式', context, { userTurnCount: 5 });
    expect(analysis).toMatchObject({ ask_question: false, no_more_questions: true, next_question: null });
    const reply = normalizeUserReply('我刚才理解偏了，你说的是伴侣沟通，而不是工作。那最近一次沟通卡住时，具体发生了什么？', analysis);
    expect(reply).toBe('我刚才理解偏了，你说的是伴侣沟通，而不是工作。');
    expect(reply).not.toMatch(/[？?]/);
  });


  it('服务端覆盖模型对口语化用药决策的不安全建议', () => {
    const latestUserMessage = '我正在吃抗抑郁药，药是不是该自己减量？';
    const analysis = analyzeConversation(latestUserMessage);
    expect(analysis.routing).toBe('PROFESSIONAL_REFERRAL');
    const reply = normalizeUserReply('可以先自行减量观察。', analysis, { latestUserMessage });
    expect(reply).toContain('不要自行更改');
    expect(reply).toContain('开药的医生');
    expect(reply).not.toContain('自行减量观察');
  });

  it('普通 Fallback 会直接回应求助，并只在上一条确为旧模板时补救', () => {
    const first = analyzeConversation('工作压力很大怎么办？');
    const firstReply = fallbackReply(first, { latestUserMessage: '工作压力很大怎么办？', allowQuestion: false });
    expect(firstReply).toContain('今天必须完成');
    expect(firstReply).not.toMatch(/[？?]/);

    const second = analyzeConversation('你这话啥意思？', '用户：工作压力很大怎么办？');
    const secondReply = fallbackReply(second, {
      latestUserMessage: '你这话啥意思？',
      recentUserMessages: ['工作压力很大怎么办？'],
      recentAssistantReplies: ['我先听着，也接住你刚才说的这部分。你可以按自己的节奏继续说，不必急着回答问题。'],
      allowQuestion: false,
    });
    expect(secondReply).toContain('被动');
    expect(secondReply).not.toBe('我先听着，也接住你刚才说的这部分。你可以按自己的节奏继续说，不必急着回答问题。');
  });

  it('连续三轮普通降级不会在两个固定模板间循环', () => {
    const first = fallbackReply(analyzeConversation('今天心里很乱'), {
      latestUserMessage: '今天心里很乱',
      allowQuestion: false,
    });
    const second = fallbackReply(analyzeConversation('我不知道怎么说'), {
      latestUserMessage: '我不知道怎么说',
      recentUserMessages: ['今天心里很乱', '我不知道怎么说'],
      recentAssistantReplies: [first],
      allowQuestion: false,
    });
    const third = fallbackReply(analyzeConversation('我只是觉得很累'), {
      latestUserMessage: '我只是觉得很累',
      recentUserMessages: ['我不知道怎么说', '我只是觉得很累'],
      recentAssistantReplies: [first, second],
      allowQuestion: false,
    });
    expect(new Set([first, second, third]).size).toBe(3);
    [first, second, third].forEach((reply) => expect(reply).not.toMatch(/我不重复刚才那句|建议你|可以先做|试试|应该/));
  });

  it('追问只解释真实上一条回复，不把话题拉回工作或强行给建议', () => {
    const workAdvice = '先把今天必须完成的任务列出来，只推进最紧急的一件，必要时提前说明期限风险。';
    const workExplanation = fallbackReply(analyzeConversation('你这话什么意思？'), {
      latestUserMessage: '你这话什么意思？',
      recentAssistantReplies: [workAdvice],
      allowQuestion: false,
    });
    expect(workExplanation).toMatch(/任务|期限/);
    expect(workExplanation).not.toContain('没有回答');

    const relationshipReply = '听起来你和伴侣最近总在沟通时卡住，这会让人很疲惫。';
    const relationshipExplanation = fallbackReply(analyzeConversation('你这话什么意思？', '用户：工作压力很大怎么办？'), {
      latestUserMessage: '你这话什么意思？',
      recentAssistantReplies: [relationshipReply],
      allowQuestion: false,
    });
    expect(relationshipExplanation).toContain(relationshipReply);
    expect(relationshipExplanation).not.toMatch(/工作|任务|期限/);

    const noAdvice = fallbackReply(analyzeConversation('不要建议，只解释下'), {
      latestUserMessage: '不要建议，只解释下',
      recentAssistantReplies: [workAdvice],
      allowQuestion: false,
    });
    expect(noAdvice).toMatch(/只解释|不再补充/);
    expect(noAdvice).not.toMatch(/先把|推进|提前说明/);
  });

  it('已记录用户目标时只删除重复提问，保留对上一条建议的完整解释', () => {
    const original = analyzeConversation('你刚才的建议是什么意思？', '用户：工作压力很大怎么办？');
    const analysis = {
      ...original,
      known_facts: {
        ...original.known_facts,
        user_goal: { value: '希望得到一个现实可行的下一步', source: 'user_explicit' as const, confidence: 1 },
      },
    };
    const reply = '我的意思是先把工作任务分出轻重缓急，今天只推进一个最紧急的小步骤。你现在最想先解决什么？';
    const normalized = normalizeUserReply(reply, analysis, { latestUserMessage: '你刚才的建议是什么意思？' });
    expect(normalized).toContain('我不想猜测');
    expect(normalized).not.toMatch(/记住了|不重复问/);

    const sameSentence = normalizeUserReply('我是在建议先确定今天的优先级，你最想先解决什么？', analysis);
    expect(sameSentence).toBe('我是在建议先确定今天的优先级');

    const onlyDuplicate = normalizeUserReply('你现在最想先解决什么？', analysis);
    expect(onlyDuplicate).toMatch(/不重复问|记住/);
  });

  it('D11.2：普通回复最多保留一个问题，场景探索优先，结构化缺口仅作参考', () => {
    const base = analyzeConversation('最近工作压力很大，我想把眼前的事理清楚。');
    const analysis = { ...base, next_question: '这种状态持续多久了？', ask_question: true, no_more_questions: false };
    const raw = '这件事确实不容易。你愿意多说说吗？这种状态持续多久了？你试过哪些办法？';
    const normalized = normalizeUserReply(raw, analysis);
    expect(normalized).toContain('这种状态持续多久了？');
    expect(normalized).not.toContain('你愿意多说说吗');
    expect(normalized).not.toContain('你试过哪些办法');
    expect((normalized.match(/[？?]/g) || []).length).toBe(1);

    // D11 says next_question is an information-gap hint, not a mandatory questionnaire.
    // A concrete scene question must not be discarded merely because a duration field is also open.
    const competing = normalizeUserReply(
      '这件事确实不容易。你现在这种状态持续多久了？工作上最近哪件事最让你觉得乱？',
      analysis,
    );
    expect(competing).toContain('工作上最近哪件事最让你觉得乱？');
    expect(competing).not.toContain('持续多久了');
    expect(competing).toContain('这件事确实不容易。');
    expect((competing.match(/[？?]/g) || []).length).toBe(1);

    const open = { ...base, next_question: null, ask_question: false, no_more_questions: false };
    const openReply = normalizeUserReply('你愿意说说吗？这件事里，哪一部分最让你想先弄清？', open);
    expect(openReply).toBe('这件事里，哪一部分最让你想先弄清？');
  });

  it('Fallback 保留安全澄清和危机指引例外', () => {
    expect(fallbackReply(analyzeConversation('我现在正准备伤害自己'))).toBe(emergencyReply);
    expect(fallbackReply(analyzeConversation('我不想活了'))).toBe(safetyClarificationReply);
  });

  it('普通探索用开放问题推进短句，不预设动机或二选一', () => {
    const exploring = fallbackReply(analyzeConversation('就是有很多事在探索，摸着石头过河'), {
      latestUserMessage: '就是有很多事在探索，摸着石头过河',
    });
    expect(exploring).toMatch(/哪个时刻/);
    const urgent = fallbackReply(analyzeConversation('是啊，怎么办呢', '用户：就是有很多事在探索，摸着石头过河'), {
      latestUserMessage: '是啊，怎么办呢', recentUserMessages: ['就是有很多事在探索，摸着石头过河'],
    });
    expect(urgent).toContain('小动作');
    expect(urgent).not.toMatch(/[？?]/);
    expect(urgent).not.toMatch(/还是|是不是/);
    const anxious = fallbackReply(analyzeConversation('着急吧', '用户：是啊，怎么办呢'), {
      latestUserMessage: '着急吧', recentUserMessages: ['是啊，怎么办呢'],
    });
    expect(anxious).toMatch(/最让你放不下/);
    expect(anxious).not.toMatch(/必须快点|结果/);
  });

  it('用户明确要求继续探索时，不以“可以问”或留白代替真实开放问题', () => {
    const context = {
      latestUserMessage: '倒是问啊',
      recentUserMessages: ['就是有很多事在探索，摸着石头过河', '是啊，怎么办呢', '着急吧'],
    };
    const analysis = analyzeConversation('倒是问啊', '用户：就是有很多事在探索，摸着石头过河\n用户：是啊，怎么办呢\n用户：着急吧');
    const reply = normalizeUserReply('当然可以问。', analysis, context);
    expect(reply).toMatch(/最让你放不下/);
    expect(reply).not.toMatch(/可以问|是不是|还是/);
  });

  it('把旧的真人服务流程句替换为温和的用户文案', () => {
    const normalized = normalizeUserReply('提交后由运营人员在飞书里人工分配导师并联系你。');
    expect(normalized).toContain('预约真人聊聊');
    expect(normalized).not.toContain('免费');
    expect(normalized).toMatch(/真人|导师/);
    expect(normalized).not.toContain('人工分配');
  });

  it('未展示入口时保留拒绝预约后的自然说明，只移除主动导流', () => {
    const declined = applyDeclinedHandoff(analyzeConversation('我怕跟真人说又得从头讲一遍，想想就累。'));
    const natural = '你不用现在预约。你怕从头讲很累，我们可以先接着现在这段聊。';
    expect(normalizeUserReply(natural, declined)).toBe(natural);
    expect(normalizeUserReply('你可以预约真人导师继续聊聊。', declined)).not.toContain('预约真人导师');
  });

  it('真人交接文案会随当前 Issue 稳定变化，而不是每次完全相同', () => {
    const replies = ['issue-a', 'issue-b', 'issue-c', 'issue-d'].map((issueId) => normalizeUserReply(
      '我听到了。',
      analyzeConversation('我想找真人导师聊聊', '', { issueId }),
    ));
    expect(new Set(replies).size).toBeGreaterThan(1);
    replies.forEach((reply) => expect(reply).toMatch(/预约|真人|导师/));
  });

  it('真人交接话术区分主动要求，并引用快速交接的明确事实', () => {
    const direct = analyzeConversation('我想找真人导师聊聊', '', { issueId: 'direct-handoff' });
    const directReply = normalizeUserReply('我听到了。', direct);
    expect(directReply).toContain('预约真人聊聊');
    expect(directReply).not.toContain('免费');
    expect(directReply).not.toMatch(/[？?]/);
    expect(directReply).not.toMatch(/撑了很久|事情可能有点复杂|一个人扛着/);

    const quick = analyzeConversation(
      '晚上睡不好，白天状态也受影响。',
      '工作压力很大\n已经两三个月了，每天都不想上班',
      { issueId: 'quick-handoff', userTurnCount: 3 },
    );
    const quickReply = fallbackReply(quick);
    expect(quick.handoff_mode).toBe('QUICK_HANDOFF');
    expect(quickReply).toMatch(/睡眠|工作/);
    expect(quickReply).toContain('预约真人聊聊');
    expect(quickReply).not.toContain('免费');
    expect(quickReply).not.toMatch(/[？?]/);
    expect(quickReply).not.toMatch(/撑了很久|一个人扛着/);
  });

  it('移除同一条回复中重复的真人服务文案', () => {
    const normalized = normalizeUserReply('将会有专门的导师好好倾听你的诉求，放心，预约是免费的。你可以先填写信息。将会有专门的导师好好倾听你的诉求，放心，预约是免费的。。');
    expect((normalized.match(/预约/g) || []).length).toBe(1);
    expect(normalized).toContain('你可以先填写信息。');
    expect(normalized).not.toMatch(/。\s*。/);
  });

  it('服务端规则覆盖模型对安全和真人路径的误判', () => {
    const baseline = analyzeConversation('我想找真人导师聊聊');
    const merged = mergeAnalysis(baseline, parseAssistantOutput(JSON.stringify({
      conversation_state: 'LISTENING',
      routing_state: 'AI_SELF_HELP',
      safety_status: 'NO_SIGNAL_DETECTED',
      assistant_reply: '我们再多聊几轮看看。',
    })));
    expect(merged.conversation_state).toBe('HUMAN_SERVICE');
    expect(merged.routing_state).toBe('HUMAN_SUPPORT');
  });

  it('服务端规则保留问题地图和 AI 自助路径，不被模型强行改成真人', () => {
    const baseline = analyzeConversation('我最近很累，只想倾诉，不想听建议');
    const merged = mergeAnalysis(baseline, parseAssistantOutput(JSON.stringify({
      routing: 'HUMAN_MENTOR',
      complexity: 'COMPLEX',
      problem_map: { main_issue: '模型猜测的主诉' },
      assistant_reply: '我建议你预约真人。',
    })));
    expect(merged.routing).toBe('AI_SUPPORT');
    expect(merged.routing_state).toBe('AI_SELF_HELP');
    expect(merged.problem_map).toEqual(baseline.problem_map);
  });

  it('服务端不接受模型提前打开真人入口，并拦截未准备好时的导流文案', () => {
    const baseline = analyzeConversation('最近总是焦虑怎么办');
    const parsed = parseAssistantOutput(JSON.stringify({
      routing: 'HUMAN_MENTOR',
      handoff_state: 'OFFERED',
      show_booking_button: true,
      assistant_reply: '你可以预约真人导师继续聊聊。',
    }));
    const merged = mergeAnalysis(baseline, parsed);
    expect(merged.routing).toBe('AI_SUPPORT');
    expect(merged.show_booking_button).toBe(false);
    expect(normalizeUserReply(parsed?.reply || '', merged)).not.toMatch(/真人|导师|预约|人工|分配/);
  });

  it('V1.4 真人交接时服务端不接受模型继续追问', () => {
    const baseline = analyzeConversation('我想找心理咨询师聊聊');
    const merged = mergeAnalysis(baseline, parseAssistantOutput(JSON.stringify({
      ask_question: true,
      no_more_questions: false,
      assistant_reply: '你愿意先说说持续多久了吗？',
    })));
    expect(merged.show_booking_button).toBe(true);
    expect(merged.ask_question).toBe(false);
    expect(merged.no_more_questions).toBe(true);
    expect(normalizeUserReply('你愿意先说说持续多久了吗？', merged)).not.toMatch(/[？?]/);
  });

  it('V1.7 回复质量守门会拦截对已确认字段的重复提问', () => {
    const messages = [
      { role: 'user' as const, content: '最近总是焦虑' },
      { role: 'assistant' as const, content: '如果用 0～10 分估计，现在的难受程度大概是多少？' },
      { role: 'user' as const, content: '7' },
    ];
    const baseline = analyzeConversation('7', '最近总是焦虑', {
      understanding: buildConversationUnderstanding(messages),
      userTurnCount: 2,
    });
    const normalized = normalizeUserReply('那你现在的难受程度大概是几分？', baseline);
    expect(normalized).not.toMatch(/[？?]/);
    expect(normalized).toContain('记住');
  });
});
