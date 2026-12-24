import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseIssueContext, resolveCurrentIssue } from '../server/issue.js';
import { summarizeOperations, type OperationsFunnelEvent, type OperationsStore } from '../server/operations-analytics.js';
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

  it('Stage 3: flash_card triage preserves warm mentor invitation with question and syncs booking button cleanly', async () => {
    let capturedSystemPrompt = '';
    const warmMentorReply = '听下来其实挺清晰的——你并不是真的排斥赚钱，而是讨厌被迫迎合的感觉。文字里我们先照见了这层拉扯，想把这股劲真正松开，很适合点下面的预约真人聊聊，让真人导师一对一陪你理透；如果你还想先在这里多聊两句，我也一直在，你觉得呢？';
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ role: string; content: string }> };
      capturedSystemPrompt = body.messages?.[0]?.content || '';
      return new Response(JSON.stringify({
        model: 'deepseek-chat',
        choices: [{ finish_reason: 'stop', message: { content: warmMentorReply } }],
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
          id: 'high-01',
          category: '高维牌',
          title: '破维之眼',
          message: '逃离镜屋最简单粗暴的方式是击碎镜子。',
          meaning: '站在更高维度看清眼前反复拉扯的循环。',
        },
        messages: [
          { role: 'assistant', content: '抽到破维之眼，看看有什么启发？', issueId: 'flash-card-triage' },
          { role: 'user', content: '来自我的经济压力，我需要赚钱，但是我的叛逆会影响这块。', issueId: 'flash-card-triage' },
          { role: 'assistant', content: '一边是现实压力，一边不想被规训，这种拉扯确实挺累。通常在什么瞬间那股叛逆会冒出来？', issueId: 'flash-card-triage' },
          { role: 'user', content: '快一年了，每次要迎合别人我就特别烦，晚上都睡不着。', issueId: 'flash-card-triage' },
          { role: 'assistant', content: '0到10分的话，这种内耗大概在几分？', issueId: 'flash-card-triage' },
          { role: 'user', content: '有8分，试过硬忍着还是走不出来。', issueId: 'flash-card-triage' },
          { role: 'assistant', content: '听起来你其实一直在用叛逆保护自己的边界。', issueId: 'flash-card-triage' },
          { role: 'user', content: '对，每次一想赚钱就觉得自己在妥协，好矛盾。', issueId: 'flash-card-triage' },
        ],
      }),
    });

    const response = await handleApi(request, testEnv);
    expect(response.status).toBe(200);
    const payload = await response.json() as { reply: string; analysis: { show_booking_button: boolean; booking_button_text: string } };
    expect(capturedSystemPrompt).toContain('INVITE_READY');
    expect(payload.reply).toContain('预约真人聊聊');
    expect(payload.reply).not.toContain('免费');
    expect(payload.reply).not.toContain('眼下最让你在意的是什么');
    expect(payload.analysis.show_booking_button).toBe(true);
    expect(payload.analysis.booking_button_text).toBe('预约真人聊聊');
  });

  it('Stage 3: flash_card keeps booking button hidden when AI chooses to keep exploring without mentioning human booking', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      model: 'deepseek-chat',
      choices: [{ finish_reason: 'stop', message: { content: '一边要面对经济压力，一边又不想委屈自己的叛逆，这两股劲拉扯着确实很消耗。刚才说到这里，你心里最明显的感觉是什么？' } }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })));

    const request = new Request('https://example.test/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'flash-card-sync',
        currentIssueId: 'flash-card-sync',
        mode: 'flash_card',
        flashCard: { id: 'high-01', category: '高维牌', title: '破维之眼', message: '跳出镜屋。', meaning: '换维度观察。' },
        messages: [
          { role: 'assistant', content: '抽到破维之眼', issueId: 'flash-card-sync' },
          { role: 'user', content: '我最近经济压力很大', issueId: 'flash-card-sync' },
          { role: 'assistant', content: '具体卡在哪里呢？', issueId: 'flash-card-sync' },
          { role: 'user', content: '想赚钱但又很叛逆', issueId: 'flash-card-sync' },
          { role: 'assistant', content: '持续多久了？', issueId: 'flash-card-sync' },
          { role: 'user', content: '快一年了，晚上睡不着', issueId: 'flash-card-sync' },
          { role: 'assistant', content: '挺消耗人的。', issueId: 'flash-card-sync' },
          { role: 'user', content: '我现在还是觉得很拉扯。', issueId: 'flash-card-sync' },
        ],
      }),
    });

    const response = await handleApi(request, testEnv);
    expect(response.status).toBe(200);
    const payload = await response.json() as { reply: string; analysis: { show_booking_button: boolean } };
    expect(payload.reply).toContain('经济压力');
    expect(payload.analysis.show_booking_button).toBe(false);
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

  it('Operations V2 funnel endpoint records anonymous hashed events and summarizes them in overview', async () => {
    const recorded: OperationsFunnelEvent[] = [];
    const memoryStore: OperationsStore = {
      async recordChatSession() {},
      async recordBookingSuccess() {},
      async recordFunnelEvent(event) { recorded.push(event); },
      async overview(range) {
        return summarizeOperations({ range, sessions: [], bookings: [], funnelEvents: recorded });
      },
    };
    const opsEnv: WorkerEnv = {
      ...testEnv,
      OPERATIONS_ENABLED: 'true',
      OPERATIONS_API_TOKEN: 'ops-secret-token',
      OPERATIONS_HASH_SECRET: 'ops-hash-secret',
    };

    const nowIso = new Date().toISOString();
    const postEvent = (eventType: string, visitorId = 'visitor_1234567890abcdef', sessionId = 'session_1234567890abcdef') =>
      handleApi(new Request('https://example.test/api/operations/event', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          operationsAnalytics: { visitorId, sessionId },
          eventType,
          occurredAt: nowIso,
        }),
      }), opsEnv, { operationsStore: memoryStore });

    expect((await postEvent('CARD_DRAWN')).status).toBe(204);
    expect((await postEvent('QUIZ_COMPLETED')).status).toBe(204);
    expect((await postEvent('MIRROR_VIEWED')).status).toBe(204);
    expect((await postEvent('BOOKING_CTA_SHOWN')).status).toBe(204);
    expect((await postEvent('BOOKING_CTA_CLICKED')).status).toBe(204);
    expect((await postEvent('INVALID_EVENT')).status).toBe(400);

    expect(recorded).toHaveLength(5);
    expect(recorded[0].visitor_hash.startsWith('ops_')).toBe(true);
    expect(recorded[0].visitor_hash).not.toContain('visitor_1234567890abcdef');

    const overviewRes = await handleApi(new Request('https://example.test/api/admin/operations/overview?range=7d', {
      method: 'GET',
      headers: { Authorization: 'Bearer ops-secret-token' },
    }), opsEnv, { operationsStore: memoryStore });
    expect(overviewRes.status).toBe(200);
    const overview = await overviewRes.json() as { funnel?: Record<string, number> };
    expect(overview.funnel).toEqual({
      card_drawn_visitors: 1,
      quiz_completed_visitors: 1,
      mirror_viewed_visitors: 1,
      booking_cta_shown_visitors: 1,
      booking_cta_clicked_visitors: 1,
    });
  });
});
