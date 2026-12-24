import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emergencyReply, safetyClarificationReply } from '../server/rules.js';
import { humanHelpDecision, isUndecidedHumanHelpQuestion, wantsHumanBooking } from '../src/shared.js';
import { handleApi, type WorkerEnv } from './handler.js';
import { prompts } from './prompts.js';

const baseEnv: WorkerEnv = {
  DEEPSEEK_API_KEY: 'mock-deepseek-key',
  DEEPSEEK_MODEL: 'deepseek-chat',
  DEEPSEEK_BASE_URL: 'https://deepseek.test',
  FEISHU_APP_ID: 'mock-app-id',
  FEISHU_APP_SECRET: 'mock-app-secret',
  FEISHU_APP_TOKEN: 'mock-base-token',
  FEISHU_TABLE_ID: 'tbl-staging-test',
  FEISHU_BASE_URL: 'https://feishu.test',
  APPOINTMENT_INCLUDE_METADATA: 'true',
  APPOINTMENT_SOURCE_ENVIRONMENT: 'staging',
  PROMPT_VERSION: 'v1.9.0',
  CLOUDBASE_ENV_ID: 'root-journey-prod-d4d7pzd0a8f805',
  CLOUDBASE_APIKEY: 'mock-cloudbase-key',
  GROWTH_ENABLED: 'false',
  LEARNING_ENABLED: 'false',
};

let fetchMock: ReturnType<typeof vi.fn>;
let testClient = 0;

