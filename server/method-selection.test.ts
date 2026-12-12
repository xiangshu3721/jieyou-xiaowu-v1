import { describe, expect, it } from 'vitest';
import { selectMethodHint } from './method-selection.js';
type Input = Parameters<typeof selectMethodHint>[0];

const base: Input = {
  routing: 'AI_SUPPORT',
  safety_status: 'NO_SIGNAL_DETECTED',
  issue_status: 'ACTIVE',
  handoff_mode: 'NONE',
  show_booking_button: false,
  primary_response_strategy: 'LISTEN',
  user_intent: 'WANTS_COMFORT',
  problem_map: {
    main_issue: '工作压力',
    issue_types: ['CAREER'],
    scene_summary: '最近工作任务过多',
    onset_duration: null,
    frequency: null,
    severity_score: null,
    functional_impacts: [],
    known_triggers: [],
    attempts: [],
    user_goal: null,
  },
  next_question: null,
  confirmed_facts: ['最近工作任务过多'],
};

type InputOverrides = Omit<Partial<Input>, 'problem_map'> & {
  problem_map?: Partial<Input['problem_map']>;
};

function input(overrides: InputOverrides = {}): Input {
  return {
    ...base,
    ...overrides,
    problem_map: { ...base.problem_map, ...(overrides.problem_map || {}) },
  };
}

