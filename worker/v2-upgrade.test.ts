import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseIssueContext, resolveCurrentIssue } from '../server/issue.js';
import { analyzeConversation } from '../server/rules.js';
import { normalizeUserReply } from '../server/structured.js';
import { handleApi, type WorkerEnv } from './handler.js';

const testEnv: WorkerEnv = {
  DEEPSEEK_API_KEY: 'test-key',
  DEEPSEEK_MODEL: 'deepseek-chat',
  DEEPSEEK_BASE_URL: 'https://mock.deepseek.local',
  PROMPT_VERSION: 'v2.0.0-test',
};

describe('V2 triage upgrade regressions', () => {
  afterEach(() => vi.restoreAllMocks());

  it('Stage 1: ordinary life-history phrasing like "之前的工作" does not trigger NOT_FOUND return_lookup', () => {
    const resolution = resolveCurrentIssue({
      message: '我之前的工作一直都很压抑，现在换了新环境还是焦虑。',
      currentIssueId: 'issue-1',
      currentIssue: parseIssueContext({ issue_id: 'issue-1', status: 'ACTIVE', topic_tags: ['EMOTION'] }),
      previousMessages: [{ role: 'user', content: '最近很累', issueId: 'issue-1' }],
      allPreviousMessages: [{ role: 'user', content: '最近很累', issueId: 'issue-1' }],
      knownIssues: [],
      previousTopics: ['EMOTION'],
    });
    expect(resolution.return_lookup).toBeUndefined();
  });

  it('Stage 1: strips unapproved "提交后" handoff copy when show_booking_button is false', () => {
    const analysis = analyzeConversation('最近工作有点累', '');
    expect(analysis.show_booking_button).toBe(false);
    const cleaned = normalizeUserReply('听起来最近确实消耗不少。提交后会由运营联系你处理。', analysis);
    expect(cleaned).not.toContain('提交后');
    expect(cleaned).toContain('消耗不少');
  });

  it('Stage 3: flash_card mode injects card context and enables booking CTA on final round', async () => {
    let capturedSystemPrompt = '';
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ role: string; content: string }> };
      capturedSystemPrompt = body.messages?.[0]?.content || '';
      return new Response(JSON.stringify({
        model: 'deepseek-chat',
        choices: [{ finish_reason: 'stop', message: { content: '这几轮里，你看到了自己一直在替别人扛责。想深入聊透可以点下面的免费预约真人聊聊。' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));

    const request = new Request('https://example.test/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'flash-card-04',
        currentIssueId: 'flash-card-04',
        mode: 'flash_card',
        flashCard: { id: 'card-04', title: '松手的风筝', keyword: '区分边界', message: '有些重担原本就不全属于你。', round: 4, maxRounds: 4 },
        messages: [
          { role: 'assistant', content: '你抽到了松手的风筝', issueId: 'flash-card-04' },
          { role: 'user', content: '我总是把同事和家人的事都揽在自己身上，好累。', issueId: 'flash-card-04' },
        ],
      }),
    });

    const response = await handleApi(request, testEnv);
    expect(response.status).toBe(200);
    const payload = await response.json() as { reply: string; analysis: { show_booking_button: boolean; no_more_questions: boolean } };
    expect(capturedSystemPrompt).toContain('松手的风筝');
    expect(capturedSystemPrompt).toContain('第 4/4 轮');
    expect(payload.analysis.show_booking_button).toBe(true);
    expect(payload.analysis.no_more_questions).toBe(true);
  });

  it('Stage 3: flash_card mode still enforces safety override on urgent crisis signals', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const request = new Request('https://example.test/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'flash-card-01',
        currentIssueId: 'flash-card-01',
        mode: 'flash_card',
        flashCard: { id: 'card-01', title: '留白之窗', keyword: '允许停顿', message: '先允许自己停半拍。', round: 4, maxRounds: 4 },
        messages: [
          { role: 'user', content: '我现在正准备伤害自己', issueId: 'flash-card-01' },
        ],
      }),
    });

    const response = await handleApi(request, testEnv);
    expect(response.status).toBe(200);
    const payload = await response.json() as { model: string; analysis: { safety_status: string; show_booking_button: boolean } };
    expect(payload.model).toBe('safety-rule');
    expect(payload.analysis.safety_status).toBe('URGENT');
    expect(payload.analysis.show_booking_button).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