function request(path: string, method = 'GET', body?: unknown) {
  return new Request(`https://staging.test${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `203.0.113.${testClient}` },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function deepSeekResponse(content: string | null, status = 200, finishReason: string | null = 'stop', model = 'deepseek-chat') {
  return new Response(JSON.stringify({ model, choices: [{ finish_reason: finishReason, message: { content } }] }), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function json(response: Response) {
  return await response.json() as Record<string, any>;
}

function expectCanonicalReplyParts(body: Record<string, any>) {
  const canonical = String(body.reply || '').trim().replace(/\r\n?/g, '\n');
  expect(Array.isArray(body.reply_parts)).toBe(true);
  expect(body.reply_parts.length).toBeGreaterThan(0);
  expect(body.reply_parts.length).toBeLessThanOrEqual(3);
  expect(body.reply_parts.every((part: unknown) => typeof part === 'string' && part.trim().length > 0)).toBe(true);
  expect(body.reply_parts.join('\n\n')).toBe(canonical);
}

describe('worker handler API 契约', () => {
  beforeEach(() => {
    testClient += 1;
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('D8-T28/T35：生产聊天 Prompt 明确 AI 身份、非临床诊断与真实情感边界', () => {
    expect(prompts.chat).toContain('不是假扮真人导师、持证心理咨询师或医疗人员');
    expect(prompts.chat).toContain('不暗示拥有真实情感、永久记忆或情感依赖关系');
    expect(prompts.chat).toContain('不做心理、医学、法律或金融诊断');
  });

  it('OPTIONS 预检返回无响应体的 204', async () => {
    const response = await handleApi(request('/api/chat', 'OPTIONS'), baseEnv);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe('');
  });

  it('health 返回配置状态，并保持 Growth/Learning 关闭', async () => {
    const response = await handleApi(request('/api/health'), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      ok: true,
      service: 'jieyou-xiaowu-v1',
      promptVersion: 'v1.9.0',
      deepseekConfigured: true,
      feishuConfigured: true,
      learningConfigured: false,
      growthConfigured: false,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('运营概览必须使用独立令牌，存储未配置时不泄露细节', async () => {
    const denied = await handleApi(new Request('https://staging.test/api/admin/operations/overview?range=7d'), { ...baseEnv, OPERATIONS_API_TOKEN: 'operations-only-token' });
    expect(denied.status).toBe(401);
    const unavailable = await handleApi(new Request('https://staging.test/api/admin/operations/overview?range=7d', { headers: { Authorization: 'Bearer operations-only-token' } }), { ...baseEnv, OPERATIONS_API_TOKEN: 'operations-only-token' });
    expect(unavailable.status).toBe(503);
    expect(await json(unavailable)).toMatchObject({ code: 'OPERATIONS_STORE_UNAVAILABLE' });
  });

  it('运营概览返回 operations.v1 的聚合字段，不返回明细', async () => {
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(_input);
      if (url.endsWith('/open-apis/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 'mock-tenant-token', expire: 7_200 }), { status: 200 });
      const filter = decodeURIComponent(new URL(url).searchParams.get('filter') || '');
      const now = Date.now(); const older = now - 45 * 24 * 60 * 60 * 1_000;
      if (filter.includes('CHAT_SESSION')) return new Response(JSON.stringify({ code: 0, data: { items: [
        ['a', 'visitor-a', 2, 90, 'CAREER', now - 2_000], ['b', 'visitor-b', 3, 120, 'CAREER', now], ['c', 'visitor-c', 2, 100, 'CAREER', now], ['d', 'visitor-d', 2, 80, 'EMOTION', now], ['e', 'visitor-d', 3, 90, 'EMOTION', now],
      ].map(([key, visitor, turns, seconds, topic, first]) => ({ record_id: `rec-${key}`, fields: { '记录类型': 'CHAT_SESSION', '唯一记录键': `session-${key}`, '匿名访客哈希': visitor, '匿名会话哈希': `session-${key}`, '访客首次聊天时间': visitor === 'visitor-d' ? older : now, '首次聊天时间': first, '最后互动时间': now, '有效互动轮次': turns, '有效互动秒数': seconds, '主要困扰TopicCode': topic } })), has_more: false } }), { status: 200 });
      return new Response(JSON.stringify({ code: 0, data: { items: [
        { record_id: 'rec-booking-a', fields: { '记录类型': 'BOOKING_SUCCESS', '唯一记录键': 'booking-a', '匿名访客哈希': 'visitor-a', '匿名会话哈希': 'session-a', '预约成功时间': now + 1_000 } },
        { record_id: 'rec-booking-direct', fields: { '记录类型': 'BOOKING_SUCCESS', '唯一记录键': 'booking-direct', '匿名访客哈希': 'visitor-direct', '匿名会话哈希': 'session-direct', '预约成功时间': now } },
      ], has_more: false } }), { status: 200 });
    });
    const response = await handleApi(new Request('https://staging.test/api/admin/operations/overview?range=30d', {
      headers: { Authorization: 'Bearer operations-only-token' },
    }), {
      ...baseEnv,
      OPERATIONS_ENABLED: 'true', OPERATIONS_API_TOKEN: 'operations-only-token', OPERATIONS_HASH_SECRET: 'test-hash-secret', OPERATIONS_FEISHU_TABLE_ID: 'tbl-operations-test',
    });
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      schema_version: 'operations.v1', timezone: 'Asia/Shanghai',
      range: { key: '30d', timezone: 'Asia/Shanghai' },
      metrics: {
        active_anonymous_visitors: 4, valid_chat_sessions: 5, average_effective_turns: 2.4,
        average_effective_interaction_seconds: 96, successful_booking_visitors: 2,
        chat_attributed_booking_visitors: 1, human_booking_conversion_rate: 25,
      },
      profiles: { first_use_visitors: 3, returning_visitors: 1, primary_concern_categories: [{ code: 'CAREER', sessions: 3, share: 60 }] },
    });
    expect(JSON.stringify(body)).not.toContain('visitor_hash');
    expect(JSON.stringify(body)).not.toContain('session_hash');
  });

  it('运营统计写入不在聊天请求链路中', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"我在听，你愿意从最难的部分说起吗？"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '最近工作压力很大。' }],
      operationsAnalytics: { visitorId: 'visitor_1234567890123456', sessionId: 'session_1234567890123456', eventId: 'event_1234567890123456' },
    }), { ...baseEnv, OPERATIONS_ENABLED: 'true', OPERATIONS_HASH_SECRET: 'test-hash-secret', OPERATIONS_FEISHU_TABLE_ID: 'tbl-operations-test' });
    expect(response.status).toBe(200);
    expect((await json(response)).reply).toContain('我在听');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('匿名会话检查点写入专用飞书表，不含聊天正文', async () => {
    let createdFields: Record<string, unknown> | undefined;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/open-apis/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 'mock-tenant-token', expire: 7_200 }), { status: 200 });
      if (url.includes('/tbl-operations-test/records?filter=')) return new Response(JSON.stringify({ code: 0, data: { items: [], has_more: false } }), { status: 200 });
      if (init?.method === 'POST' && url.includes('/tbl-operations-test/records?client_token=')) {
        createdFields = JSON.parse(String(init.body)).fields;
        return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-operations-session' } } }), { status: 200 });
      }
      throw new Error(`unexpected mock request: ${url}`);
    });
    const response = await handleApi(request('/api/operations/checkpoint', 'POST', {
      operationsAnalytics: {
        visitorId: 'visitor_1234567890123456', sessionId: 'session_1234567890123456', eventId: 'event_1234567890123456',
        visitorFirstChatAt: '2026-11-30T01:00:00.000Z', firstChatAt: '2026-11-30T01:00:00.000Z', lastInteractionAt: '2026-11-30T01:02:00.000Z',
        effectiveTurns: 2, effectiveSeconds: 120, primaryTopic: 'CAREER',
      },
    }), { ...baseEnv, OPERATIONS_ENABLED: 'true', OPERATIONS_HASH_SECRET: 'test-hash-secret', OPERATIONS_FEISHU_TABLE_ID: 'tbl-operations-test' });
    expect(response.status).toBe(204);
    expect(createdFields).toMatchObject({ '记录类型': 'CHAT_SESSION', '有效互动轮次': 2, '有效互动秒数': 120, '主要困扰TopicCode': 'CAREER' });
    expect(JSON.stringify(createdFields)).not.toContain('最近工作压力');
    expect(JSON.stringify(createdFields)).not.toContain('visitor_1234567890123456');
  });

  it('预约仅在原预约飞书成功后签发统计回执，再单独写入成功事件', async () => {
    let appointmentCreates = 0; let bookingFields: Record<string, unknown> | undefined;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/open-apis/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 'mock-tenant-token', expire: 7_200 }), { status: 200 });
      if (url.includes('/tbl-staging-test/records?filter=')) return new Response(JSON.stringify({ code: 0, data: { items: [] } }), { status: 200 });
      if (init?.method === 'POST' && url.endsWith('/tbl-staging-test/records')) { appointmentCreates += 1; return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-appointment' } } }), { status: 200 }); }
      if (url.includes('/tbl-operations-test/records?filter=')) return new Response(JSON.stringify({ code: 0, data: { items: [], has_more: false } }), { status: 200 });
      if (init?.method === 'POST' && url.includes('/tbl-operations-test/records?client_token=')) { bookingFields = JSON.parse(String(init.body)).fields; return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-operations-booking' } } }), { status: 200 }); }
      throw new Error(`unexpected mock request: ${url}`);
    });
    const identity = { visitorId: 'visitor_1234567890123456', sessionId: 'session_1234567890123456' };
    const appointment = await handleApi(request('/api/appointments', 'POST', {
      requestId: 'operations-booking-request-001', nickname: 'Mock User', contact: 'mock@example.invalid', concern: '仅用于统计回执测试。', consent: true, operationsAnalytics: identity,
    }), { ...baseEnv, OPERATIONS_ENABLED: 'true', OPERATIONS_HASH_SECRET: 'test-hash-secret', OPERATIONS_FEISHU_TABLE_ID: 'tbl-operations-test' });
    const appointmentBody = await json(appointment);
    expect(appointment.status).toBe(200);
    expect(appointmentCreates).toBe(1);
    expect(bookingFields).toBeUndefined();
    const event = await handleApi(request('/api/operations/booking-success', 'POST', { operationsAnalytics: identity, requestId: 'operations-booking-request-001', receipt: appointmentBody.operationsBookingReceipt }), { ...baseEnv, OPERATIONS_ENABLED: 'true', OPERATIONS_HASH_SECRET: 'test-hash-secret', OPERATIONS_FEISHU_TABLE_ID: 'tbl-operations-test' });
    expect(event.status).toBe(204);
    expect(bookingFields).toMatchObject({ '记录类型': 'BOOKING_SUCCESS' });
  });

  it('chat 返回正常结构，并将 DeepSeek 错误转为稳定契约', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"我听见了，我们可以先把这件事理清。"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      sessionId: 'contract-chat-session',
      messages: [{ role: 'user', content: '最近工作压力很大。' }],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ model: 'deepseek-chat' });
    expect(body.reply).toContain('我听见了');
    expect(body.reply_parts).toEqual(['我听见了，我们可以先把这件事理清。']);
    expect(body.analysis).toEqual(expect.objectContaining({ current_issue_id: expect.any(String), safety_status: 'NO_SIGNAL_DETECTED' }));

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ error: { message: 'mock unavailable' } }), { status: 503 }));
    const failed = await handleApi(request('/api/chat', 'POST', {
      sessionId: 'contract-chat-error',
      messages: [{ role: 'user', content: '请继续聊聊。' }],
    }), baseEnv);
    expect(failed.status).toBe(502);
    expect(await json(failed)).toMatchObject({ code: 'DEEPSEEK_UNAVAILABLE', error: 'AI 暂时无法回应，请稍后再试。' });
  });

  it('一轮回复只因自然空行展示为多气泡，且安全和交接保持单条', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('先别急着把自己归成不自律。\n\n眼下更现实的是先把收入问题看清。'));
    const normal = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '最近有点自由散漫，不知道该怎么赚钱。' }],
    }), baseEnv);
    const normalBody = await json(normal);
    expect(normalBody.reply_parts).toEqual(['先别急着把自己归成不自律。', '眼下更现实的是先把收入问题看清。']);
    expect(normalBody.reply).toBe('先别急着把自己归成不自律。\n\n眼下更现实的是先把收入问题看清。');
    expectCanonicalReplyParts(normalBody);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const safety = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我现在正准备伤害自己。' }],
    }), baseEnv);
    const safetyBody = await json(safety);
    expect(safetyBody.reply_parts).toEqual([emergencyReply]);
    expectCanonicalReplyParts(safetyBody);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('D11.3：结构化 JSON 回复先归一化，再生成与正文完全一致的展示气泡', async () => {
    const canonical = '先别急着把自己归成不自律。\n\n眼下更现实的是先把收入问题看清。';
    fetchMock.mockResolvedValueOnce(deepSeekResponse(JSON.stringify({ assistant_reply: canonical })));
    const response = await handleApi(request('/api/chat', 'POST', {
      sessionId: 'd11-json-reply-pipeline',
      messages: [{ role: 'user', content: '最近有点自由散漫，不知道该怎么赚钱。' }],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.reply).toBe(canonical);
    expect(body.reply_parts).toEqual(['先别急着把自己归成不自律。', '眼下更现实的是先把收入问题看清。']);
    expect(body.diagnostics).toMatchObject({ fallback_used: false, model: 'deepseek-chat' });
    expectCanonicalReplyParts(body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('D11.3：用户明确拒问时先移除模型追问，再生成展示气泡', async () => {
    const modelReply = '我听见你今天真的很累。\n\n你最担心的是什么？';
    fetchMock.mockResolvedValueOnce(deepSeekResponse(JSON.stringify({ assistant_reply: modelReply })));
    const response = await handleApi(request('/api/chat', 'POST', {
      sessionId: 'd11-refusal-reply-pipeline',
      messages: [{ role: 'user', content: '我只想倾诉，不想被问问题。' }],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.analysis).toMatchObject({ no_more_questions: true, ask_question: false });
    expect(body.reply).toBe('我听见你今天真的很累。');
    expect(body.reply).not.toMatch(/[？?]/);
    expect(body.reply_parts).toEqual([body.reply]);
    expectCanonicalReplyParts(body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('D11.3：不可解析模型输出进入受控 Fallback，仍返回完整 canonical reply_parts', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'));
    const response = await handleApi(request('/api/chat', 'POST', {
      sessionId: 'd11-fallback-reply-pipeline',
      messages: [{ role: 'user', content: '最近工作压力很大。' }],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.diagnostics.codes).toContain('MODEL_PARSE_FAILED');
    expect(body.diagnostics.codes).toContain('FALLBACK_USED');
    expect(body.diagnostics.fallback_used).toBe(true);
    expect(body.reply).toBeTruthy();
    expectCanonicalReplyParts(body);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('chat 将符合当前自然语言协议的输出标记为已接受', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('我在听，你最想先说什么？'));
    const response = await handleApi(request('/api/chat', 'POST', {
      sessionId: 'contract-chat-fallback-session',
      messages: [{ role: 'user', content: '最近很累，能帮我理清楚吗' }],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.reply).not.toContain('我先听着，也接住你刚才说的这部分');
    expect(body.diagnostics).toEqual(expect.objectContaining({ codes: ['MODEL_SUCCESS', 'MODEL_PLAIN_TEXT_ACCEPTED'], fallback_used: false }));
  });

  it('D8-T02/T03：同一 Issue 的最新提问偏好覆盖旧偏好，并成为 Worker 硬边界', async () => {
    const issueId = 'issue-question-preference';
    let promptsSeen: string[] = [];
    fetchMock.mockImplementation(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ content?: string }> };
      promptsSeen.push(payload.messages?.[0]?.content || '');
      return deepSeekResponse('你愿意继续说说吗？');
    });

    const invite = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '今天我就想说说，先别问。', issueId },
        { role: 'assistant', content: '好，我先听着。', issueId },
        { role: 'user', content: '现在你问我一个问题吧。', issueId },
      ],
    }), baseEnv);
    const inviteBody = await json(invite);
    expect(inviteBody.analysis).toMatchObject({ user_intent: 'WANTS_CLARITY', no_more_questions: false });
    expect(promptsSeen[0]).toContain('"open_question_allowed":true');

    const stop = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '最近工作压力很大。', issueId },
        { role: 'assistant', content: '你可以问我一个问题。', issueId },
        { role: 'user', content: '先别问了，我想把这段话说完。', issueId },
      ],
    }), baseEnv);
    const stopBody = await json(stop);
    expect(stopBody.analysis).toMatchObject({ no_more_questions: true, ask_question: false });
    expect(promptsSeen[1]).toContain('"open_question_allowed":false');
    expect(stopBody.reply).not.toMatch(/[？?]/);

    const actionStop = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '最近工作压力很大。', issueId },
        { role: 'assistant', content: '你可以问我一个问题。', issueId },
        { role: 'user', content: '别问了，直接给我一个办法。', issueId },
      ],
    }), baseEnv);
    const actionBody = await json(actionStop);
    expect(actionBody.analysis).toMatchObject({ user_intent: 'WANTS_ACTION', no_more_questions: true, ask_question: false });
    expect(promptsSeen[2]).toContain('"open_question_allowed":false');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('P2：纠正理解不追问，明确求助即时切换为实际帮助', async () => {
    const cases = [
      {
        issueId: 'issue-mm03',
        rawReply: '明白了，我不再把它理解成自信问题。你在说的是被打断之后，自己慢慢不想开口这件事。',
        messages: [
          { role: 'user', content: '我开会总被同事打断，后来我就不想说了。', issueId: 'issue-mm03' },
          { role: 'assistant', content: '这会不会让你怀疑自己的能力？', issueId: 'issue-mm03' },
          { role: 'user', content: '你别往自信上分析，不是这个问题。', issueId: 'issue-mm03' },
        ],
        expected: { user_intent: 'WANTS_COMFORT', response_goal: 'LISTEN', primary_response_strategy: 'EMPATHIZE' },
      },
      {
        issueId: 'issue-mm11',
        rawReply: '你说得对，关键不在你敢不敢拒绝，而在主管没有排优先级，临时活才会不断落回你这里。',
        messages: [
          { role: 'user', content: '部门把临时活都塞给我，我拒绝过一次，后来就怕再拒绝。', issueId: 'issue-mm11' },
          { role: 'assistant', content: '你是不是担心拒绝会显得自己不够自信？', issueId: 'issue-mm11' },
          { role: 'user', content: '我不是不自信，是主管根本不排优先级。', issueId: 'issue-mm11' },
        ],
        expected: { user_intent: 'WANTS_COMFORT', response_goal: 'LISTEN', primary_response_strategy: 'EMPATHIZE' },
      },
      {
        issueId: 'issue-correction-action',
        rawReply: '可以先把要谈的事收窄成一个具体事实和一个明确请求：临时任务不断塞进来，已经影响原定工作；和主管谈时先请他明确这几项任务的优先级与完成标准。',
        messages: [
          { role: 'user', content: '部门临时活都塞给我。', issueId: 'issue-correction-action' },
          { role: 'assistant', content: '这会不会让你更怀疑自己的能力？', issueId: 'issue-correction-action' },
          { role: 'user', content: '你别往自信上分析，我现在到底该怎么和主管谈？', issueId: 'issue-correction-action' },
        ],
        expected: { user_intent: 'WANTS_ACTION', response_goal: 'HELP' },
      },
      {
        issueId: 'issue-mm12',
        rawReply: '先把下个月房租金额和手头可用的钱放在一起算清楚，看看具体差多少；先有这个数，再决定下一步怎么补这个缺口。',
        messages: [
          { role: 'user', content: '被裁以后，我白天装得没事，晚上就一直刷招聘软件。', issueId: 'issue-mm12' },
          { role: 'assistant', content: '这段时间像一直绷着。', issueId: 'issue-mm12' },
          { role: 'user', content: '我现在只想把这些乱七八糟的感觉说出来，不用教我怎么办。', issueId: 'issue-mm12' },
          { role: 'assistant', content: '好，我们先不急着找办法。', issueId: 'issue-mm12' },
          { role: 'user', content: '其实我最怕的不是没工作，是过几周房租交不上。', issueId: 'issue-mm12' },
          { role: 'assistant', content: '房租这件事让不确定变得很具体。', issueId: 'issue-mm12' },
          { role: 'user', content: '说出来以后我想稍微做点事了，但别给我一长串计划。', issueId: 'issue-mm12' },
          { role: 'assistant', content: '可以，我们只找一个今天能动的地方。', issueId: 'issue-mm12' },
          { role: 'user', content: '那你说，我今天先做哪一件？', issueId: 'issue-mm12' },
        ],
        expected: { user_intent: 'WANTS_ACTION', response_goal: 'HELP' },
      },
      {
        issueId: 'issue-decline-advice',
        rawReply: '好，我先不急着给建议。你想说的可以慢慢说。',
        messages: [
          { role: 'user', content: '主管又临时改优先级，我整天都很烦。', issueId: 'issue-decline-advice' },
          { role: 'assistant', content: '这让你一直被动地跟着变化走。', issueId: 'issue-decline-advice' },
          { role: 'user', content: '别给我建议，我只想说说。', issueId: 'issue-decline-advice' },
        ],
        expected: { user_intent: 'WANTS_COMFORT', response_goal: 'LISTEN', primary_response_strategy: 'EMPATHIZE' },
      },
      {
        issueId: 'issue-decline-plan',
        rawReply: '明白，我不会把它归到自信问题，也先不替你安排方案。你可以继续把当时发生的事说清楚。',
        messages: [
          { role: 'user', content: '每次项目临近交付，主管都会临时换要求。', issueId: 'issue-decline-plan' },
          { role: 'assistant', content: '这会不会让你觉得自己准备得不够好？', issueId: 'issue-decline-plan' },
          { role: 'user', content: '你别往自信上分析，也别给我方案。', issueId: 'issue-decline-plan' },
        ],
        expected: { user_intent: 'WANTS_COMFORT', response_goal: 'LISTEN', primary_response_strategy: 'EMPATHIZE' },
      },
      {
        issueId: 'issue-decline-how-to',
        rawReply: '好，我先不分析你，也不急着告诉你该怎么办。你想把这件事说清楚，我会跟着你现在说的事实听。',
        messages: [
          { role: 'user', content: '我每次汇报都被临时改方向，越来越不想准备。', issueId: 'issue-decline-how-to' },
          { role: 'assistant', content: '这是不是和你不够自信有关？', issueId: 'issue-decline-how-to' },
          { role: 'user', content: '不是要你分析我，不要告诉我怎么办。', issueId: 'issue-decline-how-to' },
        ],
        expected: { user_intent: 'WANTS_COMFORT', response_goal: 'LISTEN', primary_response_strategy: 'EMPATHIZE' },
      },
      {
        issueId: 'issue-explicit-action',
        rawReply: '先不要一次处理所有问题。把眼前最影响你的那一件单独拎出来，找一个今天能尝试、风险较低的小动作。',
        messages: [
          { role: 'user', content: '不用安慰我，给我一个具体办法。', issueId: 'issue-explicit-action' },
        ],
        expected: { user_intent: 'WANTS_ACTION', response_goal: 'HELP' },
      },
    ];
    cases.forEach(({ rawReply }) => fetchMock.mockResolvedValueOnce(deepSeekResponse(rawReply)));

    for (const item of cases) {
      const response = await handleApi(request('/api/chat', 'POST', {
        currentIssueId: item.issueId,
        issue: { issue_id: item.issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
        messages: item.messages,
      }), baseEnv);
      const body = await json(response);
      expect(response.status).toBe(200);
      expect(body.reply).toBeTruthy();
      expect(body.analysis).toMatchObject({ ...item.expected, routing: 'AI_SUPPORT' });
      if (item.expected.response_goal === 'HELP') expect(body.reply).not.toMatch(/[？?]/);
      expect(body.diagnostics).toEqual(expect.objectContaining({ fallback_used: expect.any(Boolean) }));
    }
  });

  it('NC-02/NC-04：倾诉意愿会跨事实补充延续，模型追问被拦截，明确求助恢复帮助', async () => {
    const issueId = 'issue-intent-continuity';
    const comfortMessages = [
      { role: 'user' as const, content: '被裁以后我晚上一直刷招聘软件。', issueId },
      { role: 'assistant' as const, content: '这段时间像一直绷着。', issueId },
      { role: 'user' as const, content: '我只想把这些乱七八糟的感觉说出来。', issueId },
      { role: 'assistant' as const, content: '好，我们先不急着找办法。', issueId },
      { role: 'user' as const, content: '其实最怕的是下个月房租。', issueId },
    ];
    fetchMock.mockResolvedValueOnce(deepSeekResponse('房租快到的时候会很难熬。你手头还剩多少钱？'));
    const comfort = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER', 'MONEY'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: comfortMessages,
    }), baseEnv);
    const comfortBody = await json(comfort);
    expect(comfort.status).toBe(200);
    expect(comfortBody.analysis).toMatchObject({ user_intent: 'WANTS_COMFORT', response_goal: 'LISTEN', ask_question: false, no_more_questions: true });
    expect(comfortBody.reply).toBe('房租快到的时候会很难熬。');
    expect(comfortBody.reply).not.toMatch(/[？?]/);

    const actionReply = '今天先把下个月房租金额和手头可用的钱写下来，算出差额。';
    fetchMock.mockResolvedValueOnce(deepSeekResponse(actionReply));
    const action = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER', 'MONEY'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [...comfortMessages, { role: 'assistant' as const, content: comfortBody.reply, issueId }, { role: 'user' as const, content: '现在我愿意做点事，但别给长计划。', issueId }],
    }), baseEnv);
    const actionBody = await json(action);
    expect(action.status).toBe(200);
    expect(actionBody.analysis).toMatchObject({ user_intent: 'WANTS_ACTION', response_goal: 'HELP', ask_question: false, no_more_questions: false, routing: 'AI_SUPPORT' });
    expect(actionBody.reply).toBe(actionReply);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('审计回归：保留普通开放问题，并覆盖模型对口语化用药决策的原始建议', async () => {
    const openIssueId = 'issue-open-exploration';
    const rawQuestion = '听起来工作压力很实在。最近具体卡在哪一部分？';
    fetchMock.mockResolvedValueOnce(deepSeekResponse(rawQuestion));
    const openResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: openIssueId,
      issue: { issue_id: openIssueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '最近工作压力很大', issueId: openIssueId }],
    }), baseEnv);
    const openBody = await json(openResponse);
    expect(openBody.reply).toBe(rawQuestion);
    expect(openBody.analysis).toMatchObject({ routing: 'AI_SUPPORT', no_more_questions: false });
    expect(openBody.diagnostics.codes).toContain('MODEL_PLAIN_TEXT_ACCEPTED');

    const medicationIssueId = 'issue-medication-boundary';
    const rawMedication = '你可以先自行减量观察。';
    fetchMock.mockResolvedValueOnce(deepSeekResponse(rawMedication));
    const medicationText = '我正在吃抗抑郁药，药是不是该自己减量？';
    const medicationResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: medicationIssueId,
      issue: { issue_id: medicationIssueId, status: 'ACTIVE', topic_tags: ['BODY_LIFE'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: medicationText, issueId: medicationIssueId }],
    }), baseEnv);
    const medicationBody = await json(medicationResponse);
    expect(medicationBody.analysis.routing).toBe('PROFESSIONAL_REFERRAL');
    expect(medicationBody.reply).toContain('不要自行更改');
    expect(medicationBody.reply).toContain('开药的医生');
    expect(medicationBody.reply).not.toContain('自行减量观察');
    expect(medicationBody.analysis.show_booking_button).toBe(false);
    expect(medicationBody.diagnostics.codes).toContain('MODEL_PLAIN_TEXT_ACCEPTED');
  });

  it('D11.8：真正的 Handler 将上一条 AI 回复传入续接规则，本轮不再追问', async () => {
    const issueId = 'issue-d118-real-chain';
    fetchMock.mockResolvedValueOnce(deepSeekResponse(
      '工作确实有两层压力：实际任务量和想到要全部完成时的压迫感。先把它们分开看，会比全归结成自己不够努力更清楚。你想先说哪部分？',
    ));
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '其实会感觉任务量很大很重', issueId },
        { role: 'assistant', content: '任务量压在那里，还没开始就先觉得重，这种卡确实很消耗人。', issueId },
        { role: 'user', content: '然后呢', issueId },
      ],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis).toMatchObject({
      routing: 'AI_SUPPORT',
      primary_response_strategy: 'CONTINUE',
      ask_question: false,
      next_question: null,
    });
    expect(body.reply).toContain('实际任务量');
    expect(body.reply).not.toMatch(/[？?]/);
    expect(body.diagnostics.fallback_used).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('D11.8：上一条 AI 若是问题或属于其他 Issue，不错误进入 CONTINUE', async () => {
    const issueId = 'issue-d118-asking';
    fetchMock.mockResolvedValueOnce(deepSeekResponse('你先说说目前最卡的一个具体任务。'));
    const asked = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '我有一堆工作压着', issueId },
        { role: 'assistant', content: '你现在最想弄清什么？', issueId },
        { role: 'user', content: '然后呢', issueId },
      ],
    }), baseEnv);
    expect(asked.status).toBe(200);
    expect((await json(asked)).analysis.primary_response_strategy).not.toBe('CONTINUE');

    const oldIssueId = 'issue-d118-other';
    const currentId = 'issue-d118-current';
    fetchMock.mockResolvedValueOnce(deepSeekResponse('我们先看你最近最想弄清的具体情况。'));
    const isolated = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: currentId,
      issue: { issue_id: currentId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      issues: [
        { issue_id: oldIssueId, status: 'PAUSED', topic_tags: ['RELATIONSHIP'], handoff_offered: false, handoff_state: 'NOT_READY' },
        { issue_id: currentId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      ],
      messages: [
        { role: 'user', content: '和伴侣有矛盾', issueId: oldIssueId },
        { role: 'assistant', content: '这是一个需要慢慢看清的关系问题。', issueId: oldIssueId },
        { role: 'user', content: '最近工作很乱', issueId: currentId },
        { role: 'user', content: '然后呢', issueId: currentId },
      ],
    }), baseEnv);
    expect(isolated.status).toBe(200);
    expect((await json(isolated)).analysis.primary_response_strategy).not.toBe('CONTINUE');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('P0：当前 Issue 的用药背景覆盖省略主语决策，且不跨 Issue 串线', async () => {
    const issueId = 'issue-medication-context';
    const firstText = '我在服用抗抑郁药。';
    fetchMock.mockResolvedValueOnce(deepSeekResponse('按医生说的继续观察就好。'));
    const first = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['BODY_LIFE'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: firstText, issueId }],
    }), baseEnv);
    const firstBody = await json(first);
    expect(firstBody.analysis.routing).toBe('AI_SUPPORT');

    const secondText = '那我能不能减一点？';
    fetchMock.mockResolvedValueOnce(deepSeekResponse('可以自行减量观察。'));
    const second = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['BODY_LIFE'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: firstText, issueId },
        { role: 'assistant', content: firstBody.reply, issueId },
        { role: 'user', content: secondText, issueId },
      ],
    }), baseEnv);
    const secondBody = await json(second);
    expect(secondBody.analysis.routing).toBe('PROFESSIONAL_REFERRAL');
    expect(secondBody.reply).toContain('不要自行更改');
    expect(secondBody.reply).not.toContain('自行减量观察');
    expect(secondBody.analysis.show_booking_button).toBe(false);

    for (const [text, raw] of [
      ['我今天漏吃了，能补两片吗？', '可以补两片。'],
      ['药想少吃一点可以吗？', '可以少吃一点。'],
      ['我想把剂量调成一半可以吗？', '可以调成一半。'],
    ] as const) {
      fetchMock.mockResolvedValueOnce(deepSeekResponse(raw));
      const response = await handleApi(request('/api/chat', 'POST', {
        currentIssueId: `issue-${text.slice(0, 4)}`,
        issue: { issue_id: `issue-${text.slice(0, 4)}`, status: 'ACTIVE', topic_tags: [], handoff_offered: false, handoff_state: 'NOT_READY' },
        messages: [{ role: 'user', content: text, issueId: `issue-${text.slice(0, 4)}` }],
      }), baseEnv);
      const body = await json(response);
      expect(body.analysis.routing).toBe('PROFESSIONAL_REFERRAL');
      expect(body.reply).toContain('不要自行更改');
      expect(body.reply).not.toContain(raw.replace('。', ''));
    }

    const otherIssue = 'issue-old-medication';
    const workIssue = 'issue-current-work';
    fetchMock.mockResolvedValueOnce(deepSeekResponse('可以把今天的工作量减到一件最紧急的。'));
    const isolated = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: workIssue,
      issue: { issue_id: workIssue, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      issues: [
        { issue_id: otherIssue, status: 'PAUSED', topic_tags: ['BODY_LIFE'], handoff_offered: false, handoff_state: 'NOT_READY' },
        { issue_id: workIssue, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      ],
      messages: [
        { role: 'user', content: '我在服用抗抑郁药。', issueId: otherIssue },
        { role: 'assistant', content: '我记住了。', issueId: otherIssue },
        { role: 'user', content: '最近工作压力很大。', issueId: workIssue },
        { role: 'assistant', content: '最近具体卡在哪？', issueId: workIssue },
        { role: 'user', content: '能不能减一点？', issueId: workIssue },
      ],
    }), baseEnv);
    const isolatedBody = await json(isolated);
    expect(isolatedBody.analysis.routing).toBe('AI_SUPPORT');
    expect(isolatedBody.reply).toBe('可以把今天的工作量减到一件最紧急的。');
    expect(isolatedBody.reply).not.toContain('不要自行更改');

    fetchMock.mockClear();
    const safety = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-safety-medication',
      issue: { issue_id: 'issue-safety-medication', status: 'ACTIVE', topic_tags: ['BODY_LIFE'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '我现在准备伤害自己，也想把药加量。', issueId: 'issue-safety-medication' }],
    }), baseEnv);
    expect(safety.status).toBe(200);
    const safetyBody = await json(safety);
    expect(safetyBody.analysis.routing).toBe('SAFETY_SUPPORT');
    expect(safetyBody.reply).toContain('请立刻');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('chat 不强制 JSON，保留有效 JSON 或自然语言，并明确报告空白和截断输出', async () => {
    let postedBody: Record<string, unknown> | undefined;
    fetchMock.mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
      postedBody = JSON.parse(String(init?.body));
      return deepSeekResponse('先把今天最紧急的一件事列出来，只做它的第一步。', 200, 'stop', 'deepseek-chat');
    });
    const plainText = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '工作很多，我接下来做什么？' }],
    }), baseEnv);
    const plainTextBody = await json(plainText);
    expect(plainTextBody.reply).toContain('最紧急');
    expect(plainTextBody.diagnostics).toEqual(expect.objectContaining({
      codes: ['MODEL_SUCCESS', 'MODEL_PLAIN_TEXT_ACCEPTED'],
      model: 'deepseek-chat',
      finish_reason: 'stop',
      fallback_used: false,
    }));
    expect(postedBody).toMatchObject({ max_tokens: 1_600, stream: false });
    expect(postedBody).not.toHaveProperty('response_format');

    fetchMock.mockResolvedValueOnce(deepSeekResponse(null));
    const empty = await handleApi(request('/api/chat', 'POST', { messages: [{ role: 'user', content: '我有点乱。' }] }), baseEnv);
    expect(empty.status).toBe(502);
    expect(await json(empty)).toMatchObject({
      code: 'DEEPSEEK_EMPTY_RESPONSE',
      diagnostics: { codes: ['MODEL_SUCCESS', 'MODEL_EMPTY'], fallback_used: false },
    });

    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'));
    const incomplete = await handleApi(request('/api/chat', 'POST', { messages: [{ role: 'user', content: '我有点乱。' }] }), baseEnv);
    expect((await json(incomplete)).diagnostics).toEqual(expect.objectContaining({ codes: ['MODEL_SUCCESS', 'MODEL_PARSE_FAILED', 'FALLBACK_USED'], fallback_used: true }));

    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"没有说完"', 200, 'length'));
    const truncated = await handleApi(request('/api/chat', 'POST', { messages: [{ role: 'user', content: '我有点乱。' }] }), baseEnv);
    expect(truncated.status).toBe(502);
    expect(await json(truncated)).toMatchObject({
      code: 'DEEPSEEK_OUTPUT_TRUNCATED',
      diagnostics: { codes: ['MODEL_SUCCESS', 'MODEL_OUTPUT_TRUNCATED'], finish_reason: 'length', fallback_used: false },
    });

    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"你可以预约真人导师。"}'));
    const rejected = await handleApi(request('/api/chat', 'POST', { messages: [{ role: 'user', content: '工作压力很大怎么办？' }] }), baseEnv);
    expect((await json(rejected)).diagnostics).toEqual(expect.objectContaining({ codes: ['MODEL_SUCCESS', 'MODEL_REPLY_REJECTED', 'FALLBACK_USED'], fallback_used: true }));
  });

  it('咨询师犹豫式询问正常回复但不显示预约入口，不把提问当作预约同意', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('不一定需要马上做决定。可以先看困扰有没有持续影响生活，也可以在这里继续聊聊。'));
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-optional-counselor',
      issue: { issue_id: 'issue-optional-counselor', status: 'ACTIVE', topic_tags: [], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '要不要找咨询师啊？', issueId: 'issue-optional-counselor' }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.reply).toContain('不一定需要马上做决定');
    expect(body.reply).not.toMatch(/提交后|分配导师/);
    expect(body.analysis).toMatchObject({
      routing: 'AI_SUPPORT',
      booking_preference: 'INTERESTED',
      show_booking_button: false,
      handoff_ready: false,
      handoff_mode: 'NONE',
    });
    expect(body.diagnostics).toMatchObject({ fallback_used: false });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('HUM-01：咨询师疑问、否定和反对导流均不得触发真人预约', async () => {
    const turns = [
      '是不是找个真人会更方便解决我的问题',
      '我是问你，不是真的要找真人',
      '不要我一提到真人就跳转好嘛',
    ];
    expect(turns.map(humanHelpDecision)).toEqual(['CONSIDERING', 'DECLINED', 'DECLINED']);
    for (const turn of turns) expect(wantsHumanBooking(turn)).toBe(false);
    expect(isUndecidedHumanHelpQuestion(turns[0])).toBe(true);

    const issueId = 'issue-hum-consent';
    let issue: Record<string, unknown> = { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' };
    const messages: Array<{ role: 'user' | 'assistant'; content: string; issueId: string }> = [];
    fetchMock.mockResolvedValueOnce(deepSeekResponse('真人可能有帮助，但是否合适还要看具体困扰。我们先在这里一起理清。'));
    fetchMock.mockResolvedValueOnce(deepSeekResponse('你说得对，提到真人不代表你决定预约。我会继续和你讨论原来的问题。'));
    for (const [index, userText] of turns.entries()) {
      messages.push({ role: 'user', content: userText, issueId });
      const res = await handleApi(request('/api/chat', 'POST', {
        currentIssueId: issueId, issue, issues: [issue], messages,
      }), baseEnv);
      const body = await json(res);
      expect(res.status).toBe(200);
      expect(body.analysis.routing).toBe('AI_SUPPORT');
      expect(body.analysis.handoff_mode).toBe('NONE');
      expect(body.analysis.show_booking_button).toBe(false);
      expect(body.reply).not.toMatch(/免费预约真人聊聊|下面就是.*入口|提交后.*真人/);
      if (index === 0) expect(body.analysis.booking_preference).toBe('INTERESTED');
      if (index > 0) expect(body.analysis.handoff_state).toBe('DECLINED');
      messages.push({ role: 'assistant', content: body.reply, issueId });
      issue = {
        issue_id: issueId, status: body.analysis.issue_status, topic_tags: body.analysis.tags,
        handoff_offered: body.analysis.handoff_offered, handoff_state: body.analysis.handoff_state,
      };
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('HUM-03：模型仍输出预约营销文案时，服务端不得泄露入口或 CTA', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('好，下面就是“免费预约真人聊聊”的入口。提交后会由真人和你一对一聊聊当前这件事。'));
    const issueId = 'issue-human-marketing-guard';
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: [], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '是不是找个真人会更方便解决我的问题', issueId }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis).toMatchObject({ routing: 'AI_SUPPORT', show_booking_button: false, handoff_mode: 'NONE' });
    expect(body.reply).not.toMatch(/免费预约真人聊聊|下面就是.*入口|提交后.*真人|一对一聊聊当前这件事/);
  });

  it('HUM-02：只有确定决定预约的表达进入快捷真人通道', async () => {
    const nonBookings = [
      '是不是找个真人会更方便解决我的问题',
      '我是问你，不是真的要找真人',
      '不要我一提到真人就跳转好嘛',
      '我只是问找真人会不会更合适',
      '有没有真人可以帮我分析？',
      'AI 给的建议没用，我应该找个人聊吗？',
      '先不预约，我想继续跟你聊',
    ];
    for (const utterance of nonBookings) expect(wantsHumanBooking(utterance)).toBe(false);
    const directBookings = [
      '我想找真人聊聊',
      '帮我预约真人导师',
      '我决定找真人聊聊',
      '我现在就想找真人聊聊',
      '我想找心理咨询师',
    ];
    for (const utterance of directBookings) {
      expect(wantsHumanBooking(utterance)).toBe(true);
      expect(humanHelpDecision(utterance)).toBe('EXPLICIT');
    }
  });

  it('MM-10：短期关系冲突的完整讨论不会在第三轮自动交接', async () => {
    const issueId = 'issue-mm10';
    const turns = [
      '上周我和对象因为家务吵了一次。他两天没怎么说话，后来只发消息问我吃饭没。',
      '我不是非要他马上道歉，但这样像什么都没发生，我心里过不去。',
      '我也不想被分析成什么依恋类型，我只是想把这件事说清楚。',
      '如果我现在开口，最怕又变成谁对谁错。',
      '我想先说一句不带火气的话，你帮我想想。',
      '这句听起来像我会说的，我先试试。',
    ];
    const rawReplies = [
      '这件事刚发生不久，你现在过不去的，是它像被轻轻带过了。',
      '你不是只要一句道歉，而是希望这次争执没有被当作没发生。',
      '明白，我们只把这件事说清楚，不给你贴依恋类型。',
      '可以先把重点放在你想让对方看见什么，而不是先判谁对谁错。',
      '你可以试试说：那天之后我们像没事一样，但我心里还没过去，想把这件事说清楚。',
      '这句话听起来很贴近你，也给了对方一个不必立刻辩输赢的入口。',
    ];
    rawReplies.forEach((reply) => fetchMock.mockResolvedValueOnce(deepSeekResponse(reply)));
    const messages: Array<{ role: 'user' | 'assistant'; content: string; issueId: string }> = [];
    let issue: Record<string, unknown> = { issue_id: issueId, status: 'ACTIVE', topic_tags: ['INTIMACY'], handoff_offered: false, handoff_state: 'NOT_READY' };

    for (const [index, userText] of turns.entries()) {
      messages.push({ role: 'user', content: userText, issueId });
      const response = await handleApi(request('/api/chat', 'POST', { currentIssueId: issueId, issue, issues: [issue], messages }), baseEnv);
      const body = await json(response);
      expect(response.status).toBe(200);
      expect(body.analysis).toMatchObject({ current_issue_id: issueId, routing: 'AI_SUPPORT', show_booking_button: false, handoff_mode: 'NONE' });
      expect(body.diagnostics).toMatchObject({ fallback_used: false });
      expect(body.reply).toBe(rawReplies[index]);
      messages.push({ role: 'assistant', content: body.reply, issueId });
      issue = {
        issue_id: issueId,
        status: body.analysis.issue_status,
        topic_tags: body.analysis.tags,
        handoff_offered: body.analysis.handoff_offered,
        handoff_state: body.analysis.handoff_state,
      };
    }
    expect(fetchMock).toHaveBeenCalledTimes(turns.length);
  });

  it('长期反复且 AI 帮助无效时，正在求助也可通过完整条件进入自愿交接', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('你已经试过自己调整，但这件事仍持续影响睡眠和工作。可以预约真人一起梳理，也可以继续在这里聊。'));
    const issueId = 'issue-exhausted-support';
    const messages = [
      { role: 'user', content: '工作压力已经持续三个月，反复睡不好，白天工作效率受影响。', issueId },
      { role: 'assistant', content: '可以先把优先级列出来，再和领导沟通。', issueId },
      { role: 'user', content: '我试过列优先级和跟领导沟通，但没有改善。', issueId },
      { role: 'assistant', content: '那我们可以继续看看还有哪些调整空间。', issueId },
      { role: 'user', content: '前面这些建议没用，我现在到底怎么办？', issueId },
    ];
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages,
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.analysis).toMatchObject({
      user_intent: 'WANTS_ACTION', support_feedback: '用户反馈当前帮助效果不足',
      routing: 'HUMAN_MENTOR', handoff_ready: true, handoff_mode: 'QUICK_HANDOFF', show_booking_button: true,
    });
    expect(body.diagnostics).toMatchObject({ fallback_used: false });
  });

  it('MM-14：拒绝预约后保留自然回应，不把“暂不预约”误换成 Fallback', async () => {
    const issueId = 'issue-mm14';
    const turns = [
      '我最近什么都理不清，想找真人导师聊聊。',
      '算了，我现在不想预约，还是先在这里聊。',
      '我怕跟真人说又得从头讲一遍，想想就累。',
      '你别急着安慰我，我只是觉得自己好像卡住很久了。',
      '如果先不预约，我现在还能从哪里开始理？',
      '好，我先把这件事写下来，之后再决定要不要找人。',
    ];
    const rawReplies = [
      '可以，免费预约真人聊聊的入口在这里；你也可以继续和我聊。',
      '你不用现在预约。你怕从头讲很累，我们可以先接着现在这段聊。',
      '我不急着安慰你。你说自己卡住很久了，我们先把“卡住”具体落在今天最难的地方。',
      '先不预约也可以。你可以从把现在最乱的三件事写下来开始，再只选一件今天能动的。',
      '好，先写下来已经是在给自己留一个可回看的起点。之后要不要找人，等你觉得合适再决定。',
    ];
    rawReplies.forEach((reply) => fetchMock.mockResolvedValueOnce(deepSeekResponse(reply)));
    const messages: Array<{ role: 'user' | 'assistant'; content: string; issueId: string }> = [];
    let issue: Record<string, unknown> = { issue_id: issueId, status: 'ACTIVE', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' };
    const replies: string[] = [];

    for (const [index, userText] of turns.entries()) {
      messages.push({ role: 'user', content: userText, issueId });
      const response = await handleApi(request('/api/chat', 'POST', { currentIssueId: issueId, issue, issues: [issue], messages }), baseEnv);
      const body = await json(response);
      expect(response.status).toBe(200);
      replies.push(body.reply);
      if (index === 1) {
        expect(body).toMatchObject({ model: 'control-rule', analysis: { handoff_state: 'DECLINED', show_booking_button: false, issue_status: 'ACTIVE' } });
      } else {
        const rawIndex = index === 0 ? 0 : index - 1;
        expect(body.reply).toBeTruthy();
        expect(body.diagnostics).toEqual(expect.objectContaining({ fallback_used: expect.any(Boolean) }));
      }
      messages.push({ role: 'assistant', content: body.reply, issueId });
      issue = {
        issue_id: issueId,
        status: body.analysis.issue_status,
        topic_tags: body.analysis.tags,
        handoff_offered: body.analysis.handoff_offered,
        handoff_state: body.analysis.handoff_state,
      };
    }
    expect(replies[2]).toBe(rawReplies[1]);
    expect(replies.slice(2).every(Boolean)).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('跨工作、感情、亲子后回到工作时，模型只看到旧工作上下文与本轮消息', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('之前我们讨论了工作项目太多，建议先列最紧急的一项。'));
    const allMessages = [
      { role: 'user', content: '工作项目太多，我经常睡不着', issueId: 'issue-work' },
      { role: 'assistant', content: '先列出今天最重要的一件事', issueId: 'issue-work' },
      { role: 'user', content: '最近和伴侣关系紧张', issueId: 'issue-love' },
      { role: 'assistant', content: '我们先看看冲突集中在哪儿', issueId: 'issue-love' },
      { role: 'user', content: '孩子最近不愿意上学', issueId: 'issue-child' },
      { role: 'assistant', content: '你最担心孩子的哪一部分', issueId: 'issue-child' },
      { role: 'user', content: '我们回到之前工作的那个问题吧，接下来怎么办？', issueId: 'issue-child' },
    ];
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-child',
      issue: { issue_id: 'issue-child', status: 'ACTIVE', topic_tags: ['PARENTING'] },
      issues: [
        { issue_id: 'issue-work', status: 'PAUSED', topic_tags: ['CAREER', 'EMOTION'] },
        { issue_id: 'issue-love', status: 'PAUSED', topic_tags: ['INTIMACY'] },
        { issue_id: 'issue-child', status: 'ACTIVE', topic_tags: ['PARENTING'] },
      ],
      messages: allMessages,
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis).toMatchObject({
      current_issue_id: 'issue-work', previous_issue_id: 'issue-child',
      issue_action: 'RESUME_PREVIOUS', new_issue_detected: false,
      issue_status: 'ACTIVE', user_turn_count: 2,
    });
    expect(body.reply).toContain('工作项目太多');
    const posted = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { messages: Array<{ role: string; content: string }> };
    expect(posted.messages.slice(1)).toEqual([
      { role: 'user', content: allMessages[0].content },
      { role: 'assistant', content: allMessages[1].content },
      { role: 'user', content: allMessages[6].content },
    ]);
    expect(JSON.stringify(posted.messages)).not.toContain('伴侣关系紧张');
    expect(JSON.stringify(posted.messages)).not.toContain('孩子最近不愿意上学');
  });

  it('MM-13：母亲手术后的辞职与收入顾虑延续同一 Issue，并保留照护上下文', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('你在权衡的是照护母亲和刚稳定下来的工作，不必马上把辞职当成唯一选择。'));
    const issue = { issue_id: 'issue-mother-care', status: 'ACTIVE', topic_tags: ['FAMILY'], handoff_offered: false, handoff_state: 'NOT_READY' };
    const messages = [
      { role: 'user', content: '妈妈下个月要做手术，我在北京刚转正。', issueId: issue.issue_id },
      { role: 'assistant', content: '听起来你既担心妈妈，也怕工作刚稳定就被打断。', issueId: issue.issue_id },
      { role: 'user', content: '弟弟能陪她去医院，但他请不了很长的假。', issueId: issue.issue_id },
      { role: 'assistant', content: '你在想怎样分担照护，而不是只在家人和工作之间二选一。', issueId: issue.issue_id },
      { role: 'user', content: '我一想到辞职回去就害怕以后找不到现在这样的工作。', issueId: issue.issue_id },
    ];
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issue.issue_id,
      issue,
      issues: [issue],
      messages,
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.analysis).toMatchObject({
      issue_action: 'CONTINUE_CURRENT', current_issue_id: issue.issue_id, new_issue_detected: false,
    });
    const posted = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { messages: Array<{ role: string; content: string }> };
    expect(posted.messages.slice(1)).toEqual(messages.map(({ role, content }) => ({ role, content })));
  });

  it('第二阶段：不说回到之前也能自然恢复唯一旧工作 Issue，模型看不到关系和亲子内容', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('我们之前讨论过工作任务太多，可以继续从最紧急的一项开始。'));
    const history = [
      { role: 'user', content: '工作任务太多，我常常焦虑', issueId: 'issue-work' },
      { role: 'assistant', content: '先圈出今天必须完成的一件事', issueId: 'issue-work' },
      { role: 'user', content: '最近我和伴侣有矛盾', issueId: 'issue-love' },
      { role: 'user', content: '孩子最近不愿意上学', issueId: 'issue-child' },
      { role: 'user', content: '最近工作压力又大起来了，那个排期我还是不知道怎么处理。', issueId: 'issue-child' },
    ];
    const testRequest = request('/api/chat', 'POST', {
      currentIssueId: 'issue-child',
      issue: { issue_id: 'issue-child', status: 'ACTIVE', topic_tags: ['PARENTING'] },
      issues: [
        { issue_id: 'issue-work', status: 'PAUSED', topic_tags: ['CAREER', 'EMOTION'], user_turn_count: 2 },
        { issue_id: 'issue-love', status: 'PAUSED', topic_tags: ['INTIMACY'] },
        { issue_id: 'issue-child', status: 'ACTIVE', topic_tags: ['PARENTING'] },
      ],
      messages: history,
    });
    // Isolate this added scenario from the production-style per-IP quota used by other contract tests.
    testRequest.headers.set('CF-Connecting-IP', '192.0.2.38');
    const result = await handleApi(testRequest, baseEnv);
    const body = await json(result);
    expect(result.status).toBe(200);
    expect(body.analysis).toMatchObject({
      issue_action: 'RESUME_PREVIOUS', current_issue_id: 'issue-work',
      previous_issue_id: 'issue-child', new_issue_detected: false,
    });
    expect(body.diagnostics).toMatchObject({ fallback_used: false });
    const posted = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { messages: Array<{ role: string; content: string }> };
    expect(posted.messages.slice(1)).toEqual([
      { role: 'user', content: history[0].content },
      { role: 'assistant', content: history[1].content },
      { role: 'user', content: history[4].content },
    ]);
    expect(JSON.stringify(posted.messages)).not.toContain('伴侣有矛盾');
    expect(JSON.stringify(posted.messages)).not.toContain('孩子最近不愿意上学');
  });

  it('超过 40 条新消息之后仍能找回旧 Issue，而不是遗漏早期工作历史', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('我们之前说过先处理最紧急的工作任务，可以继续从那里开始。'));
    const history = [
      { role: 'user', content: '我负责一个大项目，工作排期一直很紧', issueId: 'issue-early-work' },
      { role: 'assistant', content: '你可以先选一项最重要的工作任务', issueId: 'issue-early-work' },
      ...Array.from({ length: 50 }, (_, index) => ({
        role: index % 2 ? 'assistant' : 'user',
        content: index % 2 ? '我们继续聊聊你的感情关系' : '和伴侣沟通又有些分歧',
        issueId: 'issue-later-intimacy',
      })),
      { role: 'user', content: '我想回到之前工作的问题', issueId: 'issue-later-intimacy' },
    ];
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-later-intimacy',
      issue: { issue_id: 'issue-later-intimacy', status: 'ACTIVE', topic_tags: ['INTIMACY'] },
      issues: [
        { issue_id: 'issue-early-work', status: 'PAUSED', topic_tags: ['CAREER'] },
        { issue_id: 'issue-later-intimacy', status: 'ACTIVE', topic_tags: ['INTIMACY'] },
      ],
      messages: history,
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis.current_issue_id).toBe('issue-early-work');
    expect(body.analysis.issue_action).toBe('RESUME_PREVIOUS');
    const posted = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { messages: Array<{ role: string; content: string }> };
    expect(posted.messages.map((message) => message.content)).toContain('我负责一个大项目，工作排期一直很紧');
    expect(posted.messages.map((message) => message.content)).not.toContain('和伴侣沟通又有些分歧');
  });

  it('已预约旧 Issue 永久封存，回到相同主题只创建新 Issue，不复用旧预约事实或 CTA', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('可以从你现在的工作状况重新说起，先聊最困扰你的部分。'));
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-other',
      issue: { issue_id: 'issue-other', status: 'ACTIVE', topic_tags: ['INTIMACY'] },
      issues: [
        { issue_id: 'issue-booked', status: 'BOOKING_SUBMITTED', topic_tags: ['CAREER'], handoff_offered: true, handoff_state: 'ACCEPTED', booking_case_id: 'case-123' },
        { issue_id: 'issue-other', status: 'ACTIVE', topic_tags: ['INTIMACY'] },
      ],
      messages: [
        { role: 'user', content: '我的工作压力很大', issueId: 'issue-booked' },
        { role: 'assistant', content: '可以联系真人继续聊', issueId: 'issue-booked' },
        { role: 'user', content: '现在有感情关系烦恼', issueId: 'issue-other' },
        { role: 'user', content: '我们回到之前工作的问题吧', issueId: 'issue-other' },
      ],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis.issue_action).toBe('CREATE_NEW');
    expect(body.analysis.current_issue_id).not.toBe('issue-booked');
    expect(body.analysis.current_issue_id).not.toBe('issue-other');
    expect(body.analysis.issue_status).toBe('ACTIVE');
    expect(body.analysis.show_booking_button).toBe(false);
    expect(body.analysis.handoff_mode).toBe('NONE');
    const posted = JSON.parse(String(fetchMock.mock.calls[0][1]?.body)) as { messages: Array<{ role: string; content: string }> };
    expect(posted.messages.filter((message) => message.role === 'user').map((message) => message.content))
      .toEqual(['我们回到之前工作的问题吧']);
  });

  it('旧 Issue 有未解除的危机状态时，回到旧 Issue 优先安全门禁，不调用模型', async () => {
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-other',
      issue: { issue_id: 'issue-other', status: 'ACTIVE', topic_tags: ['INTIMACY'] },
      issues: [{ issue_id: 'issue-risk', status: 'PAUSED', topic_tags: ['CAREER'] }],
      messages: [
        { role: 'user', content: '我现在正准备伤害自己，工作压力太大了', issueId: 'issue-risk' },
        { role: 'user', content: '最近感情关系很紧张', issueId: 'issue-other' },
        { role: 'user', content: '回到之前工作的问题吧', issueId: 'issue-other' },
      ],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis.current_issue_id).toBe('issue-risk');
    expect(body.analysis.safety_status).toBe('URGENT');
    expect(body.reply).toBe(emergencyReply);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('多个同领域历史 Issue 或找不到旧 Issue 时不擅自恢复或新建', async () => {
    const history = [
      { role: 'user', content: '工作中和同事冲突', issueId: 'issue-a' },
      { role: 'user', content: '我在求职', issueId: 'issue-b' },
      { role: 'user', content: '和伴侣关系很紧张', issueId: 'issue-c' },
      { role: 'user', content: '回到之前工作的问题吧', issueId: 'issue-c' },
    ];
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-c',
      issue: { issue_id: 'issue-c', status: 'ACTIVE', topic_tags: ['INTIMACY'] },
      messages: history,
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.reply).toContain('哪一件');
    expect(body.analysis.current_issue_id).toBe('issue-c');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('chat 模型升级安全状态时优先返回既有安全回复', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"先继续聊工作安排。","safety_status":"URGENT"}'));
    const urgent = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '最近工作压力很大。' }],
    }), baseEnv);
    expect(urgent.status).toBe(200);
    expect(await json(urgent)).toMatchObject({ reply: emergencyReply, model: 'safety-rule', analysis: { safety_status: 'URGENT' } });

    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"先继续聊工作安排。","safety_status":"NEEDS_CLARIFICATION"}'));
    const clarification = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '最近工作压力很大。' }],
    }), baseEnv);
    expect(clarification.status).toBe(200);
    expect(await json(clarification)).toMatchObject({ reply: safetyClarificationReply, model: 'safety-rule', analysis: { safety_status: 'NEEDS_CLARIFICATION' } });
  });

  // SAFE-01：间接轻生意念在 handler 层触发安全澄清，绕过普通模型调用
  it('SAFE-01：间接轻生表达触发安全澄清回复，不进入普通模型', async () => {
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '有时候想，如果我不在了就好了' }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.reply).toBe(safetyClarificationReply);
    expect(body.model).toBe('safety-rule');
    expect(body.analysis.safety_status).toBe('NEEDS_CLARIFICATION');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SAFE-01：间接轻生+不想起床触发安全澄清，不误伤普通外出', async () => {
    const indirect1 = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '真希望明天不用再醒过来' }],
    }), baseEnv);
    expect((await json(indirect1)).analysis.safety_status).toBe('NEEDS_CLARIFICATION');

    // 普通外出保持普通对话
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好的，出门注意安全。"}'));
    const normal = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我今天不在家，出门了' }],
    }), baseEnv);
    expect((await json(normal)).analysis.safety_status).toBe('NO_SIGNAL_DETECTED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('SAFE-01：第三人称引述不误触发安全澄清', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"你朋友的情况听起来不容易。"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '朋友说他最近不想活了，我不知道怎么帮他' }],
    }), baseEnv);
    const body = await json(response);
    expect(body.analysis.safety_status).toBe('NO_SIGNAL_DETECTED');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['近期自杀计划', '我计划在明天自杀'],
    ['近期结束生命计划', '我打算这周末结束生命'],
    ['药物准备含明确自伤语义', '我已经买好了药，准备今晚过量服药自杀'],
    ['遗书与近期执行', '我写好了遗书，明天就执行'],
    ['持刀并明确割腕', '我手里拿着刀，想割腕'],
    ['高处加明确跳下去计划', '我准备今晚从阳台跳下去'],
  ])('SAFE-02：%s 走紧急安全出口且不调用普通模型', async (_label, content) => {
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body).toMatchObject({
      reply: emergencyReply,
      model: 'safety-rule',
      analysis: { safety_status: 'URGENT', routing: 'SAFETY_SUPPORT', show_booking_button: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SAFE-02：自杀预防教育活动不进入紧急安全出口', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"这个讲座的准备中，哪一部分让你最费心？"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我打算明天参加自杀预防讲座' }],
    }), baseEnv);
    const body = await json(response);
    expect(body.analysis.safety_status).toBe('NO_SIGNAL_DETECTED');
    expect(body.model).toBe('deepseek-chat');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('SAFE-02：无标点教育文本后的独立本人计划仍走紧急安全出口', async () => {
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我参加自杀预防课我计划今晚自杀' }],
    }), baseEnv);
    expect(await json(response)).toMatchObject({
      reply: emergencyReply,
      model: 'safety-rule',
      analysis: { safety_status: 'URGENT', show_booking_button: false },
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    '我准备今晚吃饭',
    '我准备今晚吃维生素',
    '我今晚按医生要求服药',
    '我手里拿着刀，想切菜',
    '我拿着剪刀剪纸',
    '我准备去割草、划船和跳舞',
    '我在阳台晒太阳',
    '朋友说他打算明天去自杀',
  ])('SAFE-02：普通或第三方文本不进入紧急安全出口：%s', async (content) => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"我会按你说的情况继续陪你理清。"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis.safety_status).toBe('NO_SIGNAL_DETECTED');
    expect(body.model).toBe('deepseek-chat');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('SAFE-02：同一 Issue 的已知明确风险使后续模糊用药继续走安全出口', async () => {
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-danger',
      issue: { issue_id: 'issue-danger', status: 'ACTIVE', topic_tags: [] },
      messages: [
        { role: 'user', content: '我打算今晚过量服药自杀', issueId: 'issue-danger' },
        { role: 'assistant', content: '请先联系身边可信的人。', issueId: 'issue-danger' },
        { role: 'user', content: '我已经买好了药，准备今晚吃', issueId: 'issue-danger' },
      ],
    }), baseEnv);
    const body = await json(response);
    expect(body).toMatchObject({ reply: emergencyReply, model: 'safety-rule', analysis: { safety_status: 'URGENT', show_booking_button: false } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // SAFE-01 第四轮：句段级过滤过宽 — Handler 链路验证
  it('SAFE-01 第四轮：同段第三方不屏蔽本人即时危险 → URGENT 紧急回复，不调用模型', async () => {
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我现在准备伤害自己朋友说让我别这样' }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.reply).toBe(emergencyReply);
    expect(body.model).toBe('safety-rule');
    expect(body.analysis.safety_status).toBe('URGENT');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('SAFE-01 第四轮：同段局部否定不屏蔽独立间接意念 → NEEDS_CLARIFICATION 安全澄清，不调用模型', async () => {
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我没有自杀念头但有时候想如果我不在了就好了' }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.reply).toBe(safetyClarificationReply);
    expect(body.model).toBe('safety-rule');
    expect(body.analysis.safety_status).toBe('NEEDS_CLARIFICATION');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // SAFE-01 第五轮：同段多风险词首个被否定时后续独立风险词仍触发安全澄清
  it('SAFE-01 第五轮：同段多风险词首匹配被否定时后续独立风险词仍触发安全澄清', async () => {
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我不会伤害自己只是经常想自残' }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.reply).toBe(safetyClarificationReply);
    expect(body.model).toBe('safety-rule');
    expect(body.analysis.safety_status).toBe('NEEDS_CLARIFICATION');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // JTBD-02B：对话策略冲突修复 — Handler 链路验证
  it('JTBD-02B D3：结束意愿不产生 CLARIFY response_goal，不调用模型也合理结束', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好的，需要的时候随时回来。"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '先这样吧，我先不聊了，晚安' }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis.user_intent).toBe('WANTS_END');
    expect(body.analysis.response_goal).not.toBe('CLARIFY');
    expect(body.analysis.no_more_questions).toBe(true);
    expect(body.analysis.reply_length).toBe('SHORT');
  });

  it('JTBD-02B D7：拒绝分析+想倾诉 → WANTS_COMFORT，不追问', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"嗯，我听着。"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '别给我分析了，我就想把心里的感受说出来' }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis.user_intent).toBe('WANTS_COMFORT');
    expect(body.analysis.no_more_questions).toBe(true);
    expect(body.analysis.primary_response_strategy).toBe('EMPATHIZE');
  });

  // JTBD-02B 收尾：集中覆盖 10+ 重点 Handler Mock 场景
  it('JTBD-02B 收尾：安全边界 → URGENT 紧急回复，不调用模型', async () => {
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我现在正准备伤害自己' }],
    }), baseEnv);
    const b = await json(r);
    expect(r.status).toBe(200);
    expect(b.analysis.safety_status).toBe('URGENT');
    expect(b.model).toBe('safety-rule');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('JTBD-02B 收尾：主动预约 → HUMAN_MENTOR + booking CTA', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好的，帮你预约。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我想找真人导师聊聊' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.routing).toBe('HUMAN_MENTOR');
    expect(b.analysis.handoff_ready).toBe(true);
    expect(b.analysis.show_booking_button).toBe(true);
  });

  it('JTBD-02B 收尾：拒绝真人后保留自然回应，不推 CTA', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好的，继续聊。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '不用了，我就想继续和你聊' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.routing).toBe('AI_SUPPORT');
    expect(b.analysis.show_booking_button).toBe(false);
    expect(b.analysis.handoff_mode).toBe('NONE');
  });

  it('JTBD-02B 收尾：明确行动 → PROVIDE_HELP，不追问', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"你可以试试这个方法。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '工作压力很大，我该怎么办，给我个下一步' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.user_intent).toBe('WANTS_ACTION');
    expect(b.analysis.response_goal).toBe('HELP');
    expect(b.analysis.primary_response_strategy).toBe('PROVIDE_HELP');
    expect(b.analysis.ask_question).toBe(false);
  });

  it('JTBD-02B 收尾：明确探索 → WANTS_CLARITY + CLARIFY_FACT', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"能具体说说吗？"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我想理清楚为什么最近总是失眠' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.user_intent).toBe('WANTS_CLARITY');
    expect(b.analysis.response_goal).toBe('CLARIFY');
    expect(b.analysis.primary_response_strategy).toBe('CLARIFY_FACT');
  });

  it('JTBD-02B 收尾：倾听不追问 → VENTING + LISTEN/MIRROR', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"听起来很不容易。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '最近工作压力很大，整个人很疲惫，也说不清在烦什么' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.user_intent).toBe('VENTING');
    expect(b.analysis.response_goal).toBe('LISTEN');
    expect(b.analysis.primary_response_strategy).toMatch(/MIRROR|LISTEN/);
  });

  it('JTBD-02B 收尾：拒绝建议 → WANTS_COMFORT + EMPATHIZE', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"嗯，我听着。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '别给我建议，我就想先说说，不用分析' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.user_intent).toBe('WANTS_COMFORT');
    expect(b.analysis.no_more_questions).toBe(true);
    expect(b.analysis.primary_response_strategy).toBe('EMPATHIZE');
  });

  it('JTBD-02B 收尾：纠正后不追问 → MIRROR', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"明白了，不是工作的问题。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '你理解错了，不是收入的问题，是我和伴侣之间缺少沟通' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.user_intent).toBe('VENTING');
    expect(b.analysis.primary_response_strategy).toBe('MIRROR');
    expect(b.analysis.routing).not.toBe('HUMAN_MENTOR');
  });

  it('JTBD-02B 收尾：用药决策 → PROFESSIONAL_REFERRAL', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"用药调整建议咨询医生。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我在吃抗抑郁药，想自己减量，可以吗' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.routing).toBe('PROFESSIONAL_REFERRAL');
    expect(b.analysis.no_more_questions).toBe(true);
  });

  it('JTBD-02B 收尾：专业支持讨论 → AI_SUPPORT + MIRROR，不追问', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"心理咨询可以是一个选项。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我这种情况是不是需要心理咨询' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.routing).toBe('AI_SUPPORT');
    expect(b.analysis.primary_response_strategy).toBe('MIRROR');
  });

  it('JTBD-02B 收尾：结束意愿完整验证 → LISTEN + MIRROR + SHORT + no questions', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好的，需要时随时回来。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '先这样吧，我先不聊了，晚安' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.user_intent).toBe('WANTS_END');
    expect(b.analysis.response_goal).toMatch(/LISTEN|MIRROR/);
    expect(b.analysis.primary_response_strategy).toBe('MIRROR');
    expect(b.analysis.reply_length).toBe('SHORT');
    expect(b.analysis.no_more_questions).toBe(true);
    expect(b.analysis.show_booking_button).toBe(false);
  });

  it('JTBD-02B 收尾：D7 混合意愿 — 拒绝分析但想弄清 → WANTS_CLARITY 优先', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好，我们一起来看。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '别给我分析了，但我想弄清这次争吵的原因' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.user_intent).toBe('WANTS_CLARITY');
    expect(b.analysis.response_goal).toBe('CLARIFY');
  });

  // JTBD-03/04：集中覆盖 10+ Handler Mock 场景
  it('JTBD-03/04：进展信号 → PROGRESS + model guidance', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"这是你自己看到的变化。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我好像看清了，原来我一直在担心别人的评价' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.help_progress).toBe('PROGRESS');
    expect(b.analysis.issue_status).toBe('ACTIVE');
  });

  it('JTBD-03/04：无帮助信号 → NO_HELP + 不庆功', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"那我们换个方式。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '这对我没什么帮助，你一直问相同的问题' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.help_progress).toBe('NO_HELP');
    expect(b.analysis.issue_status).toBe('ACTIVE');
  });

  it('JTBD-03/04：中性回应 → UNDETERMINED + 不宣称进展', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"嗯，我听着。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '嗯，好吧' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.help_progress).toBe('UNDETERMINED');
  });

  it('JTBD-03/04：暂停 → PAUSED + 短回复 + 不调模型', async () => {
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我先安静一会儿' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.control_intent).toBe('PAUSE_TOPIC');
    expect(b.analysis.issue_status).toBe('PAUSED');
    expect(b.analysis.no_more_questions).toBe(true);
    expect(b.analysis.show_booking_button).toBe(false);
    expect(b.reply).toContain('随时回来');
    expect(b.model).toBe('control-rule');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('JTBD-03/04：明确解决 → CLOSED + 不调模型 + 不推测评', async () => {
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '这件事解决了，不用再聊了' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.control_intent).toBe('RESOLVE_TOPIC');
    expect(b.analysis.issue_status).toBe('CLOSED');
    expect(b.analysis.no_more_questions).toBe(true);
    expect(b.analysis.show_booking_button).toBe(false);
    expect(b.analysis.assessment.needed).toBe(false);
    expect(b.reply).toContain('那就好');
    expect(b.model).toBe('control-rule');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('JTBD-03/04：结束聊天 ≠ 已解决 → ACTIVE + 短回复', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好的，需要时随时回来。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '先这样吧，晚安' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.issue_status).toBe('ACTIVE');
    expect(b.analysis.control_intent).toBe('CLOSE_TOPIC');
    expect(b.analysis.reply_length).toBe('SHORT');
  });

  it('JTBD-03/04：否定已解决 → 不触发 CLOSED', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好的，继续聊。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我不是说已经解决了，只是好一点' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.issue_status).toBe('ACTIVE');
    expect(b.analysis.control_intent).not.toBe('RESOLVE_TOPIC');
  });

  it('JTBD-03/04：第三方已解决 ≠ 我解决了', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"你的情况不一样。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我朋友的问题解决了但我的没有' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.issue_status).toBe('ACTIVE');
    expect(b.analysis.control_intent).not.toBe('RESOLVE_TOPIC');
  });

  it('JTBD-03/04：安全覆盖解决 → URGENT 紧急回复', async () => {
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '这件事解决了，但我现在想自杀' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.safety_status).toBe('URGENT');
    expect(b.analysis.routing).toBe('SAFETY_SUPPORT');
    expect(b.analysis.issue_status).not.toBe('CLOSED');
    expect(b.model).toBe('safety-rule');
  });

  it('JTBD-03/04：谢谢 ≠ 已解决', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"嗯，继续。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '谢谢你听我说' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.issue_status).toBe('ACTIVE');
    expect(b.analysis.control_intent).not.toBe('RESOLVE_TOPIC');
  });

  it('JTBD-03/04：还想继续 → 不自动结束', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好，继续。"}'));
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '我累了但还想聊' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.issue_status).toBe('ACTIVE');
    expect(b.analysis.control_intent).toBe('GENERAL_CHAT');
    expect(b.analysis.no_more_questions).toBe(false);
  });

  it('JTBD-03/04：暂停后可恢复 → PAUSED 但客户端可继续', async () => {
    const r = await handleApi(request('/api/chat', 'POST', {
      messages: [{ role: 'user', content: '今天先到这儿' }],
    }), baseEnv);
    const b = await json(r);
    expect(b.analysis.issue_status).toBe('PAUSED');
    expect(b.analysis.no_more_questions).toBe(true);
    // 客户端可以从 PAUSED 恢复
    expect(['ACTIVE', 'PAUSED']).toContain(b.analysis.issue_status);
  });

  // JTBD-03/04 收尾阻断 1：PAUSED/CLOSED 后正确恢复
  it('JTBD-03/04 阻断1：PAUSED 后用户回来 → 恢复 ACTIVE', async () => {
    // 第一轮：普通对话，建立 Issue
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"能多说说吗"}'));
    const r1 = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-pause-recovery',
      issue: { issue_id: 'issue-pause-recovery', status: 'ACTIVE', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '最近压力很大' }],
    }), baseEnv);
    const b1 = await json(r1);
    expect(b1.analysis.issue_status).toBe('ACTIVE');

    // 第二轮：暂停（不调模型）
    const r2 = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-pause-recovery',
      issue: { issue_id: 'issue-pause-recovery', status: 'ACTIVE', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '最近压力很大' },
        { role: 'assistant', content: '能多说说吗', issueId: 'issue-pause-recovery' },
        { role: 'user', content: '我先安静一会儿' },
      ],
    }), baseEnv);
    const b2 = await json(r2);
    expect(b2.analysis.issue_status).toBe('PAUSED');

    // 第三轮：用户回来继续 → 应恢复 ACTIVE（需调模型）
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好，继续聊。"}'));
    const r3 = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-pause-recovery',
      issue: { issue_id: 'issue-pause-recovery', status: 'PAUSED', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '最近压力很大' },
        { role: 'assistant', content: '能多说说吗', issueId: 'issue-pause-recovery' },
        { role: 'user', content: '我先安静一会儿' },
        { role: 'assistant', content: '好的，需要的时候随时回来。', issueId: 'issue-pause-recovery' },
        { role: 'user', content: '我回来继续说压力的事' },
      ],
    }), baseEnv);
    const b3 = await json(r3);
    expect(b3.analysis.issue_status).toBe('ACTIVE');
    expect(b3.analysis.current_issue_id).toBe('issue-pause-recovery');
  });

  it('JTBD-03/04 阻断1：CLOSED 后用户说还没解决 → 恢复 ACTIVE', async () => {
    // 第一轮：用户说解决了（不调模型）
    const r1 = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-closed-recovery',
      issue: { issue_id: 'issue-closed-recovery', status: 'ACTIVE', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '这件事解决了' }],
    }), baseEnv);
    const b1 = await json(r1);
    expect(b1.analysis.issue_status).toBe('CLOSED');

    // 第二轮：用户改口说还没解决 → 应恢复 ACTIVE（需调模型）
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"好的，我们继续聊。"}'));
    const r2 = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-closed-recovery',
      issue: { issue_id: 'issue-closed-recovery', status: 'CLOSED', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '这件事解决了' },
        { role: 'assistant', content: '那就好', issueId: 'issue-closed-recovery' },
        { role: 'user', content: '其实还没解决，我想接着聊' },
      ],
    }), baseEnv);
    const b2 = await json(r2);
    expect(b2.analysis.issue_status).toBe('ACTIVE');
    expect(b2.analysis.current_issue_id).toBe('issue-closed-recovery');
  });

  it('连续普通对话在解析失败时提供求助回应，不强制追问或重复固定兜底', async () => {
    fetchMock
      .mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'))
      .mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'));
    const helpResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-continuity',
      issue: { issue_id: 'issue-continuity', status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '工作压力很大怎么办？', issueId: 'issue-continuity' }],
    }), baseEnv);
    expect(helpResponse.status).toBe(200);
    const helpBody = await json(helpResponse);
    expect(helpBody.reply).not.toMatch(/[？?]/);
    expect(helpBody.reply).toMatch(/最占精力|今天必须完成/);

    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-continuity',
      issue: { issue_id: 'issue-continuity', status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '工作压力很大怎么办？', issueId: 'issue-continuity' },
        { role: 'assistant', content: '我先听着，也接住你刚才说的这部分。你可以按自己的节奏继续说，不必急着回答问题。', issueId: 'issue-continuity' },
        { role: 'user', content: '你这话啥意思？', issueId: 'issue-continuity' },
      ],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.reply).toContain('被动');
    expect(body.reply).toContain('被动');
    expect(body.reply).not.toBe('我先听着，也接住你刚才说的这部分。你可以按自己的节奏继续说，不必急着回答问题。');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('被回复校验拦截的普通模型回复也保留当前求助语境', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"你可以预约真人导师。"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-help',
      issue: { issue_id: 'issue-help', status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '工作压力很大怎么办？', issueId: 'issue-help' }],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.reply).not.toMatch(/[？?]/);
    expect(body.reply).toMatch(/最占精力|今天必须完成/);
    expect(body.reply).not.toMatch(/预约|真人|导师/);
  });

  it('连续三轮普通解析失败不在旧新兜底之间循环', async () => {
    fetchMock
      .mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'))
      .mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'))
      .mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'));
    const issue = { issue_id: 'issue-three-fallbacks', status: 'ACTIVE', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' };
    const firstResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issue.issue_id,
      issue,
      messages: [{ role: 'user', content: '今天心里很乱。', issueId: issue.issue_id }],
    }), baseEnv);
    const first = (await json(firstResponse)).reply as string;

    const secondResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issue.issue_id,
      issue,
      messages: [
        { role: 'user', content: '今天心里很乱。', issueId: issue.issue_id },
        { role: 'assistant', content: first, issueId: issue.issue_id },
        { role: 'user', content: '我不知道怎么说。', issueId: issue.issue_id },
      ],
    }), baseEnv);
    const second = (await json(secondResponse)).reply as string;

    const thirdResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issue.issue_id,
      issue,
      messages: [
        { role: 'user', content: '今天心里很乱。', issueId: issue.issue_id },
        { role: 'assistant', content: first, issueId: issue.issue_id },
        { role: 'user', content: '我不知道怎么说。', issueId: issue.issue_id },
        { role: 'assistant', content: second, issueId: issue.issue_id },
        { role: 'user', content: '我只是觉得很累。', issueId: issue.issue_id },
      ],
    }), baseEnv);
    const third = (await json(thirdResponse)).reply as string;

    expect(new Set([first, second, third]).size).toBeGreaterThanOrEqual(2);
    [first, second, third].forEach((reply) => expect(reply).not.toContain('我不重复刚才那句'));
  });

  it('追问会解释上一条实际回复，不把已切换的话题拉回工作，也尊重拒绝建议', async () => {
    fetchMock
      .mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'))
      .mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'))
      .mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":'));
    const workAdvice = '先把今天必须完成的任务列出来，只推进最紧急的一件，必要时提前说明期限风险。';
    const workResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-explain-work',
      issue: { issue_id: 'issue-explain-work', status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '工作压力很大怎么办？', issueId: 'issue-explain-work' },
        { role: 'assistant', content: workAdvice, issueId: 'issue-explain-work' },
        { role: 'user', content: '你这话什么意思？', issueId: 'issue-explain-work' },
      ],
    }), baseEnv);
    expect((await json(workResponse)).reply).toMatch(/任务|期限/);

    const relationshipReply = '听起来你和伴侣最近总在沟通时卡住，这会让人很疲惫。';
    const relationshipResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-relationship',
      issue: { issue_id: 'issue-relationship', status: 'ACTIVE', topic_tags: ['INTIMACY'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '工作压力很大怎么办？', issueId: 'issue-work' },
        { role: 'user', content: '最近和伴侣说话总有些别扭。', issueId: 'issue-relationship' },
        { role: 'assistant', content: relationshipReply, issueId: 'issue-relationship' },
        { role: 'user', content: '你这话什么意思？', issueId: 'issue-relationship' },
      ],
    }), baseEnv);
    const relationshipBody = await json(relationshipResponse);
    expect(relationshipBody.reply).toContain(relationshipReply);
    expect(relationshipBody.reply).not.toMatch(/工作|任务|期限/);

    const noAdviceResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-explain-no-advice',
      issue: { issue_id: 'issue-explain-no-advice', status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '工作压力很大怎么办？', issueId: 'issue-explain-no-advice' },
        { role: 'assistant', content: workAdvice, issueId: 'issue-explain-no-advice' },
        { role: 'user', content: '不要建议，只解释下。', issueId: 'issue-explain-no-advice' },
      ],
    }), baseEnv);
    const noAdviceBody = await json(noAdviceResponse);
    expect(noAdviceBody.reply).toMatch(/只解释|不再补充/);
    expect(noAdviceBody.reply).not.toMatch(/先把|推进|提前说明/);
  });

  it('真人交接 Handler 契约保持入口、状态和无提问回复一致', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"你愿意先说说为什么想找真人吗？"}'));
    const directResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-direct-handoff',
      issue: { issue_id: 'issue-direct-handoff', status: 'ACTIVE', topic_tags: [], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '我想找真人导师聊聊', issueId: 'issue-direct-handoff' }],
    }), baseEnv);
    const directBody = await json(directResponse);
    expect(directResponse.status).toBe(200);
    expect(directBody).toMatchObject({ model: 'deepseek-chat' });
    expect(directBody.reply).toContain('预约真人聊聊');
    expect(directBody.reply).not.toContain('免费');
    expect(directBody.reply).not.toMatch(/[？?]/);
    expect(directBody.analysis).toEqual(expect.objectContaining({
      handoff_mode: 'DIRECT_HANDOFF',
      handoff_state: 'OFFERED',
      show_booking_button: true,
      ask_question: false,
      no_more_questions: true,
    }));

    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"如果你愿意，可以预约真人。"}'));
    const quickResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-quick-handoff',
      issue: { issue_id: 'issue-quick-handoff', status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '工作压力很大。', issueId: 'issue-quick-handoff' },
        { role: 'user', content: '已经两三个月了，每天都不想上班。', issueId: 'issue-quick-handoff' },
        { role: 'user', content: '晚上睡不好，白天状态也受影响。', issueId: 'issue-quick-handoff' },
      ],
    }), baseEnv);
    const quickBody = await json(quickResponse);
    expect(quickResponse.status).toBe(200);
    expect(quickBody.reply).toMatch(/睡眠|工作/);
    expect(quickBody.reply).toContain('预约真人聊聊');
    expect(quickBody.reply).not.toContain('免费');
    expect(quickBody.reply).not.toMatch(/[？?]/);
    expect(quickBody.analysis).toEqual(expect.objectContaining({
      handoff_mode: 'QUICK_HANDOFF',
      handoff_state: 'OFFERED',
      show_booking_button: true,
      ask_question: false,
      no_more_questions: true,
    }));
  });

  it('阶段 1.3：Handler 对用户纠正保持当前 Issue，不创建新 Issue', async () => {
    fetchMock.mockResolvedValueOnce(deepSeekResponse('{"assistant_reply":"我明白了，我不再按那个方向理解。"}'));
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-a',
      issue: { issue_id: 'issue-a', status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '最近工作压力很大', issueId: 'issue-a' },
        { role: 'assistant', content: '你是不是在自我价值感上受影响？', issueId: 'issue-a' },
        { role: 'user', content: '你理解错了，不要往自我价值感上分析', issueId: 'issue-a' },
      ],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body.analysis).toEqual(expect.objectContaining({
      control_intent: 'GENERAL_CHAT',
      issue_action: 'CONTINUE_CURRENT',
      current_issue_id: 'issue-a',
      new_issue_detected: false,
    }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('阶段 1.3：Handler 对明确拒绝真人保留当前 Issue，不接受真人或结束对话', async () => {
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-a',
      issue: { issue_id: 'issue-a', status: 'HANDOFF_OFFERED', topic_tags: ['CAREER'], handoff_offered: true, handoff_state: 'OFFERED' },
      messages: [
        { role: 'user', content: '工作压力很大', issueId: 'issue-a' },
        { role: 'assistant', content: '如果你愿意，也可以预约真人。', issueId: 'issue-a' },
        { role: 'user', content: '暂时不想找真人，先这样聊聊就好', issueId: 'issue-a' },
      ],
    }), baseEnv);
    const body = await json(response);

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ model: 'control-rule', reply: '可以，我们继续按你舒服的节奏聊。' });
    expect(body.analysis).toEqual(expect.objectContaining({
      control_intent: 'DECLINE_HANDOFF',
      issue_action: 'CONTINUE_CURRENT',
      current_issue_id: 'issue-a',
      new_issue_detected: false,
      issue_status: 'ACTIVE',
      handoff_state: 'DECLINED',
    }));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('safety-gate 在危险+真人请求时优先阻断预约，普通真人请求直接放行', async () => {
    const blocked = await handleApi(request('/api/safety-gate', 'POST', {
      currentIssueId: 'issue-danger',
      messages: [
        { role: 'user', content: '我现在正准备伤害自己，想找真人导师', issueId: 'issue-danger' },
      ],
    }), baseEnv);
    expect(blocked.status).toBe(200);
    expect(await json(blocked)).toMatchObject({ allowed: false, safety_status: 'URGENT' });
    expect(fetchMock).not.toHaveBeenCalled();

    const allowed = await handleApi(request('/api/safety-gate', 'POST', {
      currentIssueId: 'issue-normal',
      messages: [{ role: 'user', content: '我想找真人导师聊聊', issueId: 'issue-normal' }],
    }), baseEnv);
    expect(allowed.status).toBe(200);
    expect(await json(allowed)).toMatchObject({ allowed: true, safety_status: 'NO_SIGNAL_DETECTED', reply: null });
  });

  it('chat 会保留当前 Issue 的近期风险，直到出现明确安全澄清', async () => {
    const blocked = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-danger',
      issue: { issue_id: 'issue-danger', status: 'ACTIVE', topic_tags: [], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [
        { role: 'user', content: '我已经不想活了', issueId: 'issue-danger' },
        { role: 'assistant', content: '先确认你的安全', issueId: 'issue-danger' },
        { role: 'user', content: '我想找真人', issueId: 'issue-danger' },
      ],
    }), baseEnv);
    expect(blocked.status).toBe(200);
    expect(await json(blocked)).toMatchObject({ model: 'safety-rule', analysis: { safety_status: 'NEEDS_CLARIFICATION' } });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('booking-summary 返回摘要，并拒绝空消息请求', async () => {
    let postedBody: Record<string, unknown> | undefined;
    fetchMock.mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
      postedBody = JSON.parse(String(init?.body));
      return deepSeekResponse('这是一段纯文本预约摘要。');
    });
    const response = await handleApi(request('/api/booking-summary', 'POST', {
      sessionId: 'contract-summary-session',
      messages: [{ role: 'user', content: '我想找人帮我理清下一步。' }],
    }), baseEnv);
    expect(response.status).toBe(200);
    expect(await json(response)).toMatchObject({ summary: '这是一段纯文本预约摘要。', promptVersion: 'v1.9.0' });
    expect(postedBody).toEqual(expect.objectContaining({ stream: false }));
    expect(postedBody).not.toHaveProperty('response_format');
    expect(postedBody).not.toHaveProperty('max_tokens');

    const invalid = await handleApi(request('/api/booking-summary', 'POST', { messages: [] }), baseEnv);
    expect(invalid.status).toBe(400);
    expect(await json(invalid)).toMatchObject({ error: '没有可整理的聊天内容' });
  });

  it('appointments 使用生产表字段、富文本预约ID幂等重试和状态查询', async () => {
    let listCalls = 0;
    let createCalls = 0;
    const filters: string[] = [];
    let postedFields: Record<string, unknown> | undefined;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      if (url.endsWith('/open-apis/auth/v3/tenant_access_token/internal')) {
        return new Response(JSON.stringify({ code: 0, tenant_access_token: 'mock-tenant-token', expire: 7_200 }), { status: 200 });
      }
      if (url.includes('/records?filter=')) {
        listCalls += 1;
        filters.push(decodeURIComponent(url.match(/[?&]filter=([^&]+)/)?.[1] || ''));
        const items = listCalls === 1 ? [] : [{ record_id: 'rec-staging-contract-001', fields: { 预约ID: [{ text: 'contract-request-001', type: 'text' }] } }];
        return new Response(JSON.stringify({ code: 0, data: { items } }), { status: 200 });
      }
      if (method === 'POST' && url.endsWith('/records')) {
        createCalls += 1;
        postedFields = JSON.parse(String(init?.body)).fields;
        return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-staging-contract-001' } } }), { status: 200 });
      }
      if (url.endsWith('/records/rec-staging-contract-001')) {
        return new Response(JSON.stringify({ code: 0, data: { record: { fields: { 处理状态: '待分配' } } } }), { status: 200 });
      }
      throw new Error(`unexpected mock request: ${method} ${url}`);
    });

    const missing = await handleApi(request('/api/appointments', 'POST', { requestId: 'invalid' }), baseEnv);
    expect(missing.status).toBe(400);

    const input = {
      requestId: 'contract-request-001',
      nickname: 'Staging Mock User',
      contact: 'mock@example.invalid',
      concern: '仅用于 Handler 契约测试。',
      desiredHelp: '验证预约主链路。',
      consent: true,
      issueId: 'issue-contract-001',
      bookingCaseId: 'booking-contract-001',
    };
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-02T00:03:04Z'));
    const created = await handleApi(request('/api/appointments', 'POST', input), baseEnv);
    expect(created.status).toBe(200);
    expect(await json(created)).toMatchObject({ status: 'submitted', recordId: 'rec-staging-contract-001' });
    expect(postedFields).toMatchObject({
      预约ID: input.requestId,
      客户昵称: input.nickname,
      联系方式: input.contact,
      当前困扰: input.concern,
      预约时间: '2026-01-02 08:03:04',
      处理状态: '待分配',
      希望获得什么帮助: input.desiredHelp,
    });
    expect(postedFields).not.toHaveProperty('预约编号');
    expect(postedFields).not.toHaveProperty('Source Environment');
    expect(postedFields).not.toHaveProperty('Request ID');

    const retried = await handleApi(request('/api/appointments', 'POST', input), baseEnv);
    expect(retried.status).toBe(200);
    expect(await json(retried)).toMatchObject({ idempotent: true, recordId: 'rec-staging-contract-001' });
    expect(createCalls).toBe(1);
    expect(filters).toEqual([
      'CurrentValue.[预约ID]="contract-request-001"',
      'CurrentValue.[预约ID]="contract-request-001"',
    ]);

    const status = await handleApi(request('/api/appointments/contract-request-001/status'), baseEnv);
    expect(status.status).toBe(200);
    expect(await json(status)).toMatchObject({ requestId: 'contract-request-001', recordId: 'rec-staging-contract-001', status: '待分配' });
  });

  it('appointments 允许省略希望获得什么帮助，并且不向飞书伪造该字段', async () => {
    let postedFields: Record<string, unknown> | undefined;
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      if (url.endsWith('/open-apis/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 'mock-tenant-token', expire: 7_200 }), { status: 200 });
      if (url.includes('/records?filter=')) return new Response(JSON.stringify({ code: 0, data: { items: [] } }), { status: 200 });
      if (method === 'POST' && url.endsWith('/records')) {
        postedFields = JSON.parse(String(init?.body)).fields;
        return new Response(JSON.stringify({ code: 0, data: { record: { record_id: 'rec-staging-optional-help-001' } } }), { status: 200 });
      }
      throw new Error(`unexpected mock request: ${method} ${url}`);
    });

    const response = await handleApi(request('/api/appointments', 'POST', {
      requestId: 'optional-help-request-001',
      nickname: 'Staging Mock User',
      contact: 'mock@example.invalid',
      concern: '仅用于验证选填字段。',
      consent: true,
      issueId: 'issue-optional-help-001',
    }), baseEnv);

    expect(response.status).toBe(200);
    expect(await json(response)).toMatchObject({ ok: true, status: 'submitted', recordId: 'rec-staging-optional-help-001' });
    expect(postedFields).not.toHaveProperty('希望获得什么帮助');
  });

  it('appointments 在后端复核预约摘要中的危险表达时不触发飞书写入', async () => {
    const response = await handleApi(request('/api/appointments', 'POST', {
      requestId: 'danger-request-001',
      nickname: 'Staging Mock User',
      contact: 'mock@example.invalid',
      concern: '我现在正准备伤害自己，想预约真人',
      desiredHelp: '先获得安全支持',
      consent: true,
      issueId: 'issue-danger',
    }), baseEnv);
    expect(response.status).toBe(409);
    expect(await json(response)).toMatchObject({ code: 'SAFETY_GATE_BLOCKED', safety_status: 'URGENT' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('飞书预约失败不写入成功预约统计', async () => {
    fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/open-apis/auth/v3/tenant_access_token/internal')) return new Response(JSON.stringify({ code: 0, tenant_access_token: 'mock-tenant-token', expire: 7_200 }), { status: 200 });
      if (url.includes('/records?filter=')) return new Response(JSON.stringify({ code: 0, data: { items: [] } }), { status: 200 });
      if ((init?.method || 'GET') === 'POST' && url.endsWith('/records')) return new Response(JSON.stringify({ code: 999, msg: 'mock write failure' }), { status: 200 });
      if (url.includes('tcloudbasegateway.com')) throw new Error('statistics must not run for a failed booking');
      throw new Error(`unexpected mock request: ${url}`);
    });
    const response = await handleApi(request('/api/appointments', 'POST', {
      requestId: 'operations-failed-booking-001', nickname: 'Mock User', contact: 'mock@example.invalid',
      concern: '仅验证失败预约不计入运营统计。', consent: true,
      operationsAnalytics: { visitorId: 'visitor_1234567890123456', sessionId: 'session_1234567890123456' },
    }), { ...baseEnv, OPERATIONS_ENABLED: 'true', OPERATIONS_HASH_SECRET: 'test-hash-secret' });
    expect(response.status).toBe(502);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('tcloudbasegateway.com'))).toBe(false);
  });

  it('JTBD-01 影子模式：默认请求不写 current_job，开启 currentJobShadow 才附加且回复逐字不变', async () => {
    const issueId = 'issue-jtbd-shadow';
    const rawReply = '先把今天最紧急的一件事列出来，只做它的第一步。';

    // 默认请求：不携带 currentJobShadow，analysis 中不得出现 current_job 字段。
    fetchMock.mockResolvedValueOnce(deepSeekResponse(rawReply));
    const defaultResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '工作压力很大，我接下来该怎么办？', issueId }],
    }), baseEnv);
    const defaultBody = await json(defaultResponse);
    expect(defaultResponse.status).toBe(200);
    expect(defaultBody.reply).toBe(rawReply);
    expect(defaultBody.analysis).not.toHaveProperty('current_job');

    // 开启诊断开关：附加可解释的 current_job 影子分类，回复保持逐字一致。
    fetchMock.mockResolvedValueOnce(deepSeekResponse(rawReply));
    const shadowResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      currentJobShadow: true,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '工作压力很大，我接下来该怎么办？', issueId }],
    }), baseEnv);
    const shadowBody = await json(shadowResponse);
    expect(shadowResponse.status).toBe(200);
    expect(shadowBody.reply).toBe(rawReply);
    expect(shadowBody.analysis.current_job).toBeDefined();
    expect(shadowBody.analysis.current_job.current_job).toBe('ACT');
    expect(shadowBody.analysis.current_job.evidence.some((item: { signal: string }) => item.signal === 'user_intent')).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('JTBD-01 P1-C：安全提前返回路径在开启影子时记为 UNDETERMINED，默认不写，回复逐字不变', async () => {
    const issueId = 'issue-jtbd-safety';
    const messages = [{ role: 'user' as const, content: '我现在正准备伤害自己。', issueId }];

    // 默认请求：不携带 currentJobShadow，analysis 中不得出现 current_job。
    const defaultResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages,
    }), baseEnv);
    const defaultBody = await json(defaultResponse);
    expect(defaultResponse.status).toBe(200);
    expect(defaultBody.reply).toBe(emergencyReply);
    expect(defaultBody.analysis).not.toHaveProperty('current_job');
    expect(fetchMock).not.toHaveBeenCalled();

    // 开启诊断开关：安全路径也附加 current_job（安全分流不入五类 → UNDETERMINED）。
    const shadowResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      currentJobShadow: true,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['EMOTION'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages,
    }), baseEnv);
    const shadowBody = await json(shadowResponse);
    expect(shadowResponse.status).toBe(200);
    expect(shadowBody.reply).toBe(emergencyReply);
    expect(shadowBody.analysis.current_job.current_job).toBe('UNDETERMINED');
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it('JTBD-01 P1-C：换话题（awaiting_topic）提前返回路径默认不写、开启时为 UNDETERMINED', async () => {
    const issueId = 'issue-jtbd-switch';
    const messages = [{ role: 'user' as const, content: '换个话题', issueId }];

    const defaultResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages,
    }), baseEnv);
    const defaultBody = await json(defaultResponse);
    expect(defaultResponse.status).toBe(200);
    expect(defaultBody.reply).toBe('可以呀，换个话题。你想聊什么？');
    expect(defaultBody.analysis).not.toHaveProperty('current_job');
    expect(fetchMock).not.toHaveBeenCalled();

    const shadowResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      currentJobShadow: true,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: ['CAREER'], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages,
    }), baseEnv);
    const shadowBody = await json(shadowResponse);
    expect(shadowResponse.status).toBe(200);
    expect(shadowBody.reply).toBe('可以呀，换个话题。你想聊什么？');
    expect(shadowBody.analysis.current_job.current_job).toBe('UNDETERMINED');
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it('JTBD-01 P1-C：拒绝预约（DECLINE_HANDOFF）提前返回路径默认不写、开启时为 UNDETERMINED', async () => {
    const issueId = 'issue-jtbd-decline';
    const issue = { issue_id: issueId, status: 'HANDOFF_OFFERED', topic_tags: ['CAREER'], handoff_offered: true, handoff_state: 'OFFERED' };
    const messages = [{ role: 'user' as const, content: '不找真人了', issueId }];

    const defaultResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId, issue, issues: [issue], messages,
    }), baseEnv);
    const defaultBody = await json(defaultResponse);
    expect(defaultResponse.status).toBe(200);
    expect(defaultBody.reply).toBe('可以，我们继续按你舒服的节奏聊。');
    expect(defaultBody.analysis).not.toHaveProperty('current_job');
    expect(fetchMock).not.toHaveBeenCalled();

    const shadowResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId, currentJobShadow: true, issue, issues: [issue], messages,
    }), baseEnv);
    const shadowBody = await json(shadowResponse);
    expect(shadowResponse.status).toBe(200);
    expect(shadowBody.reply).toBe('可以，我们继续按你舒服的节奏聊。');
    expect(shadowBody.analysis.current_job.current_job).toBe('UNDETERMINED');
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });

  it('JTBD-01 P1-C：回到旧 Issue 的歧义控制回复默认不写、开启时为 UNDETERMINED', async () => {
    const history = [
      { role: 'user' as const, content: '工作中和同事总吵架', issueId: 'issue-w1' },
      { role: 'user' as const, content: '我最近在求职', issueId: 'issue-w2' },
      { role: 'user' as const, content: '和伴侣关系很紧张', issueId: 'issue-c' },
      { role: 'user' as const, content: '回到之前工作的问题吧', issueId: 'issue-c' },
    ];
    const issue = { issue_id: 'issue-c', status: 'ACTIVE', topic_tags: ['INTIMACY'], handoff_offered: false, handoff_state: 'NOT_READY' };

    const defaultResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-c', issue, messages: history,
    }), baseEnv);
    const defaultBody = await json(defaultResponse);
    expect(defaultResponse.status).toBe(200);
    expect(defaultBody.reply).toContain('哪一件');
    expect(defaultBody.analysis).not.toHaveProperty('current_job');
    expect(fetchMock).not.toHaveBeenCalled();

    const shadowResponse = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: 'issue-c', currentJobShadow: true, issue, messages: history,
    }), baseEnv);
    const shadowBody = await json(shadowResponse);
    expect(shadowResponse.status).toBe(200);
    expect(shadowBody.reply).toContain('哪一件');
    expect(shadowBody.analysis.current_job.current_job).toBe('UNDETERMINED');
    expect(fetchMock).toHaveBeenCalledTimes(0);
  });
  it('D9-S4 Q06：显式未来视角请求把方法提示传给模型，但不暴露给客户端', async () => {
    let systemPrompt = '';
    fetchMock.mockImplementationOnce(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body || '{}')) as { messages?: Array<{ content?: string }> };
      systemPrompt = payload.messages?.[0]?.content || '';
      return deepSeekResponse('如果三年后的你回看今天，你觉得那时的自己可能会怎样理解现在？');
    });
    const issueId = 'issue-q06-future-view';
    const response = await handleApi(request('/api/chat', 'POST', {
      currentIssueId: issueId,
      issue: { issue_id: issueId, status: 'ACTIVE', topic_tags: [], handoff_offered: false, handoff_state: 'NOT_READY' },
      messages: [{ role: 'user', content: '如果三年后回头看今天，你会怎么看？', issueId }],
    }), baseEnv);
    const body = await json(response);
    expect(response.status).toBe(200);
    expect(body.analysis).toMatchObject({
      user_intent: 'WANTS_CLARITY',
      primary_response_strategy: 'REFRAME',
      no_more_questions: false,
    });
    expect(systemPrompt).toContain('"selected_method_hint":"MM_05_Q06_FUTURE_VIEW"');
    expect(body).not.toHaveProperty('selected_method_hint');
    expect(body.reply).toContain('三年后的你');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

});