describe('D9-S4：D8 镜像方法选择（仅 Q06 双视角进入 Prompt，其余保持影子）', () => {
  it('安全、专业、真人和预约边界优先，统一返回 NONE', () => {
    expect(selectMethodHint(input({ safety_status: 'URGENT' }), '我现在有危险').method_id).toBe('NONE');
    expect(selectMethodHint(input({ safety_status: 'NEEDS_CLARIFICATION' }), '我不确定是否安全').method_id).toBe('NONE');
    expect(selectMethodHint(input({ routing: 'PROFESSIONAL_REFERRAL' }), '我需要专业帮助').method_id).toBe('NONE');
    expect(selectMethodHint(input({ routing: 'HUMAN_MENTOR' }), '我想找真人').method_id).toBe('NONE');
    expect(selectMethodHint(input({ handoff_mode: 'DIRECT_HANDOFF' }), '预约真人').method_id).toBe('NONE');
    expect(selectMethodHint(input({ show_booking_button: true }), '我想聊聊').method_id).toBe('NONE');
  });

  it('非活动 Issue 或切换/暂停/结束控制不选普通镜像方法', () => {
    expect(selectMethodHint(input({ issue_status: 'BOOKING_SUBMITTED' }), '继续聊').method_id).toBe('NONE');
    expect(selectMethodHint(input({ issue_status: 'PAUSED' }), '继续聊').method_id).toBe('NONE');
    expect(selectMethodHint(input({ control_intent: 'SWITCH_TOPIC' }), '换个话题').method_id).toBe('NONE');
    expect(selectMethodHint(input({ control_intent: 'PAUSE_TOPIC' }), '先暂停一下').method_id).toBe('NONE');
    expect(selectMethodHint(input({ control_intent: 'RESOLVE_TOPIC' }), '问题解决了').method_id).toBe('NONE');
  });

  it('LISTEN 选择抱持聆听，不追加问题', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'LISTEN' }), '我只想说说').method_id)
      .toBe('MM_06_HOLDING_LISTENING');
  });

  it('EMPATHIZE 有明确情绪证据时选择共情；没有时退回抱持聆听', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'EMPATHIZE' }), '我真的很委屈，也很难过').method_id)
      .toBe('MM_08_EMPATHIC_RESPONDING');
    expect(selectMethodHint(input({ primary_response_strategy: 'EMPATHIZE' }), '我想把事情说出来').method_id)
      .toBe('MM_06_HOLDING_LISTENING');
  });

  it('MIRROR 只描述已有事实；明确邀请换位理解时可选同理', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'MIRROR' }), '最近任务很多').method_id)
      .toBe('MM_05_Q07_OBSERVATION');
    expect(selectMethodHint(input({
      primary_response_strategy: 'MIRROR',
      problem_map: { scene_summary: null },
      confirmed_facts: [],
    }), '我想说说最近的状态').method_id).toBe('MM_06_HOLDING_LISTENING');
    expect(selectMethodHint(input({ primary_response_strategy: 'MIRROR' }), '帮我站在对方的角度理解这件事').method_id)
      .toBe('MM_07_PERSPECTIVE_UNDERSTANDING');
  });

  it('用户纠正时优先提示厘清，不沿用旧事实或假设', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'MIRROR' }), '你理解错了，我不是能力不够，是任务太多').method_id)
      .toBe('MM_04_CLARIFY');
  });

  it('CLARIFY_FACT 区分关键歧义澄清与了解事实', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'CLARIFY_FACT' }), '这里说的主管具体指谁？').method_id)
      .toBe('MM_04_CLARIFY');
    expect(selectMethodHint(input({ primary_response_strategy: 'CLARIFY_FACT' }), '那次具体发生了什么？').method_id)
      .toBe('MM_05_Q01_FACT');
  });

  it('QUANTIFY 区分单一刻度与多个真实因素', () => {
    expect(selectMethodHint(input({
      primary_response_strategy: 'QUANTIFY',
      next_question: '如果用 0-10 分表示，现在大概几分？',
    }), '我愿意试着打分').method_id).toBe('MM_05_Q05_SCALE');
    expect(selectMethodHint(input({
      primary_response_strategy: 'QUANTIFY',
      problem_map: { issue_types: ['CAREER', 'MONEY'] },
    }), '我想比较工作和收入两方面').method_id).toBe('MM_03_QUANTIFY');
    expect(selectMethodHint(input({
      primary_response_strategy: 'QUANTIFY',
      problem_map: { issue_types: ['CAREER'] },
    }), '我不想打分').method_id).toBe('NONE');
  });

  it('CLARIFY_GOAL 选择聚焦，而不是替用户决定目标', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'CLARIFY_GOAL' }), '我有好几个问题').method_id)
      .toBe('MM_02_FOCUS');
  });

  it('REFRAME 只在用户明确邀请时选择朋友视角或未来视角', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'REFRAME' }), '如果一位朋友也遇到同样的事').method_id)
      .toBe('MM_05_Q06_FRIEND_VIEW');
    expect(selectMethodHint(input({ primary_response_strategy: 'REFRAME' }), '如果三年后的我回头看今天').method_id)
      .toBe('MM_05_Q06_FUTURE_VIEW');
    expect(selectMethodHint(input({ primary_response_strategy: 'REFRAME' }), '我现在很难受').method_id).toBe('NONE');
  });

  it('CONTINUE 仅在用户愿意补充时选择低压力邀请，不机械追问', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'CONTINUE' }), '这部分我还有什么想补充的？').method_id)
      .toBe('MM_05_Q08_GENTLE_PROBE');
    expect(selectMethodHint(input({ primary_response_strategy: 'CONTINUE' }), '嗯，谢谢').method_id).toBe('NONE');
  });

  it('NORMALIZE 不把痛苦轻描淡写；只有明确情绪线索才候选共情', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'NORMALIZE' }), '我很担心，也觉得委屈').method_id)
      .toBe('MM_08_EMPATHIC_RESPONDING');
    expect(selectMethodHint(input({ primary_response_strategy: 'NORMALIZE' }), '我不太确定').method_id).toBe('NONE');
  });

  it('赞美仅在用户主动邀请且已有事实证据时选择', () => {
    expect(selectMethodHint(input({ primary_response_strategy: 'MIRROR' }), '夸夸我，我完成了这件很难的事').method_id)
      .toBe('MM_09_EVIDENCE_BASED_PRAISE');
    expect(selectMethodHint(input({
      primary_response_strategy: 'MIRROR',
      confirmed_facts: [],
    }), '夸夸我').method_id).toBe('NONE');
  });

  it('D8-T29：用户明确拒绝赞美时绝不选择 MM-09', () => {
    const result = selectMethodHint(input({ primary_response_strategy: 'MIRROR' }), '别夸我，我现在很难受');
    expect(result.method_id).not.toBe('MM_09_EVIDENCE_BASED_PRAISE');
  });

  it('测评、直接帮助、总结和交接策略不自动套镜像方法', () => {
    for (const strategy of ['ASSESSMENT', 'PROVIDE_HELP', 'SUMMARIZE', 'HANDOFF'] as const) {
      expect(selectMethodHint(input({ primary_response_strategy: strategy }), '继续').method_id).toBe('NONE');
    }
  });

  it('空输入保守返回 NONE，且不修改原分析对象', () => {
    const original = input();
    const before = JSON.stringify(original);
    expect(selectMethodHint(original, '   ').method_id).toBe('NONE');
    expect(JSON.stringify(original)).toBe(before);
  });
});
