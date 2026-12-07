import { describe, expect, it } from 'vitest';
import { analyzeConversation } from './rules.js';
import { currentJobShadowFromAnalysis } from './current-job.js';
import { selectMethodHintShadow } from './method-hint-shadow.js';
import type { ConversationAnalysis, DialogueStrategy } from '../src/shared.js';

function analysis(strategy: DialogueStrategy, overrides: Partial<Pick<ConversationAnalysis, 'routing' | 'safety_status' | 'no_more_questions'>> = {}) {
  const latest = '我想把最近这件事理清楚。';
  const base = analyzeConversation(latest);
  const currentJob = currentJobShadowFromAnalysis(base, latest);
  return selectMethodHintShadow({
    primary_response_strategy: strategy,
    routing: 'AI_SUPPORT',
    safety_status: 'NO_SIGNAL_DETECTED',
    no_more_questions: false,
    currentJob,
    ...overrides,
  });
}

describe('D9 / D8-S1：主策略到镜像方法的无副作用影子映射', () => {
  it('LISTEN 与 MIRROR 保守映射到抱持聆听 MM-06', () => {
    expect(analysis('LISTEN')).toMatchObject({ method_hint: 'MM-06', reason: 'STRATEGY_LISTEN' });
    expect(analysis('MIRROR')).toMatchObject({ method_hint: 'MM-06', reason: 'STRATEGY_MIRROR' });
  });

  it('EMPATHIZE 映射到共情 MM-08，不把同理和共情混为同一方法', () => {
    expect(analysis('EMPATHIZE')).toMatchObject({ method_hint: 'MM-08', reason: 'STRATEGY_EMPATHIZE' });
  });

  it('CLARIFY_FACT 映射到厘清 MM-04', () => {
    expect(analysis('CLARIFY_FACT')).toMatchObject({ method_hint: 'MM-04', reason: 'STRATEGY_CLARIFY_FACT' });
  });

  it('CLARIFY_GOAL 映射到聚焦 MM-02', () => {
    expect(analysis('CLARIFY_GOAL')).toMatchObject({ method_hint: 'MM-02', reason: 'STRATEGY_CLARIFY_GOAL' });
  });

  it('REFRAME 映射到 Q06 换视角，朋友/未来的具体问法仍留给后续证据判断', () => {
    expect(analysis('REFRAME')).toMatchObject({ method_hint: 'MM-05-Q06', reason: 'STRATEGY_REFRAME' });
  });

  it('安全、专业与真人路由绝不附加普通镜像方法', () => {
    expect(analysis('EMPATHIZE', { routing: 'SAFETY_SUPPORT', safety_status: 'URGENT' }))
      .toMatchObject({ method_hint: 'NONE', reason: 'SAFETY_BOUNDARY' });
    expect(analysis('CLARIFY_FACT', { routing: 'PROFESSIONAL_REFERRAL' }))
      .toMatchObject({ method_hint: 'NONE', reason: 'PROFESSIONAL_BOUNDARY' });
    expect(analysis('MIRROR', { routing: 'HUMAN_MENTOR' }))
      .toMatchObject({ method_hint: 'NONE', reason: 'HUMAN_HANDOFF' });
    expect(analysis('HANDOFF')).toMatchObject({ method_hint: 'NONE', reason: 'HUMAN_HANDOFF' });
  });

  it('禁止追问时不选择需要提问的方法', () => {
    for (const strategy of ['CLARIFY_FACT', 'CLARIFY_GOAL', 'REFRAME'] as const) {
      expect(analysis(strategy, { no_more_questions: true }))
        .toMatchObject({ method_hint: 'NONE', reason: 'QUESTION_NOT_ALLOWED' });
    }
    expect(analysis('LISTEN', { no_more_questions: true }).method_hint).toBe('MM-06');
  });

  it('对 QUANTIFY、ASSESSMENT、PROVIDE_HELP、NORMALIZE、CONTINUE 等歧义策略不猜方法', () => {
    for (const strategy of ['QUANTIFY', 'ASSESSMENT', 'PROVIDE_HELP', 'NORMALIZE', 'SUMMARIZE', 'CONTINUE'] as const) {
      expect(analysis(strategy)).toMatchObject({ method_hint: 'NONE', reason: 'NO_UNAMBIGUOUS_METHOD' });
    }
  });

  it('输出包含 current_job 影子证据摘要，但不改变原分析对象', () => {
    const latest = '我只想先说说，不用给建议。';
    const base = analyzeConversation(latest);
    const before = structuredClone(base);
    const currentJob = currentJobShadowFromAnalysis(base, latest);
    const result = selectMethodHintShadow({
      primary_response_strategy: base.primary_response_strategy,
      routing: base.routing,
      safety_status: base.safety_status,
      no_more_questions: base.no_more_questions,
      currentJob,
    });
    expect(result.current_job).toBe('EXPRESS');
    expect(base).toEqual(before);
    expect(result).not.toHaveProperty('assistant_reply');
    expect(result).not.toHaveProperty('method_hint', 'MM-09');
  });

  it('纯函数：相同输入返回相同结果', () => {
    const base = analyzeConversation('我最近工作压力很大。');
    const currentJob = currentJobShadowFromAnalysis(base, '我最近工作压力很大。');
    const input = {
      primary_response_strategy: base.primary_response_strategy,
      routing: base.routing,
      safety_status: base.safety_status,
      no_more_questions: base.no_more_questions,
      currentJob,
    };
    expect(selectMethodHintShadow(input)).toEqual(selectMethodHintShadow(input));
  });
});
