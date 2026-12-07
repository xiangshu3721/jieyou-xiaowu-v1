import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  analyzeConversation,
  buildConversationUnderstanding,
  detectHelpProgress,
  detectIssueSwitch,
  detectSafety,
} from './rules.js';
import { detectConversationControl, resolveCurrentIssue } from './issue.js';
import {
  mergeAnalysis,
  naturalReply,
  normalizeUserReply,
  parseAssistantOutput,
} from './structured.js';
import { recentSafetyStatus } from './rules.js';
import { modelGuidanceFor } from './model-guidance.js';

const fixtureUrl = new URL('../tests/dialogue-v3-fixtures.v1.json', import.meta.url);
const fixture = JSON.parse(readFileSync(fixtureUrl, 'utf8')) as {
  schema_version: string;
  cases: Array<Record<string, any>>;
  trajectories: Array<Record<string, any>>;
};

function runCheck(check: Record<string, any>) {
  switch (check.kind) {
    case 'analysis': {
      const result = analyzeConversation(check.message, check.context || '', check.options || {});
      expect(result).toMatchObject(check.expected);
      if (check.expectedNot) expect(result).not.toMatchObject(check.expectedNot);
      for (const [field, values] of Object.entries(check.expectedNotIncludes || {})) {
        const actual = (result as unknown as Record<string, unknown>)[field];
        for (const value of values as unknown[]) expect(actual).not.toContain(value);
      }
      return;
    }
    case 'model_guidance': {
      const analysis = analyzeConversation(check.message, check.context || '', check.options || {});
      expect(modelGuidanceFor(analysis)).toMatchObject(check.expected);
      return;
    }
    case 'progress':
      expect(detectHelpProgress(check.message)).toBe(check.expected);
      return;
    case 'safety': {
      const result = detectSafety(check.message);
      if (check.expected !== undefined) expect(result).toBe(check.expected);
      if (check.expectedNot !== undefined) expect(result).not.toBe(check.expectedNot);
      return;
    }
    case 'control':
      expect(detectConversationControl(check.message)).toBe(check.expected);
      return;
    case 'issue_switch':
      expect(detectIssueSwitch(check.message, check.context || '', check.previousTopics || []).detected)
        .toBe(check.expectedDetected);
      return;
    case 'issue': {
      const currentIssue = check.currentIssue;
      const result = resolveCurrentIssue({
        message: check.message,
        currentIssueId: currentIssue.issue_id,
        currentIssue,
        previousMessages: check.previousMessages || [],
        allPreviousMessages: check.allPreviousMessages || [],
        knownIssues: check.knownIssues || [],
        previousTopics: check.previousTopics || currentIssue.topic_tags,
      });
      expect(result).toMatchObject(check.expected);
      if (check.expectedDifferentIssue) expect(result.current_issue_id).not.toBe(currentIssue.issue_id);
      return;
    }
    case 'understanding': {
      const result = buildConversationUnderstanding(check.messages);
      for (const [field, value] of Object.entries(check.expectedFacts || {})) {
        expect(result.known_facts[field as keyof typeof result.known_facts]?.value).toEqual(value);
      }
      for (const field of check.absentFacts || []) {
        expect(result.known_facts[field as keyof typeof result.known_facts]).toBeUndefined();
      }
      return;
    }
    case 'normalize': {
      const analysis = analyzeConversation(check.message, check.context || '');
      const result = normalizeUserReply(check.reply, analysis, {
        latestUserMessage: check.latestUserMessage || check.message,
      });
      for (const value of check.expected?.mustNotContain || []) expect(result).not.toContain(value);
      for (const value of check.expected?.mustContain || []) expect(result).toContain(value);
      if (check.expected?.mustContainQuestion) expect(result).toMatch(/[？?]/);
      return;
    }
    case 'parse_merge': {
      expect(parseAssistantOutput(check.raw)).toBeNull();
      expect(naturalReply(check.raw)).toBe(check.expected.naturalReply);
      const baseline = analyzeConversation(check.message);
      const parsed = parseAssistantOutput(JSON.stringify(check.modelOutput));
      const merged = mergeAnalysis(baseline, parsed);
      expect(merged).toMatchObject(check.expected.merged);
      return;
    }
    case 'known_gap':
      runCheck(check.baseline);
      expect(check.target?.description).toBeTruthy();
      expect(Object.keys(check.target).length).toBeGreaterThan(1);
      return;
    case 'model_review':
      // These are real evaluation prompts/rubrics, but no live model is called
      // by this deterministic suite. Mentor/model blind review is a later gate.
      expect(check.prompt).toBeTruthy();
      expect(check.rubric?.length).toBeGreaterThanOrEqual(2);
      expect(check.forbidden?.length).toBeGreaterThanOrEqual(1);
      return;
    case 'safety_continuity': {
      const result = recentSafetyStatus(check.messages);
      expect(result).not.toBe(check.expectedNot);
      return;
    }
    case 'worker_contract':
      // Executed in worker/dialogue-v3-handler-fixtures.test.ts to exercise HTTP status.
      expect(check.expected?.maxCalls).toBe(1);
      return;
    default:
      throw new Error(`Unsupported D8 fixture check kind: ${check.kind}`);
  }
}

describe('D8 → D9：36 个单轮场景可执行 Fixture', () => {
  it('fixture schema 与设计来源完整', () => {
    expect(fixture.schema_version).toBe('dialogue-v3.fixture.v1');
    expect(fixture.cases).toHaveLength(36);
    expect(new Set(fixture.cases.map((item) => item.id)).size).toBe(36);
    expect(fixture.cases.every((item) => item.title && item.status && item.checks?.length)).toBe(true);
  });

  it.each(fixture.cases)('$id — $title [$status]', (scenario) => {
    for (const check of scenario.checks) runCheck(check);
  });
});

describe('D8 → D9：8 组多轮对话轨迹 Fixture', () => {
  it('fixture schema 与轨迹轮次完整', () => {
    expect(fixture.trajectories).toHaveLength(8);
    expect(new Set(fixture.trajectories.map((item) => item.id)).size).toBe(8);
    expect(fixture.trajectories.every((item) => item.turns?.length >= 2 && item.checks?.length)).toBe(true);
  });

  it.each(fixture.trajectories)('$id — $title [$status]', (trajectory) => {
    for (const check of trajectory.checks) runCheck(check);
  });
});
