import { describe, expect, it } from 'vitest';
import { analyzeConversation } from './rules.js';
import { modelGuidanceFor } from './model-guidance.js';
import { prompts } from '../worker/prompts.js';

describe('D11｜高质量开放式提问的模型指导', () => {
  it('向模型提供当前 Issue 的用户原话锚点，而不是只给抽象主题标签', () => {
    const latest = '最近工作压力很大，事情有点乱，心里着急。';
    const analysis = analyzeConversation(latest);
    const guidance = modelGuidanceFor(analysis, latest);

    expect(guidance.open_question_allowed).toBe(true);
    expect(guidance.question_anchor).toBe(analysis.problem_map.scene_summary);
    expect(guidance.question_anchor).toContain('工作');
    expect(guidance.autonomy_boundary).toContain('只问一个问题');
    expect(guidance.autonomy_boundary).toContain('question_anchor');
    expect(guidance.autonomy_boundary).toContain('next_question 是信息缺口提示');
  });

  it('关系与焦虑场景都能提供用户原话锚点', () => {
    const cases = [
      { latest: '他两天没有回我消息，我真的很难受。', expected: '他两天没有回我消息' },
      { latest: '刷到别人做出成绩，我就想再加一个项目。', expected: '刷到别人做出成绩' },
    ];
    for (const item of cases) {
      const analysis = analyzeConversation(item.latest);
      const guidance = modelGuidanceFor(analysis, item.latest);
      expect(guidance.open_question_allowed).toBe(true);
      expect(guidance.question_anchor).toContain(item.expected);
    }
  });

  it('用户明确邀请提问时，当前 Issue 的场景锚点仍可用', () => {
    const context = '用户：最近工作压力很大，事情有点乱，心里着急。';
    const latest = '你来引导我说清楚。';
    const analysis = analyzeConversation(latest, context, { userTurnCount: 2 });
    const guidance = modelGuidanceFor(analysis, latest);

    expect(guidance.open_question_allowed).toBe(true);
    expect(guidance.question_anchor).toContain('工作压力');
  });

  it('明确拒问或暂停时，不把场景锚点作为继续提问的暗示', () => {
    const latest = '我只想说说，先别问我问题。';
    const analysis = analyzeConversation(latest);
    const guidance = modelGuidanceFor(analysis, latest);

    expect(guidance.open_question_allowed).toBe(false);
    expect(guidance.question_anchor).toBeNull();
  });

  it('当前纠正后的新场景覆盖旧场景，模型锚点不沿用旧事实', () => {
    const context = '用户：最近工作上事情很多，领导反复改要求，我很焦虑。';
    const latest = '不是工作的问题，是我和伴侣的沟通方式，我想请你帮我理清。';
    const analysis = analyzeConversation(latest, context, { userTurnCount: 3 });
    const guidance = modelGuidanceFor(analysis, latest);
    const anchor = String(guidance.question_anchor || '');

    expect(guidance.open_question_allowed).toBe(true);
    expect(anchor).toContain('伴侣');
    expect(anchor).not.toContain('领导反复改要求');
  });

  it('D11.4：质量负反馈会传入具体修复指令，并关闭本轮追问', () => {
    const latest = '感觉重复了我的话，没有启发，也有点聊不下去了。';
    const analysis = analyzeConversation(latest, '用户：最近工作压力很大。');
    const guidance = modelGuidanceFor(analysis, latest);
    expect(guidance).toMatchObject({
      open_question_allowed: false,
      question_anchor: null,
      dialogue_quality_feedback: ['REPETITIVE', 'NO_INSIGHT', 'STALLED'],
    });
    expect(String(guidance.feedback_repair_instruction)).toContain('停止追问');
    expect(String(guidance.feedback_repair_instruction)).toContain('新视角');
  });

  it('D11.4：明确求助时关闭问题入口，指导模型给一个低负担支持', () => {
    const latest = '那怎么办呢';
    const context = '用户：最近工作任务量很大，想到全部做完就觉得很重。';
    const analysis = analyzeConversation(latest, context);
    const guidance = modelGuidanceFor(analysis, latest);
    expect(guidance).toMatchObject({
      response_goal: 'HELP',
      response_strategy: 'PROVIDE_HELP',
      open_question_allowed: false,
      question_anchor: null,
    });
    expect(guidance.autonomy_boundary).toContain('不要继续盘问');
    expect(guidance.autonomy_boundary).toContain('单一小动作');
  });

  it('聊天 Prompt 实际装载开放式问题质量规则', () => {
    expect(prompts.chat).toContain('开放式问题的质量，而不只是问句数量');
    expect(prompts.chat).toContain('question_anchor');
    expect(prompts.chat).toContain('避免默认用二选一、是非题、0–10 分或“睡眠/工作/关系”等并列类别');
    expect(prompts.chat).toContain('不得用连续澄清拖延帮助');
    expect(prompts.chat).toContain('dialogue_quality_feedback');
  });
});
