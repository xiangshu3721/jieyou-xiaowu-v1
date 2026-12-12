import { describe, expect, it } from 'vitest';
import { selectDialogueStrategy } from './rules.js';
import type { AssessmentRecommendation, ProblemMap } from '../src/shared.js';

const relationshipMap: ProblemMap = {
  main_issue: '关系中没有被理解',
  issue_types: ['INTIMACY'],
  scene_summary: '伴侣沟通有分歧',
  onset_duration: null,
  frequency: null,
  severity_score: null,
  functional_impacts: [],
  known_triggers: [],
  attempts: [],
  user_goal: null,
};

const automaticAssessment: AssessmentRecommendation = {
  needed: true,
  recommended_tool: '成人依恋关系测评',
  reason: '关系反复模式可用于自我理解',
};

type StrategyInput = Parameters<typeof selectDialogueStrategy>[0];

function choose(overrides: Partial<StrategyInput> = {}) {
  return selectDialogueStrategy({
    routing: 'AI_SUPPORT',
    intent: 'VENTING',
    assessment: automaticAssessment,
    supportFeedback: null,
    nextQuestion: '最近最让你难受的是哪次沟通？',
    questionValue: 0.85,
    problemMap: relationshipMap,
    openQuestionRequested: true,
    latestText: '最近在关系里总是很不安',
    responseGoal: 'CLARIFY',
    ...overrides,
  });
}

describe('D9-P0：本轮用户纠正与谨慎专业问询优先于自动测评', () => {
  it('用户纠正已被误解的事实时先 MIRROR，不因已有测评候选转为 ASSESSMENT', () => {
    expect(choose({ latestText: '你理解错了，不是我总担心被抛弃，而是我们沟通没有被认真听见' }))
      .toBe('MIRROR');
  });

  it('存在进度不足反馈时，也先修正用户明确否定的旧理解', () => {
    expect(choose({
      latestText: '你理解错了，我不是不想改变，是目前没有合适的沟通时间',
      supportFeedback: '用户反馈当前帮助效果不足',
    })).toBe('MIRROR');
  });

  it('用户纠正并提出新行动问题时不回到旧测评路径，切换为适度实际帮助', () => {
    expect(choose({
      intent: 'WANTS_ACTION',
      latestText: '你别往自信上分析，我现在该怎么和伴侣沟通？',
    })).toBe('PROVIDE_HELP');
  });

  it('仅询问是否需要专业帮助，不能据自动测评候选把试探问询转成测评', () => {
    expect(choose({ latestText: '我这种情况是不是需要心理咨询' })).toBe('MIRROR');
  });

  it('没有纠正或专业问询时，原有自动测评判断仍可生效', () => {
    expect(choose()).toBe('ASSESSMENT');
    expect(choose({ latestText: '我想做测评，看看自己的关系模式' })).toBe('ASSESSMENT');
  });

  it('明确只想倾诉时，维持既有 EMPATHIZE 策略优先于自动测评', () => {
    expect(choose({
      intent: 'WANTS_COMFORT',
      latestText: '我只想倾诉，先别问我问题',
    })).toBe('EMPATHIZE');
  });

  it('安全、真人交接和明确结束状态依然高于测评与纠正', () => {
    expect(choose({
      routing: 'SAFETY_SUPPORT',
      latestText: '你理解错了，现在我可能伤害自己',
    })).toBe('EMPATHIZE');
    expect(choose({
      routing: 'HUMAN_MENTOR',
      latestText: '你理解错了，我想直接找真人',
    })).toBe('HANDOFF');
    expect(choose({
      intent: 'WANTS_END',
      latestText: '先这样吧，我先不聊了',
    })).toBe('MIRROR');
  });

  it('普通事实澄清路径与问题价值门槛不发生额外改变', () => {
    expect(choose({
      assessment: { needed: false, recommended_tool: null, reason: null },
      intent: 'WANTS_CLARITY',
      latestText: '我想理清最近的沟通困扰',
    })).toBe('CLARIFY_FACT');
  });
});
