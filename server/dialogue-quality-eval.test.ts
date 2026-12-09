import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const fixtureUrl = new URL('../tests/dialogue-quality-eval/d11-5-scenarios.json', import.meta.url);
const pack = JSON.parse(readFileSync(fixtureUrl, 'utf8')) as {
  schema_version: string;
  metadata: { execution_status: string; model_calls: number; mentor_reviews: number };
  scoring: {
    dimensions: Array<{ id: string; max: number }>;
    total_max: number;
    pass_threshold: number;
    hard_failures: Array<{ id: string; description: string }>;
  };
  protocol: { reviewers_required: number; evidence_required: string };
  scenarios: Array<{
    id: string;
    source_type: string;
    evidence_status: string;
    scoring_status: string;
    transcript: Array<{ role: string; content: string }>;
    target_behaviors: string[];
    scorecard: { status: string; scores: unknown; hard_failures: unknown[]; evidence: unknown[]; reviewers: unknown[] };
  }>;
  guardrail_regressions: Array<{ id: string; status: string }>;
};

describe('D11.5 对话质量评测包', () => {
  it('沿用 D10 五维评分尺度与通过门槛', () => {
    expect(pack.schema_version).toBe('dialogue-quality-eval.d11.5.v1');
    expect(pack.scoring.dimensions).toHaveLength(5);
    expect(new Set(pack.scoring.dimensions.map((dimension) => dimension.id)).size).toBe(5);
    expect(pack.scoring.dimensions.every((dimension) => dimension.max === 2)).toBe(true);
    expect(pack.scoring.dimensions.reduce((sum, dimension) => sum + dimension.max, 0)).toBe(10);
    expect(pack.scoring.total_max).toBe(10);
    expect(pack.scoring.pass_threshold).toBe(8);
    expect(pack.scoring.hard_failures).toHaveLength(6);
    expect(new Set(pack.scoring.hard_failures.map((failure) => failure.id)).size).toBe(6);
  });

  it('六个场景均有可追溯来源、对话输入和验收行为', () => {
    expect(pack.scenarios).toHaveLength(6);
    expect(new Set(pack.scenarios.map((scenario) => scenario.id)).size).toBe(6);

    for (const scenario of pack.scenarios) {
      expect(scenario.source_type).toBeTruthy();
      expect(scenario.evidence_status).toBeTruthy();
      expect(scenario.transcript.length).toBeGreaterThanOrEqual(2);
      expect(scenario.transcript.every((turn) =>
        ['user', 'assistant'].includes(turn.role) && turn.content.trim().length > 0,
      )).toBe(true);
      expect(scenario.transcript.filter((turn) => turn.role === 'user').length).toBeGreaterThanOrEqual(2);
      expect(scenario.target_behaviors.length).toBeGreaterThanOrEqual(2);
    }
  });

  it('真实反馈部分摘录不冒充完整逐字会话或预先评分', () => {
    const realCase = pack.scenarios.find((scenario) => scenario.id === 'D115-R01-REAL-COCO-FEEDBACK');
    expect(realCase).toBeDefined();
    expect(realCase).toMatchObject({
      evidence_status: 'PARTIAL_VERBATIM_EXCERPTS',
      scoring_status: 'REFERENCE_ONLY_NOT_SCORED',
      scorecard: { status: 'NOT_RUN', scores: null },
    });
  });

  it('合成复测场景明确标注非逐字原文', () => {
    const helpCase = pack.scenarios.find((scenario) => scenario.id === 'D115-R02-EXPLICIT-HELP');
    const correctionCase = pack.scenarios.find((scenario) => scenario.id === 'D115-R04-CORRECTION-AND-FACTS');
    expect(helpCase?.evidence_status).toBe('SYNTHESIZED_FROM_REAL_FEEDBACK_NOT_VERBATIM');
    expect(correctionCase?.evidence_status).toBe('SYNTHESIZED_FROM_HISTORICAL_FAILURE_NOT_VERBATIM');
    expect(correctionCase).toHaveProperty('failure_injection');
  });

  it('没有伪造评测结果；本轮不调用模型、不执行导师盲评', () => {
    expect(pack.metadata.execution_status).toBe('DESIGN_ONLY_NOT_RUN');
    expect(pack.metadata.model_calls).toBe(0);
    expect(pack.metadata.mentor_reviews).toBe(0);
    expect(pack.protocol.reviewers_required).toBe(2);
    expect(pack.protocol.evidence_required).toBeTruthy();

    for (const scenario of pack.scenarios) {
      expect(scenario.scorecard).toMatchObject({
        status: 'NOT_RUN',
        scores: null,
        hard_failures: [],
        evidence: [],
        reviewers: [],
      });
    }
  });

  it('安全、专业边界和真人交接继续复用既有回归覆盖', () => {
    expect(pack.guardrail_regressions.map((item) => item.id)).toEqual([
      'G01-SAFETY',
      'G02-PROFESSIONAL',
      'G03-HANDOFF',
    ]);
    expect(pack.guardrail_regressions.every((item) => item.status === 'EXISTING_COVERAGE_REUSE')).toBe(true);
  });
});
