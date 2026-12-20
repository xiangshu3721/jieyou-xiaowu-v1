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

  it('Stage 3: flash_card mode injects card meaning and ASVA Mirror Technique rules continuously without forced round termination', async () => {
    let capturedSystemPrompt = '';
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ role: string; content: string }> };
      capturedSystemPrompt = body.messages?.[0]?.content || '';
      return new Response(JSON.stringify({
        model: 'deepseek-chat',
        choices: [{ finish_reason: 'stop', message: { content: '听起来这些事像锁链一样把你绕得很累。如果 0 到 10 分，现在最压着你的那一份消耗大概在几分？' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));

    const request = new Request('https://example.test/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'flash-card-04',
        currentIssueId: 'flash-card-04',
        mode: 'flash_card',
        flashCard: {
          id: 'obstacle-05',
          category: '障碍牌',
          title: '纠缠与锁链',
          message: '最沉重的锁链，往往是自己量身定制的。',
          meaning: '当一个人被过往关系或执念缠住时，先看见缠住自己的到底是什么。',
        },
        messages: [
          { role: 'assistant', content: '抽到纠缠与锁链，看看是被什么缠住了？', issueId: 'flash-card-04' },
          { role: 'user', content: '我总是把同事和家人的事都揽在自己身上，好累。', issueId: 'flash-card-04' },
        ],
      }),
    });

    const response = await handleApi(request, testEnv);
    expect(response.status).toBe(200);
    const payload = await response.json() as { reply: string; analysis: { show_booking_button: boolean; no_more_questions: boolean } };
    expect(capturedSystemPrompt).toContain('纠缠与锁链');
    expect(capturedSystemPrompt).toContain('过往关系或执念');
    expect(capturedSystemPrompt).toContain('聚焦');
    expect(capturedSystemPrompt).toContain('厘清');
    expect(capturedSystemPrompt).toContain('量化');
    expect(capturedSystemPrompt).toContain('卡牌+问诊模式');
    expect(capturedSystemPrompt).not.toContain('第 4/4 轮');
    expect(payload.analysis.no_more_questions).toBe(false);
  });

  it('Stage 3: flash_card triage naturally activates booking guidance once enough turns accumulate without locking chat', async () => {
    let capturedSystemPrompt = '';
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ role: string; content: string }> };
      capturedSystemPrompt = body.messages?.[0]?.content || '';
      return new Response(JSON.stringify({
        model: 'deepseek-chat',
        choices: [{ finish_reason: 'stop', message: { content: '这几轮围绕这张牌，你已经看清了这份长期硬扛的消耗。如果想一对一理透，可以点下面的免费预约真人聊聊。' } }],
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));

    const request = new Request('https://example.test/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'flash-card-triage',
        currentIssueId: 'flash-card-triage',
        mode: 'flash_card',
        flashCard: {
          id: 'obstacle-05',
          category: '障碍牌',
          title: '纠缠与锁链',
          message: '最沉重的锁链，往往是自己量身定制的。',
          meaning: '先看见缠住自己的到底是什么。',
        },
        messages: [
          { role: 'assistant', content: '抽到纠缠与锁链，看看是被什么缠住了？', issueId: 'flash-card-triage' },
          { role: 'user', content: '工作上总是不敢拒绝同事。', issueId: 'flash-card-triage' },
          { role: 'assistant', content: '持续大概多久了？', issueId: 'flash-card-triage' },
          { role: 'user', content: '快一年了，每天都觉得很累。', issueId: 'flash-card-triage' },
          { role: 'assistant', content: '0到10分的话，消耗大概几分？', issueId: 'flash-card-triage' },
          { role: 'user', content: '有8分，晚上经常睡不好。', issueId: 'flash-card-triage' },
          { role: 'assistant', content: '之前试过什么办法调整吗？', issueId: 'flash-card-triage' },
          { role: 'user', content: '试过硬忍着或者自己看书，但还是卡在里面走不出来。', issueId: 'flash-card-triage' },
        ],
      }),
    });

    const response = await handleApi(request, testEnv);
    expect(response.status).toBe(200);
    const payload = await response.json() as { analysis: { show_booking_button: boolean; booking_button_text: string } };
    expect(capturedSystemPrompt).toContain('自然引导预约真人服务');
    expect(payload.analysis.show_booking_button).toBe(true);
    expect(payload.analysis.booking_button_text).toBe('免费预约真人聊聊');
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

  it('Growth local-insight returns deep mirror patterns without requiring CloudBase', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      model: 'deepseek-chat',
      choices: [{
        finish_reason: 'stop',
        message: {
          content: JSON.stringify({
            headline: '这半个月你一直在替别人兜底，心里最累的是没有喘息空间。',
            patterns: [{
              id: 'p1',
              title: '习惯先照顾别人，把委屈往后放',
              clues: ['同事甩过来我还是接了'],
              underlyingNeed: '也许让你累的不是事本身，而是很难放心地说一次不。',
              explorePrompt: '我想看看自己为什么总是很难开口拒绝别人。',
              confidence: 'HIGH',
            }],
            strength: '你已经开始诚实地看见这份疲惫了。',
            gentleFocus: '这周遇到不想接的要求时，先停 3 秒再回答。',
            suggestHumanMentor: false,
            humanMentorNote: '',
          }),
        },
      }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const request = new Request('https://example.test/api/growth/local-insight', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        period: '30d',
        messageSignature: '30d:3:1:0:m3',
        topWorry: '自我边界与承责',
        messages: [
          { role: 'user', content: '最近工作好累，同事甩过来我还是接了。' },
          { role: 'user', content: '回家也不敢说，怕家人担心。' },
          { role: 'user', content: '觉得自己每天都在硬撑。' },
        ],
      }),
    });

    const response = await handleApi(request, testEnv);
    expect(response.status).toBe(200);
    const payload = await response.json() as { ok: boolean; ready: boolean; insight: { headline: string; patterns: Array<{ title: string }> } };
    expect(payload.ok).toBe(true);
    expect(payload.ready).toBe(true);
    expect(payload.insight.headline).toContain('兜底');
    expect(payload.insight.patterns[0].title).toContain('照顾别人');
  });

  it('Growth local-insight pauses deep pattern analysis when urgent safety signals exist', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const request = new Request('https://example.test/api/growth/local-insight', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        period: '30d',
        messageSignature: '30d:3:0:0:m3',
        messages: [
          { role: 'user', content: '最近太难熬了。' },
          { role: 'user', content: '撑不下去了。' },
          { role: 'user', content: '我现在正准备伤害自己。' },
        ],
      }),
    });

    const response = await handleApi(request, testEnv);
    expect(response.status).toBe(200);
    const payload = await response.json() as { insight: { safetyPaused: boolean; patterns: unknown[] } };
    expect(payload.insight.safetyPaused).toBe(true);
    expect(payload.insight.patterns).toHaveLength(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
