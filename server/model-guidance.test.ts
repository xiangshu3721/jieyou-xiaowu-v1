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

  it('D11.4：用户明确问怎么办时先给帮助，本轮不再用追问替代回答', () => {
    const context = '用户：最近任务量很大很重，想到全部做完就觉得压得慌。';
    const latest = '那怎么办呢？';
    const analysis = analyzeConversation(latest, context, { userTurnCount: 5 });
    const guidance = modelGuidanceFor(analysis, latest);

    expect(analysis).toMatchObject({
      user_intent: 'WANTS_ACTION',
      response_goal: 'HELP',
      primary_response_strategy: 'PROVIDE_HELP',
      ask_question: false,
    });
    expect(guidance.open_question_allowed).toBe(false);
    expect(guidance.question_anchor).toBeNull();
    expect(guidance.autonomy_boundary).toContain('先基于已知事实给一个具体');
  });

  it('D11.6：用户说“然后呢/接下来呢”时明确要求模型推进而不是提问', () => {
    const context = '用户：最近任务量很大很重，想到全部做完就觉得压得慌。\nAI：任务量压在那里，还没开始就先觉得重，这种卡确实很消耗人。';
    for (const latest of ['然后呢', '那然后呢？', '所以然后呢？', '接下来呢？']) {
      const analysis = analyzeConversation(latest, context, { userTurnCount: 5 });
      const guidance = modelGuidanceFor(analysis, latest);
      expect(guidance).toMatchObject({
        continue_without_question: true,
        open_question_allowed: false,
        response_strategy: 'CONTINUE',
        next_question: null,
      });
      expect(guidance.autonomy_boundary).toContain('不是继续盘问');
      expect(guidance.autonomy_boundary).toContain('新的观察、判断或轻量支持');
    }
  });

  it('D11.4：用户反馈重复、问诊或缺少启发时，模型本轮停止追问', () => {
    for (const latest of ['我又聊不动了', '就是感觉重复了我的话', '没有启发', '像在问诊']) {
      const analysis = analyzeConversation(latest, '用户：我最近工作压力很大。', { userTurnCount: 4 });
      const guidance = modelGuidanceFor(analysis, latest);
      expect(analysis.help_progress).toBe('NO_HELP');
      expect(guidance.open_question_allowed).toBe(false);
      expect(guidance.question_anchor).toBeNull();
      expect(guidance.autonomy_boundary).toContain('不辩解、不重复用户原话');
    }
  });

  it('V2：Chat Prompt 不把人生多次经历默认缩窄成恋爱经历', () => {
    expect(prompts.chat).toContain('尊重用户表述的范围');
    expect(prompts.chat).toContain('不能因为对话里曾提到恋爱');
    expect(prompts.chat).toContain('以纠正后的事实继续接住当下感受');
  });

  it('聊天 Prompt 实际装载开放式问题质量规则', () => {
    expect(prompts.chat).toContain('开放式问题的质量，而不只是问句数量');
    expect(prompts.chat).toContain('用户明确问“怎么办/怎么做/下一步”时');
    expect(prompts.chat).toContain('对话必须产生有效推进');
    expect(prompts.chat).toContain('question_anchor');
    expect(prompts.chat).toContain('避免默认用二选一、是非题、0–10 分或“睡眠/工作/关系”等并列类别');
    expect(prompts.chat).toContain('AI 上一轮已给出陈述性承接');
    expect(prompts.chat).toContain('如果上一轮仍在提问');
    expect(prompts.chat).toContain('用户明确求助时可给低风险、可选择的一步支持');
    expect(prompts.chat).not.toContain('即使用户要求方法，也先具体镜像和澄清');
    expect(prompts.chat).not.toContain('不把“怎么办”当成 AI 可以给方案的授权');
  });
});
