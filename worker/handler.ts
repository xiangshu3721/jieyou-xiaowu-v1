import { hasRequiredAppointmentFields, type AppointmentInput, type ChatMessage, type ConversationAnalysis } from '../src/shared.js';
import { analyzeConversation, buildConversationUnderstanding, deniedTopicsForText, emergencyReply, recentSafetyStatus, resetForAwaitingTopic, safetyClarificationReply } from '../server/rules.js';
import { annotateAnalysis, applyDeclinedHandoff, messagesForIssue, parseIssueContext, resolveCurrentIssue, userContextText, userMessagesForIssue } from '../server/issue.js';
import { fallbackReply, mergeAnalysis, naturalReply, normalizeUserReply, parseAssistantOutput, replyPartsForDisplay } from '../server/structured.js';
import { currentJobShadowFromAnalysis } from '../server/current-job.js';
import { modelGuidanceFor } from '../server/model-guidance.js';
import { deleteLearningSession, learningDashboard, recordLearningEvent, recordMentorFeedback, reviewConversation, runLearningInsights } from '../server/learning-service.js';
import { createCloudBaseLearningStore } from './learning-store.js';
import { FeishuOperationsStore, type BitablePage, type BitableRecord } from './feishu-operations-store.js';
import { createCloudBaseGrowthStore } from './growth-store.js';
import { ACTIVE_GAP_SECONDS, operationsRange, protectedAnalyticsHash, validAnalyticsIdentifier, validAnalyticsTimestamp, validAnalyticsTotal, validTopic, type OperationsStore } from '../server/operations-analytics.js';
import { clearGrowthWatch, deleteGrowthMemory, generateGrowthSnapshot, recordGrowthEvent, recordGrowthFeedback, recentGrowth, saveGrowthWatch } from '../server/growth-service.js';
import { promptMetadata, prompts } from './prompts.js';

export interface WorkerEnv {
  DEEPSEEK_API_KEY?: string;
  DEEPSEEK_MODEL?: string;
  DEEPSEEK_BASE_URL?: string;
  // DeepSeek enables thinking by default when the request omits this field.
  // Keep the production default unchanged; staging can explicitly opt out.
  DEEPSEEK_THINKING?: string;
  FEISHU_APP_ID?: string;
  FEISHU_APP_SECRET?: string;
  FEISHU_APP_TOKEN?: string;
  FEISHU_TABLE_ID?: string;
  FEISHU_BASE_URL?: string;
  APPOINTMENT_INCLUDE_METADATA?: string;
  APPOINTMENT_SOURCE_ENVIRONMENT?: string;
  PROMPT_VERSION?: string;
  DEV_TOKEN?: string;
  CLOUDBASE_APIKEY?: string;
  CLOUDBASE_ENV_ID?: string;
  CLOUDBASE_API_ENDPOINT?: string;
  GROWTH_TABLE_PREFIX?: string;
  GROWTH_ENABLED?: string;
  LEARNING_ENABLED?: string;
  OPERATIONS_ENABLED?: string;
  OPERATIONS_API_TOKEN?: string;
  OPERATIONS_HASH_SECRET?: string;
  OPERATIONS_FEISHU_TABLE_ID?: string;
  DB?: D1Database;
}

interface StoredAppointmentState {
  requestId: string;
  status: 'processing' | 'submitted' | 'failed';
  recordId?: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
}

class ExternalServiceError extends Error {
  constructor(message: string, public readonly code: 'DEEPSEEK_UNAVAILABLE' | 'FEISHU_UNAVAILABLE', public readonly remoteCode?: number) {
    super(message);
    this.name = 'ExternalServiceError';
  }
}

const jsonHeaders = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};
const productionOrigin = 'https://xiangshu3721.github.io';

const requestCounts = new Map<string, { count: number; resetAt: number }>();
let feishuTokenCache: { token: string; expiresAt: number } | null = null;
let learningStoreCache: { key: string; store: ReturnType<typeof createCloudBaseLearningStore> } | null = null;
let growthStoreCache: { key: string; store: ReturnType<typeof createCloudBaseGrowthStore> } | null = null;
let operationsStoreCache: { key: string; store: OperationsStore | null } | null = null;

function json(status: number, body: unknown, request?: Request) {
  const corsHeaders: Record<string, string> = request?.headers.get('Origin') === productionOrigin
    ? { 'Access-Control-Allow-Origin': productionOrigin }
    : {};
  return new Response(status === 204 ? null : JSON.stringify(body), {
    status,
    headers: {
      ...jsonHeaders,
      ...corsHeaders,
      'Access-Control-Allow-Headers': 'Content-Type, X-Dev-Token',
      'Access-Control-Allow-Methods': 'DELETE, GET, POST, OPTIONS',
    },
  });
}

function stringValue(value: unknown, max = 4_000) {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function messagesValue(value: unknown, preserveIssueHistory = false): ChatMessage[] {
  if (!Array.isArray(value)) return [];
  const valid = value.filter((item): item is ChatMessage => Boolean(item && typeof item === 'object'
    && ((item as ChatMessage).role === 'user' || (item as ChatMessage).role === 'assistant')
    && typeof (item as ChatMessage).content === 'string'));
  let selected: ChatMessage[];
  if (!preserveIssueHistory) {
    selected = valid.slice(-40);
  } else {
    // Keep a bounded sample of each old Issue even when many newer chat turns
    // push it out of the global last-40 window. Keep the first two facts and
    // the latest 18 exchanges per Issue, plus the latest 40 messages overall.
    const keep = new Set<number>();
    const byIssue = new Map<string, number[]>();
    valid.forEach((item, index) => {
      const key = item.issueId || 'issue-legacy';
      const indices = byIssue.get(key) || [];
      indices.push(index);
      byIssue.set(key, indices);
    });
    for (const indices of byIssue.values()) {
      for (const index of [...indices.slice(0, 2), ...indices.slice(-18)]) keep.add(index);
    }
    for (let index = Math.max(0, valid.length - 40); index < valid.length; index++) keep.add(index);
    // A single request is already capped at 1.5 MB; bound retained chat rows too.
    selected = [...keep].sort((a, b) => a - b).slice(-400).map((index) => valid[index]);
  }
  return selected.map((item) => ({
    role: item.role, content: item.content.slice(0, 4_000),
    id: typeof item.id === 'string' ? item.id.slice(0, 120) : undefined,
    issueId: typeof item.issueId === 'string' ? item.issueId.slice(0, 120) : undefined,
    createdAt: typeof item.createdAt === 'string' ? item.createdAt.slice(0, 40) : undefined,
  }));
}

function conversationText(messages: ChatMessage[]) {
  return messages.map((message) => `${message.role === 'user' ? '用户' : 'AI'}：${message.content}`).join('\n').slice(-18_000);
}

function safetyGateFor(body: Record<string, unknown>) {
  const messages = messagesValue(body.messages);
  const currentIssueId = typeof body.currentIssueId === 'string' && body.currentIssueId.trim() ? body.currentIssueId.trim() : '';
  const scopedMessages = currentIssueId ? messagesForIssue(messages, currentIssueId) : messages;
  const safetyStatus = recentSafetyStatus(scopedMessages);
  return {
    allowed: safetyStatus === 'NO_SIGNAL_DETECTED',
    safety_status: safetyStatus,
    reply: safetyStatus === 'URGENT' ? emergencyReply : safetyStatus === 'NEEDS_CLARIFICATION' ? safetyClarificationReply : null,
  };
}

async function readBody(request: Request) {
  const bodyText = await request.text();
  if (new TextEncoder().encode(bodyText).byteLength > 1_500_000) throw new Error('请求体过大');
  try {
    return JSON.parse(bodyText || '{}') as Record<string, unknown>;
  } catch {
    throw new Error('请求格式不正确');
  }
}

function timeoutSignal(milliseconds: number) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), milliseconds);
  return { signal: controller.signal, clear: () => clearTimeout(timeout) };
}

function apiConfig(env: WorkerEnv) {
  return {
    deepseek: {
      apiKey: env.DEEPSEEK_API_KEY || '',
      model: env.DEEPSEEK_MODEL || 'deepseek-chat',
      baseUrl: env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com',
      thinkingDisabled: env.DEEPSEEK_THINKING === 'false',
    },
    feishu: {
      appId: env.FEISHU_APP_ID || '',
      appSecret: env.FEISHU_APP_SECRET || '',
      appToken: env.FEISHU_APP_TOKEN || '',
      tableId: env.FEISHU_TABLE_ID || '',
      baseUrl: env.FEISHU_BASE_URL || 'https://open.feishu.cn',
    },
  };
}

function configurationStatus(env: WorkerEnv) {
  const config = apiConfig(env);
  return {
    deepseekConfigured: Boolean(config.deepseek.apiKey),
    feishuConfigured: Boolean(config.feishu.appId && config.feishu.appSecret && config.feishu.appToken && config.feishu.tableId),
    d1Configured: Boolean(env.DB),
    learningConfigured: env.LEARNING_ENABLED !== 'false' && Boolean(env.CLOUDBASE_APIKEY && env.CLOUDBASE_ENV_ID),
    growthConfigured: env.GROWTH_ENABLED !== 'false' && Boolean(env.CLOUDBASE_APIKEY && env.CLOUDBASE_ENV_ID),
    operationsConfigured: env.OPERATIONS_ENABLED === 'true' && Boolean(config.feishu.appId && config.feishu.appSecret && config.feishu.appToken && env.OPERATIONS_FEISHU_TABLE_ID && env.OPERATIONS_API_TOKEN && env.OPERATIONS_HASH_SECRET),
    devConfigured: Boolean(env.DEV_TOKEN),
  };
}

function learningStoreFor(env: WorkerEnv) {
  if (env.LEARNING_ENABLED === 'false') return null;
  const key = `${env.CLOUDBASE_ENV_ID || ''}:${env.CLOUDBASE_APIKEY || ''}`;
  if (learningStoreCache?.key === key) return learningStoreCache.store;
  const store = createCloudBaseLearningStore(env);
  learningStoreCache = { key, store };
  return store;
}

function growthStoreFor(env: WorkerEnv) {
  if (env.GROWTH_ENABLED === 'false') return null;
  const key = `${env.CLOUDBASE_ENV_ID || ''}:${env.CLOUDBASE_APIKEY || ''}:${env.GROWTH_TABLE_PREFIX || ''}`;
  if (growthStoreCache?.key === key) return growthStoreCache.store;
  const store = createCloudBaseGrowthStore(env);
  growthStoreCache = { key, store };
  return store;
}

function operationsStoreFor(env: WorkerEnv) {
  if (env.OPERATIONS_ENABLED !== 'true') return null;
  const config = apiConfig(env).feishu;
  const tableId = env.OPERATIONS_FEISHU_TABLE_ID?.trim();
  if (!config.appId || !config.appSecret || !config.appToken || !tableId) return null;
  const key = `${config.appId}:${config.appToken}:${tableId}:${config.baseUrl}`;
  if (operationsStoreCache?.key === key) return operationsStoreCache.store;
  const store = new FeishuOperationsStore({
    listRecords: (input) => listFeishuRecords(env, tableId, input),
    createRecord: (input) => createFeishuRecord(env, tableId, input.fields, input.clientToken),
    updateRecord: (input) => updateFeishuRecord(env, tableId, input.recordId, input.fields),
  });
  operationsStoreCache = { key, store };
  return store;
}

function isOperationsAuthorized(request: Request, env: WorkerEnv) {
  return Boolean(env.OPERATIONS_API_TOKEN && request.headers.get('Authorization') === `Bearer ${env.OPERATIONS_API_TOKEN}`);
}

function analyticsIdentity(body: Record<string, unknown>) {
  const value = body.operationsAnalytics;
  if (!value || typeof value !== 'object') return null;
  const input = value as Record<string, unknown>;
  return validAnalyticsIdentifier(input.visitorId) && validAnalyticsIdentifier(input.sessionId)
    ? { visitorId: input.visitorId, sessionId: input.sessionId, eventId: validAnalyticsIdentifier(input.eventId) ? input.eventId : null }
    : null;
}

function analyticsCheckpoint(body: Record<string, unknown>) {
  const identity = analyticsIdentity(body);
  const input = body.operationsAnalytics as Record<string, unknown> | undefined;
  if (!identity || !input || !validAnalyticsTimestamp(input.visitorFirstChatAt) || !validAnalyticsTimestamp(input.firstChatAt) || !validAnalyticsTimestamp(input.lastInteractionAt)
    || !validAnalyticsTotal(input.effectiveTurns, 10_000) || !validAnalyticsTotal(input.effectiveSeconds, 10_000 * ACTIVE_GAP_SECONDS)
    || Number(input.effectiveSeconds) > Number(input.effectiveTurns) * ACTIVE_GAP_SECONDS) return null;
  if (Date.parse(String(input.visitorFirstChatAt)) > Date.parse(String(input.firstChatAt)) || Date.parse(String(input.firstChatAt)) > Date.parse(String(input.lastInteractionAt))) return null;
  return {
    ...identity,
    visitorFirstChatAt: String(input.visitorFirstChatAt), firstChatAt: String(input.firstChatAt), lastInteractionAt: String(input.lastInteractionAt),
    effectiveTurns: Number(input.effectiveTurns), effectiveSeconds: Number(input.effectiveSeconds),
    primaryTopic: validTopic(input.primaryTopic) ? input.primaryTopic : null,
  };
}

async function recordOperationsCheckpoint(env: WorkerEnv, body: Record<string, unknown>) {
  const store = operationsStoreFor(env); const checkpoint = analyticsCheckpoint(body);
  if (!store || !checkpoint || !env.OPERATIONS_HASH_SECRET) return false;
  const visitorHash = await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `visitor:${checkpoint.visitorId}`);
  const sessionHash = await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `session:${checkpoint.sessionId}`);
  await store.recordChatSession({
    record_key: await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `session-record:${checkpoint.sessionId}`),
    visitor_hash: visitorHash, session_hash: sessionHash,
    visitor_first_chat_at: checkpoint.visitorFirstChatAt,
    first_chat_at: checkpoint.firstChatAt,
    last_interaction_at: checkpoint.lastInteractionAt,
    effective_turns: checkpoint.effectiveTurns, effective_seconds: checkpoint.effectiveSeconds,
    primary_topic: checkpoint.primaryTopic,
  });
  return true;
}

async function bookingReceipt(env: WorkerEnv, body: Record<string, unknown>, requestId: string) {
  const identity = analyticsIdentity(body);
  if (!operationsStoreFor(env) || !identity || !env.OPERATIONS_HASH_SECRET) return undefined;
  return protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `booking-receipt:${requestId}:${identity.visitorId}:${identity.sessionId}`);
}

async function recordOperationsBooking(env: WorkerEnv, body: Record<string, unknown>, requestId: string, receipt: string) {
  const store = operationsStoreFor(env); const identity = analyticsIdentity(body);
  if (!store || !identity || !env.OPERATIONS_HASH_SECRET) return false;
  const expected = await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `booking-receipt:${requestId}:${identity.visitorId}:${identity.sessionId}`);
  if (receipt !== expected) return false;
  await store.recordBookingSuccess({
    booking_hash: await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `booking:${requestId}`),
    visitor_hash: await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `visitor:${identity.visitorId}`),
    session_hash: await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `session:${identity.sessionId}`),
    occurred_at: new Date().toISOString(),
  });
  return true;
}

function clientKey(request: Request) {
  return request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For')?.split(',')[0]?.trim() || 'anonymous';
}

function rateLimit(request: Request, pathname: string) {
  if (!['/api/chat', '/api/safety-gate', '/api/booking-summary', '/api/appointments', '/api/learning/events', '/api/learning/review', '/api/growth/events', '/api/growth/generate'].includes(pathname)) return null;
  const key = `${clientKey(request)}:${pathname}`;
  const now = Date.now();
  const current = requestCounts.get(key);
  if (!current || current.resetAt <= now) {
    requestCounts.set(key, { count: 1, resetAt: now + 10 * 60_000 });
    return null;
  }
  current.count += 1;
  if (current.count > 30) return json(429, { error: '请求过于频繁，请稍后再试', code: 'RATE_LIMITED' }, request);
  return null;
}

interface DeepSeekCompletion {
  content: string;
  model: string | null;
  finishReason: string | null;
}

type ChatDiagnosticCode = 'MODEL_SUCCESS' | 'MODEL_EMPTY' | 'MODEL_PLAIN_TEXT_ACCEPTED' | 'MODEL_PARSE_FAILED' | 'MODEL_OUTPUT_TRUNCATED' | 'MODEL_REPLY_REJECTED' | 'FALLBACK_USED';

interface DeepSeekCompletionOptions {
  maxTokens?: number;
}

async function callDeepSeekCompletion(env: WorkerEnv, messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>, temperature = 0.4, options: DeepSeekCompletionOptions = {}): Promise<DeepSeekCompletion> {
  const config = apiConfig(env).deepseek;
  if (!config.apiKey) throw new ExternalServiceError('DeepSeek 尚未配置', 'DEEPSEEK_UNAVAILABLE');
  const timeout = timeoutSignal(35_000);
  try {
    const response = await fetch(`${config.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
      body: JSON.stringify({
        model: config.model,
        messages,
        temperature,
        stream: false,
        ...(config.thinkingDisabled ? { thinking: { type: 'disabled' } } : {}),
        ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      }),
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as {
      model?: string;
      choices?: Array<{ finish_reason?: string | null; message?: { content?: string | null } }>;
      error?: { message?: string };
    } | null;
    if (!response.ok) throw new ExternalServiceError(payload?.error?.message || `DeepSeek HTTP ${response.status}`, 'DEEPSEEK_UNAVAILABLE');
    const choice = payload?.choices?.[0];
    return {
      content: choice?.message?.content?.trim() || '',
      model: typeof payload?.model === 'string' ? payload.model : null,
      finishReason: typeof choice?.finish_reason === 'string' ? choice.finish_reason : null,
    };
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : 'DeepSeek 请求失败', 'DEEPSEEK_UNAVAILABLE');
  } finally {
    timeout.clear();
  }
}

async function callDeepSeek(env: WorkerEnv, messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>, temperature = 0.4) {
  const completion = await callDeepSeekCompletion(env, messages, temperature);
  if (!completion.content) throw new ExternalServiceError('DeepSeek 返回内容为空', 'DEEPSEEK_UNAVAILABLE');
  return completion.content;
}

function assertFeishuConfigured(env: WorkerEnv) {
  const config = apiConfig(env).feishu;
  if (!config.appId || !config.appSecret || !config.appToken || !config.tableId) throw new ExternalServiceError('飞书多维表格尚未配置', 'FEISHU_UNAVAILABLE');
  return config;
}

async function getTenantToken(env: WorkerEnv) {
  const config = assertFeishuConfigured(env);
  if (feishuTokenCache && feishuTokenCache.expiresAt > Date.now() + 60_000) return feishuTokenCache.token;
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/auth/v3/tenant_access_token/internal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ app_id: config.appId, app_secret: config.appSecret }),
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as { code?: number; msg?: string; tenant_access_token?: string; expire?: number } | null;
    if (!response.ok || payload?.code || !payload?.tenant_access_token) throw new ExternalServiceError(payload?.msg || `飞书鉴权失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE');
    feishuTokenCache = { token: payload.tenant_access_token, expiresAt: Date.now() + (payload.expire || 7_200) * 1000 };
    return feishuTokenCache.token;
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : '飞书鉴权失败', 'FEISHU_UNAVAILABLE');
  } finally {
    timeout.clear();
  }
}

async function listFeishuRecords(env: WorkerEnv, tableId: string, input: { filter: string; pageToken?: string; pageSize: number }): Promise<BitablePage> {
  const config = assertFeishuConfigured(env); const token = await getTenantToken(env);
  const query = new URLSearchParams({ filter: input.filter, page_size: String(input.pageSize) });
  if (input.pageToken) query.set('page_token', input.pageToken);
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${tableId}/records?${query}`, { headers: { Authorization: `Bearer ${token}` }, signal: timeout.signal });
    const payload = await response.json().catch(() => null) as { code?: number; msg?: string; data?: { items?: Array<{ record_id?: string; id?: string; fields?: Record<string, unknown> }>; has_more?: boolean; page_token?: string } } | null;
    if (!response.ok || payload?.code) throw new ExternalServiceError(payload?.msg || `飞书查询失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE', payload?.code);
    return {
      items: (payload?.data?.items || []).flatMap((item): BitableRecord[] => {
        const recordId = item.record_id || item.id;
        return recordId ? [{ recordId, fields: item.fields || {} }] : [];
      }),
      hasMore: payload?.data?.has_more === true,
      pageToken: payload?.data?.page_token,
    };
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : '飞书查询失败', 'FEISHU_UNAVAILABLE');
  } finally { timeout.clear(); }
}

async function createFeishuRecord(env: WorkerEnv, tableId: string, fields: Record<string, unknown>, clientToken: string): Promise<BitableRecord> {
  const config = assertFeishuConfigured(env); const token = await getTenantToken(env);
  const run = async () => {
    const timeout = timeoutSignal(20_000);
    try {
      const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${tableId}/records?client_token=${encodeURIComponent(clientToken)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ fields }), signal: timeout.signal,
      });
      const payload = await response.json().catch(() => null) as { code?: number; msg?: string; data?: { record?: { record_id?: string; id?: string; fields?: Record<string, unknown> } } } | null;
      const record = payload?.data?.record; const recordId = record?.record_id || record?.id;
      if (!response.ok || payload?.code || !recordId) throw new ExternalServiceError(payload?.msg || `飞书写入失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE', payload?.code);
      return { recordId, fields: record?.fields || fields };
    } finally { timeout.clear(); }
  };
  try { return await run(); }
  catch (error) {
    if (error instanceof ExternalServiceError && error.remoteCode === 1254291) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      return run();
    }
    throw error;
  }
}

async function updateFeishuRecord(env: WorkerEnv, tableId: string, recordId: string, fields: Record<string, unknown>) {
  const config = assertFeishuConfigured(env); const token = await getTenantToken(env);
  const run = async () => {
    const timeout = timeoutSignal(20_000);
    try {
      const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${tableId}/records/${encodeURIComponent(recordId)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ fields }), signal: timeout.signal,
      });
      const payload = await response.json().catch(() => null) as { code?: number; msg?: string } | null;
      if (!response.ok || payload?.code) throw new ExternalServiceError(payload?.msg || `飞书更新失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE', payload?.code);
    } finally { timeout.clear(); }
  };
  try { await run(); }
  catch (error) {
    if (error instanceof ExternalServiceError && error.remoteCode === 1254291) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      await run();
      return;
    }
    throw error;
  }
}

function fieldsFor(input: AppointmentInput) {
  const fields: Record<string, string> = {
    预约ID: input.requestId,
    客户昵称: input.nickname,
    联系方式: input.contact,
    当前困扰: input.concern,
    预约时间: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' '),
    处理状态: '待分配',
  };
  if (input.desiredHelp) fields['希望获得什么帮助'] = input.desiredHelp;
  return fields;
}

async function createFeishuAppointment(env: WorkerEnv, input: AppointmentInput) {
  const config = assertFeishuConfigured(env);
  const token = await getTenantToken(env);
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ fields: fieldsFor(input) }),
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as { code?: number; msg?: string; data?: { record?: { record_id?: string } } } | null;
    if (!response.ok || payload?.code || !payload?.data?.record?.record_id) throw new ExternalServiceError(payload?.msg || `飞书写入失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE');
    return payload.data.record.record_id;
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : '飞书写入失败', 'FEISHU_UNAVAILABLE');
  } finally {
    timeout.clear();
  }
}

function recordRequestId(record: { record_id?: string; id?: string; fields?: Record<string, unknown> }) {
  const value = record.fields?.['预约ID'];
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) return '';
  return value.map((part) => {
    if (typeof part === 'string') return part;
    if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') return (part as { text: string }).text;
    return '';
  }).join('').trim();
}

async function findFeishuAppointmentByRequestId(env: WorkerEnv, requestId: string) {
  const config = assertFeishuConfigured(env);
  const token = await getTenantToken(env);
  const escapedRequestId = requestId.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const filter = `CurrentValue.[预约ID]="${escapedRequestId}"`;
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records?filter=${encodeURIComponent(filter)}&page_size=10`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as {
      code?: number;
      msg?: string;
      data?: { items?: Array<{ record_id?: string; id?: string; fields?: Record<string, unknown> }> };
    } | null;
    if (!response.ok || payload?.code) throw new ExternalServiceError(payload?.msg || `飞书查询失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE');
    const record = (payload?.data?.items || []).find((item) => recordRequestId(item) === requestId);
    if (!record) return null;
    const recordId = record.record_id || record.id;
    return recordId ? { recordId } : null;
  } catch (error) {
    if (error instanceof ExternalServiceError) throw error;
    throw new ExternalServiceError(error instanceof Error ? error.message : '飞书查询失败', 'FEISHU_UNAVAILABLE');
  } finally {
    timeout.clear();
  }
}

async function getFeishuAppointment(env: WorkerEnv, recordId: string) {
  const config = assertFeishuConfigured(env);
  const token = await getTenantToken(env);
  const timeout = timeoutSignal(20_000);
  try {
    const response = await fetch(`${config.baseUrl}/open-apis/bitable/v1/apps/${config.appToken}/tables/${config.tableId}/records/${encodeURIComponent(recordId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: timeout.signal,
    });
    const payload = await response.json().catch(() => null) as { code?: number; msg?: string; data?: { record?: { fields?: Record<string, unknown> } } } | null;
    if (!response.ok || payload?.code || !payload?.data?.record) throw new ExternalServiceError(payload?.msg || `飞书查询失败 HTTP ${response.status}`, 'FEISHU_UNAVAILABLE');
    const fields = payload.data.record.fields || {};
    const text = (key: string) => typeof fields[key] === 'string' ? fields[key] as string : undefined;
    return { status: text('处理状态'), assignedMentor: text('当前导师'), result: text('接待结果、最近跟进时间、备注') };
  } finally {
    timeout.clear();
  }
}

async function getAppointmentState(db: D1Database, requestId: string) {
  return await db.prepare('SELECT request_id as requestId, status, record_id as recordId, created_at as createdAt, updated_at as updatedAt, error FROM appointment_states WHERE request_id = ?').bind(requestId).first<StoredAppointmentState>();
}

async function saveAppointmentState(db: D1Database, state: StoredAppointmentState) {
  await db.prepare('UPDATE appointment_states SET status = ?, record_id = ?, created_at = ?, updated_at = ?, error = ? WHERE request_id = ?')
    .bind(state.status, state.recordId || null, state.createdAt, state.updatedAt, state.error || null, state.requestId)
    .run();
}

async function claimAppointment(db: D1Database, requestId: string) {
  const existing = await getAppointmentState(db, requestId);
  if (existing?.status === 'submitted' && existing.recordId) return { state: existing, claimed: false };
  if (existing?.status === 'processing') return { state: existing, claimed: false };
  const now = new Date().toISOString();
  if (existing?.status === 'failed') {
    const retry = await db.prepare("UPDATE appointment_states SET status = 'processing', record_id = NULL, updated_at = ?, error = NULL WHERE request_id = ? AND status = 'failed'").bind(now, requestId).run();
    if (retry.meta.changes === 1) return { state: { requestId, status: 'processing' as const, createdAt: existing.createdAt, updatedAt: now }, claimed: true };
    const latest = await getAppointmentState(db, requestId);
    return { state: latest || existing, claimed: false };
  }
  const inserted = await db.prepare("INSERT OR IGNORE INTO appointment_states (request_id, status, created_at, updated_at) VALUES (?, 'processing', ?, ?)").bind(requestId, now, now).run();
  const state = await getAppointmentState(db, requestId);
  return { state: state || { requestId, status: 'processing' as const, createdAt: now, updatedAt: now }, claimed: inserted.meta.changes === 1 };
}

function isDevAuthorized(request: Request, env: WorkerEnv) {
  return Boolean(env.DEV_TOKEN && request.headers.get('X-Dev-Token') === env.DEV_TOKEN);
}

/**
 * JTBD-01 影子模式：集中、无副作用地按需为 HTTP 200 /api/chat 响应附加 current_job。
 * 仅在 enabled 时写入 analysis.current_job，绝不触碰 reply / reply_parts / routing /
 * CTA / safety / Fallback；默认（未开启开关）原样返回，JSON 契约完全不变。
 * `responseBody.analysis` 与传入的 `analysis` 是同一对象引用，写入即反映到响应体。
 */
function attachCurrentJobShadow(
  responseBody: Record<string, unknown>,
  analysis: ConversationAnalysis,
  enabled: boolean,
  analysisMessages: ChatMessage[],
  latestUserMessage: string,
): Record<string, unknown> {
  if (!enabled) return responseBody;
  analysis.current_job = currentJobShadowFromAnalysis(
    analysis,
    latestUserMessage,
    analysisMessages.filter((message) => message.role === 'user').map((message) => message.content),
  );
  return responseBody;
}

async function confirmedAppointmentBody(env: WorkerEnv, body: Record<string, unknown>, input: AppointmentInput, recordId: string, idempotent = false) {
  const receipt = await bookingReceipt(env, body, input.requestId);
  return {
    ok: true, requestId: input.requestId, recordId, bookingCaseId: input.bookingCaseId || input.requestId, status: 'submitted',
    ...(idempotent ? { idempotent: true } : {}),
    ...(receipt ? { operationsBookingReceipt: receipt } : {}),
  };
}

export async function handleApi(request: Request, env: WorkerEnv) {
  const url = new URL(request.url);
  if (request.method === 'OPTIONS') return json(204, {}, request);
  const limited = rateLimit(request, url.pathname);
  if (limited) return limited;

  if (request.method === 'GET' && url.pathname === '/api/health') {
    return json(200, { ok: true, service: 'jieyou-xiaowu-v1', promptVersion: env.PROMPT_VERSION || 'v1.9.0', ...configurationStatus(env) }, request);
  }

  if (request.method === 'GET' && url.pathname === '/api/dev/rules') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要 /dev 调试口令' }, request);
    return json(200, { promptMetadata: { ...promptMetadata, version: env.PROMPT_VERSION || 'v1.9.0' }, promptTexts: prompts, ...configurationStatus(env) }, request);
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/events') {
    const body = await readBody(request);
    const result = await recordLearningEvent(body, learningStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/review') {
    const body = await readBody(request);
    const result = await reviewConversation(body, learningStoreFor(env), (messages, temperature) => callDeepSeek(env, messages, temperature), prompts.reviewer);
    return json(result.status, result.body, request);
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/session/delete') {
    const body = await readBody(request);
    const result = await deleteLearningSession(body, learningStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'GET' && url.pathname === '/api/learning/dashboard') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要 /dev 调试口令' }, request);
    const result = await learningDashboard(learningStoreFor(env), env.PROMPT_VERSION || 'v1.9.0');
    return json(result.status, result.body, request);
  }

  if (request.method === 'GET' && url.pathname === '/api/admin/operations/overview') {
    if (!isOperationsAuthorized(request, env)) return json(401, { error: '需要运营统计访问令牌' }, request);
    const rangeValue = url.searchParams.get('range');
    if (rangeValue !== null && !['today', '7d', '30d'].includes(rangeValue)) return json(400, { error: '统计范围仅支持 today、7d 或 30d' }, request);
    const store = operationsStoreFor(env);
    if (!store || !env.OPERATIONS_HASH_SECRET) return json(503, { error: '运营统计存储尚未配置', code: 'OPERATIONS_STORE_UNAVAILABLE' }, request);
    try { return json(200, await store.overview(operationsRange(rangeValue)), request); }
    catch { return json(500, { error: '运营统计暂时不可用', code: 'OPERATIONS_OVERVIEW_UNAVAILABLE' }, request); }
  }

  if (request.method === 'POST' && url.pathname === '/api/operations/checkpoint') {
    if (env.OPERATIONS_ENABLED !== 'true') return new Response(null, { status: 204 });
    try {
      const stored = await recordOperationsCheckpoint(env, await readBody(request));
      return stored ? new Response(null, { status: 204 }) : json(400, { error: '运营统计事件格式不正确', code: 'OPERATIONS_EVENT_INVALID' }, request);
    } catch {
      return json(503, { error: '运营统计暂时不可用', code: 'OPERATIONS_STORE_UNAVAILABLE' }, request);
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/operations/booking-success') {
    if (env.OPERATIONS_ENABLED !== 'true') return new Response(null, { status: 204 });
    try {
      const body = await readBody(request); const requestId = stringValue(body.requestId, 80); const receipt = stringValue(body.receipt, 200);
      const stored = requestId && receipt ? await recordOperationsBooking(env, body, requestId, receipt) : false;
      return stored ? new Response(null, { status: 204 }) : json(400, { error: '运营统计事件格式不正确', code: 'OPERATIONS_EVENT_INVALID' }, request);
    } catch {
      return json(503, { error: '运营统计暂时不可用', code: 'OPERATIONS_STORE_UNAVAILABLE' }, request);
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/insights/run') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要 /dev 调试口令' }, request);
    const result = await runLearningInsights(learningStoreFor(env), env.PROMPT_VERSION || 'v1.9.0');
    return json(result.status, result.body, request);
  }

  if (request.method === 'POST' && url.pathname === '/api/learning/mentor-feedback') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要 /dev 调试口令' }, request);
    const body = await readBody(request);
    const result = await recordMentorFeedback(body, learningStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'POST' && url.pathname === '/api/growth/events') {
    const body = await readBody(request);
    const result = await recordGrowthEvent(body, growthStoreFor(env), (messages, temperature) => callDeepSeek(env, messages, temperature), prompts.growthEvent);
    return json(result.status, result.body, request);
  }

  if (request.method === 'GET' && url.pathname === '/api/growth/recent') {
    const result = await recentGrowth({ growthId: url.searchParams.get('growthId') || '', consent: url.searchParams.get('consent') === 'true' }, growthStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'GET' && url.pathname === '/api/growth/admin') {
    if (!isDevAuthorized(request, env)) return json(401, { error: '需要内部调试口令' }, request);
    const result = await recentGrowth({ growthId: url.searchParams.get('growthId') || '', consent: true }, growthStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'POST' && url.pathname === '/api/growth/generate') {
    const body = await readBody(request);
    const result = await generateGrowthSnapshot(body, growthStoreFor(env), (messages, temperature) => callDeepSeek(env, messages, temperature), prompts.growthInsight);
    return json(result.status, result.body, request);
  }

  const growthFeedbackMatch = url.pathname.match(/^\/api\/growth\/insights\/([^/]+)\/feedback$/);
  if (request.method === 'POST' && growthFeedbackMatch) {
    const body = await readBody(request);
    const result = await recordGrowthFeedback({ ...body, snapshotId: body.snapshotId || decodeURIComponent(growthFeedbackMatch[1]) }, growthStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'POST' && url.pathname === '/api/growth/watch') {
    const body = await readBody(request);
    const result = await saveGrowthWatch(body, growthStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'GET' && url.pathname === '/api/growth/watch/active') {
    const result = await recentGrowth({ growthId: url.searchParams.get('growthId') || '', consent: url.searchParams.get('consent') === 'true' }, growthStoreFor(env));
    if (result.status !== 200) return json(result.status, result.body, request);
    return json(200, { ok: true, watch: (result.body as { watch?: unknown }).watch || null }, request);
  }

  if (request.method === 'DELETE' && url.pathname === '/api/growth/watch') {
    const body = await readBody(request);
    const result = await clearGrowthWatch(body, growthStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'DELETE' && url.pathname === '/api/growth/memory') {
    const body = await readBody(request);
    const result = await deleteGrowthMemory(body, growthStoreFor(env));
    return json(result.status, result.body, request);
  }

  if (request.method === 'POST' && url.pathname === '/api/safety-gate') {
    const body = await readBody(request);
    return json(200, safetyGateFor(body), request);
  }

  if (request.method === 'POST' && url.pathname === '/api/chat') {
    try {
      const body = await readBody(request);
      const messages = messagesValue(body.messages, true);
      const latestText = messages.filter((item) => item.role === 'user').at(-1)?.content || '';
      if (!messages.length || !latestText) return json(400, { error: '请先输入你想聊的内容' }, request);
      const requestedIssueId = typeof body.currentIssueId === 'string' && body.currentIssueId.trim() ? body.currentIssueId.trim() : undefined;
      const issueContext = parseIssueContext(body.issue, requestedIssueId || 'issue-current');
      const knownIssues = Array.isArray(body.issues)
        ? body.issues.filter((item: unknown) => item && typeof item === 'object' && typeof (item as Record<string, unknown>).issue_id === 'string')
          .slice(0, 50).map((item: unknown) => parseIssueContext(item))
        : [];
      const issueMessages = messagesForIssue(messages, issueContext.issue_id);
      const safetyStatus = recentSafetyStatus(issueMessages);
      const currentUserMessages = userMessagesForIssue(messages, issueContext.issue_id);
      const previousUserMessages = issueContext.status === 'AWAITING_TOPIC' ? [] : currentUserMessages.slice(0, -1);
      const resolution = resolveCurrentIssue({
        message: latestText,
        currentIssueId: issueContext.issue_id,
        currentIssue: issueContext,
        previousMessages: previousUserMessages,
        allPreviousMessages: messages.slice(0, -1),
        knownIssues,
        previousTopics: issueContext.topic_tags,
        safetyDetected: safetyStatus !== 'NO_SIGNAL_DETECTED',
      });
      const resuming = resolution.issue_action === 'RESUME_PREVIOUS';
      const targetIssue = resuming
        ? knownIssues.find((issue) => issue.issue_id === resolution.current_issue_id)
          || parseIssueContext({ issue_id: resolution.current_issue_id })
        : issueContext;
      const analysisMessages = resuming
        ? [...messagesForIssue(messages.slice(0, -1), resolution.current_issue_id),
          { role: 'user' as const, content: latestText, issueId: resolution.current_issue_id }]
        : resolution.issue_action === 'CREATE_NEW'
        ? (resolution.awaiting_topic ? [] : [{ role: 'user' as const, content: latestText }])
        : issueContext.status === 'AWAITING_TOPIC'
          ? [{ role: 'user' as const, content: latestText }]
          : issueMessages;
      const contextText = userContextText(analysisMessages.slice(0, -1));
      // D11.8: 规则引擎的 contextText 只包含用户消息；单独传入紧邻的 AI 回复，
      // 才能让“然后呢”准确进入 CONTINUE，同时不污染事实、风险和 Issue 判定。
      const precedingTurn = analysisMessages.at(-2);
      const precedingAssistantReply = precedingTurn?.role === 'assistant' ? precedingTurn.content : null;
      const activeSafetyStatus = resuming ? recentSafetyStatus(analysisMessages) : safetyStatus;
      const userTurnCount = resuming
        ? Math.max(targetIssue.user_turn_count ?? 0, analysisMessages.filter((message) => message.role === 'user').length - 1) + 1
        : resolution.awaiting_topic
        ? 0
        : resolution.issue_action === 'CREATE_NEW' || issueContext.status === 'AWAITING_TOPIC'
          ? 1
          : Math.max(1, currentUserMessages.length);
      const issueTopicTags = resolution.issue_action === 'CREATE_NEW' ? [] : targetIssue.topic_tags;
      const understanding = buildConversationUnderstanding(analysisMessages, issueTopicTags);
      const rawBaseline = analyzeConversation(latestText, contextText, {
        issueId: resolution.current_issue_id,
        // JTBD-03/04 收尾阻断 1：PAUSED/CLOSED 后用户继续同话题 → 恢复 ACTIVE
        // JTBD-03/04 收尾阻断 3：CLOSED 仅对明确延续意图恢复，纯致谢/收尾不重开
        issueStatus: resolution.awaiting_topic ? 'AWAITING_TOPIC' : resolution.issue_action === 'CREATE_NEW' || targetIssue.status === 'AWAITING_TOPIC' ? 'ACTIVE' : (resuming || (resolution.issue_action === 'CONTINUE_CURRENT' && targetIssue.status === 'PAUSED') || (resolution.issue_action === 'CONTINUE_CURRENT' && targetIssue.status === 'CLOSED' && (resolution.control_intent === 'CONTINUE_CURRENT_TOPIC' || resolution.control_intent === 'ACCEPT_HANDOFF'))) ? 'ACTIVE' : targetIssue.status,
        userTurnCount,
        handoffOffered: resolution.issue_action === 'CREATE_NEW' ? false : targetIssue.handoff_state === 'DECLINED' ? false : targetIssue.handoff_offered,
        previousTopics: targetIssue.topic_tags,
        issueTopicTags,
        newIssueDetected: resolution.new_issue_detected,
        newIssueConfidence: resolution.new_issue_confidence,
        controlIntent: resolution.control_intent,
        understanding,
        safetyStatus: activeSafetyStatus,
        precedingAssistantReply,
      });
      let baseline = resolution.awaiting_topic ? resetForAwaitingTopic(rawBaseline, resolution.previous_issue_id) : annotateAnalysis(rawBaseline, resolution);
      if (resolution.control_intent === 'DECLINE_HANDOFF' || (resolution.issue_action !== 'CREATE_NEW' && targetIssue.handoff_state === 'DECLINED' && resolution.control_intent !== 'ACCEPT_HANDOFF')) baseline = applyDeclinedHandoff(baseline);
      // JTBD-01 影子模式：单个集中开关，覆盖所有 HTTP 200 正常与控制回复。
      // 默认（未带 currentJobShadow）完全不变；开启时只附加 analysis.current_job。
      const currentJobShadowEnabled = body.currentJobShadow === true;
      const withCurrentJobShadow = (responseBody: Record<string, unknown>, analysis: ConversationAnalysis) =>
        attachCurrentJobShadow(responseBody, analysis, currentJobShadowEnabled, analysisMessages, latestText);
      if (baseline.safety_status === 'URGENT') return json(200, withCurrentJobShadow({ reply: emergencyReply, reply_parts: replyPartsForDisplay(emergencyReply, baseline), analysis: baseline, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'safety-rule' }, baseline), request);
      if (baseline.safety_status === 'NEEDS_CLARIFICATION') return json(200, withCurrentJobShadow({ reply: safetyClarificationReply, reply_parts: replyPartsForDisplay(safetyClarificationReply, baseline), analysis: baseline, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'safety-rule' }, baseline), request);
      if (resolution.return_lookup) return json(200, withCurrentJobShadow({
        reply: resolution.return_lookup === 'AMBIGUOUS'
          ? '我们前面聊过不止一件事。你想回到哪一件？说说那个主题，我就接着之前的内容聊。'
          : '我在这次聊天记录里没找到那个旧话题。你可以简单提醒我之前聊到了哪儿。',
        reply_parts: replyPartsForDisplay(resolution.return_lookup === 'AMBIGUOUS'
          ? '我们前面聊过不止一件事。你想回到哪一件？说说那个主题，我就接着之前的内容聊。'
          : '我在这次聊天记录里没找到那个旧话题。你可以简单提醒我之前聊到了哪儿。', baseline),
        analysis: baseline, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'control-rule',
      }, baseline), request);
      if (resolution.awaiting_topic) return json(200, withCurrentJobShadow({ reply: '可以呀，换个话题。你想聊什么？', reply_parts: ['可以呀，换个话题。你想聊什么？'], analysis: baseline, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'control-rule' }, baseline), request);
      if (resolution.control_intent === 'DECLINE_HANDOFF') return json(200, withCurrentJobShadow({ reply: '可以，我们继续按你舒服的节奏聊。', reply_parts: ['可以，我们继续按你舒服的节奏聊。'], analysis: baseline, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'control-rule' }, baseline), request);
      // JTBD-04：暂停 — 温和承接，不暗示已解决，不调模型
      if (resolution.control_intent === 'PAUSE_TOPIC') return json(200, withCurrentJobShadow({ reply: '好的，需要的时候随时回来。', reply_parts: ['好的，需要的时候随时回来。'], analysis: baseline, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'control-rule' }, baseline), request);
      // JTBD-04：用户明确确认已解决 — 简短承接，不庆功不推测评/预约
      if (resolution.control_intent === 'RESOLVE_TOPIC') return json(200, withCurrentJobShadow({ reply: '那就好，需要的时候随时回来。', reply_parts: ['那就好，需要的时候随时回来。'], analysis: baseline, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'control-rule' }, baseline), request);
      let watchGuidance = '';
      if (body.growthConsent === true && typeof body.growthId === 'string') {
        const growthStore = growthStoreFor(env);
        const watch = growthStore ? await growthStore.getActiveWatch(body.growthId.trim()) : null;
        if (watch) {
          const source = `${watch.title}${watch.description}`;
          const relevant = source.split(/[，。；、：\s,.;:!?！？]+/).map((item) => item.trim()).filter((item) => item.length >= 2).some((item) => latestText.includes(item)) || (source.includes('焦虑') && /焦虑|紧张|担心/.test(latestText)) || (source.includes('睡') && /睡|失眠|熬夜/.test(latestText));
          if (relevant) watchGuidance = `\n用户曾选择本周一起留意“${watch.title}”。只有在当前内容确实相关时，才自然地轻轻带到这个观察方向，不要提“观察项”或后台记忆，也不要强行引导。`;
        }
      }
      const deniedTopics = deniedTopicsForText(analysisMessages.filter((message) => message.role === 'user').map((message) => message.content).join('\n'));
      const guidance = modelGuidanceFor(baseline, latestText) as Record<string, unknown>;
      if (deniedTopics.includes('MONEY')) guidance.do_not_assume = ['MONEY: 用户已明确否认当前经济压力、收入或欠钱问题，后续不要把旧提及当作现实事实'];
      const serverGuidance = `\n\n服务端对话控制（不要原样展示给用户）：\n${JSON.stringify(guidance)}${watchGuidance}`;
      const completion = await callDeepSeekCompletion(
        env,
        [{ role: 'system', content: prompts.chat + serverGuidance }, ...analysisMessages.map(({ role, content }) => ({ role, content }))],
        0.4,
        { maxTokens: 1_600 },
      );
      const diagnostics: { codes: ChatDiagnosticCode[]; model: string; finish_reason: string | null; fallback_used: boolean } = {
        codes: ['MODEL_SUCCESS'],
        model: completion.model || apiConfig(env).deepseek.model,
        finish_reason: completion.finishReason,
        fallback_used: false,
      };
      const parsed = completion.content && completion.finishReason !== 'length' ? parseAssistantOutput(completion.content) : null;
      const analysis = mergeAnalysis(baseline, parsed);
      if (analysis.safety_status === 'URGENT') return json(200, withCurrentJobShadow({ reply: emergencyReply, reply_parts: replyPartsForDisplay(emergencyReply, analysis), analysis, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'safety-rule', diagnostics }, analysis), request);
      if (analysis.safety_status === 'NEEDS_CLARIFICATION') return json(200, withCurrentJobShadow({ reply: safetyClarificationReply, reply_parts: replyPartsForDisplay(safetyClarificationReply, analysis), analysis, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: 'safety-rule', diagnostics }, analysis), request);
      const replyContext = {
        latestUserMessage: latestText,
        issueUserContext: userContextText(analysisMessages.slice(0, -1)),
        recentUserMessages: analysisMessages.filter((message) => message.role === 'user').slice(-2).map((message) => message.content),
        recentAssistantReplies: analysisMessages.filter((message) => message.role === 'assistant').slice(-2).map((message) => message.content),
      };
      const fallback = () => {
        diagnostics.codes.push('FALLBACK_USED');
        diagnostics.fallback_used = true;
        return fallbackReply(analysis, replyContext);
      };
      let reply: string;
      if (!completion.content) {
        diagnostics.codes.push('MODEL_EMPTY');
        return json(502, { error: 'AI 暂时没有有效回应，请稍后再试', code: 'DEEPSEEK_EMPTY_RESPONSE', diagnostics }, request);
      } else if (completion.finishReason === 'length') {
        diagnostics.codes.push('MODEL_OUTPUT_TRUNCATED');
        return json(502, { error: 'AI 回复未完成，请稍后再试', code: 'DEEPSEEK_OUTPUT_TRUNCATED', diagnostics }, request);
      } else if (!parsed) {
        // The current chat Prompt requests natural Chinese, not JSON. A usable plain-text reply is an accepted output path; reserve PARSE_FAILED for unusable output.
        const safeNaturalReply = naturalReply(completion.content);
        if (safeNaturalReply) {
          diagnostics.codes.push('MODEL_PLAIN_TEXT_ACCEPTED');
          const normalized = normalizeUserReply(safeNaturalReply, analysis, replyContext);
          const controlledFallback = fallbackReply(analysis, replyContext);
          if (normalized === controlledFallback && safeNaturalReply !== normalized) {
            diagnostics.codes.push('MODEL_REPLY_REJECTED');
            reply = fallback();
          } else {
            reply = normalized;
          }
        } else {
          diagnostics.codes.push('MODEL_PARSE_FAILED');
          reply = fallback();
        }
      } else {
        const normalized = normalizeUserReply(parsed.reply, analysis, replyContext);
        const controlledFallback = fallbackReply(analysis, replyContext);
        if (normalized === controlledFallback && parsed.reply !== normalized) {
          diagnostics.codes.push('MODEL_REPLY_REJECTED');
          reply = fallback();
        } else {
          reply = normalized;
        }
      }
      // JTBD-01 影子模式：默认请求不写入 current_job；开启 currentJobShadow 时，
      // 由上方统一的 withCurrentJobShadow 在所有 HTTP 200 出口附加，回复逐字不变。
      return json(200, withCurrentJobShadow({ reply, reply_parts: replyPartsForDisplay(reply, analysis), analysis, promptVersion: env.PROMPT_VERSION || 'v1.9.0', model: diagnostics.model, diagnostics }, analysis), request);
    } catch (error) {
      return json(502, { error: 'AI 暂时无法回应，请稍后再试。', code: 'DEEPSEEK_UNAVAILABLE' }, request);
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/booking-summary') {
    try {
      const body = await readBody(request);
      const messages = messagesValue(body.messages);
      const currentIssueId = typeof body.currentIssueId === 'string' && body.currentIssueId.trim() ? body.currentIssueId.trim() : '';
      const scopedMessages = currentIssueId ? messagesForIssue(messages, currentIssueId) : messages;
      if (!scopedMessages.some((item) => item.role === 'user')) return json(400, { error: '没有可整理的聊天内容' }, request);
      const summary = await callDeepSeek(env, [{ role: 'system', content: prompts.summary }, { role: 'user', content: conversationText(scopedMessages.filter((item) => item.role === 'user')) }], 0.2);
      return json(200, { summary, currentIssueId: currentIssueId || undefined, promptVersion: env.PROMPT_VERSION || 'v1.9.0' }, request);
    } catch (error) {
      const message = error instanceof ExternalServiceError ? error.message : '摘要暂时生成失败';
      return json(502, { error: message, code: 'SUMMARY_UNAVAILABLE' }, request);
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/appointments') {
    try {
      const body = await readBody(request);
      const input: AppointmentInput = {
        requestId: stringValue(body.requestId, 80),
        nickname: stringValue(body.nickname, 80),
        contact: stringValue(body.contact, 160),
        concern: stringValue(body.concern, 1_000),
        desiredHelp: stringValue(body.desiredHelp, 500),
        consent: body.consent === true,
        issueId: stringValue(body.issueId, 120) || undefined,
        bookingCaseId: stringValue(body.bookingCaseId, 120) || undefined,
        sourceEnvironment: env.APPOINTMENT_SOURCE_ENVIRONMENT || 'production',
      };
      if (!hasRequiredAppointmentFields(input)) return json(400, { error: '请完整填写预约信息并确认信息使用说明' }, request);
      const safetyGate = safetyGateFor({
        ...body,
        messages: [
          ...messagesValue(body.messages),
          { role: 'user', content: input.concern, issueId: input.issueId },
        ],
      });
      if (!safetyGate.allowed) return json(409, { error: safetyGate.reply, code: 'SAFETY_GATE_BLOCKED', safety_status: safetyGate.safety_status }, request);
      if (!env.DB) {
        const existing = await findFeishuAppointmentByRequestId(env, input.requestId);
        if (existing) return json(200, await confirmedAppointmentBody(env, body, input, existing.recordId, true), request);
        try {
          const recordId = await createFeishuAppointment(env, input);
          return json(200, await confirmedAppointmentBody(env, body, input, recordId), request);
        } catch (error) {
          // 网络超时后先回查，避免用户重试时再次创建同一预约。
          try {
            const recovered = await findFeishuAppointmentByRequestId(env, input.requestId);
            if (recovered) return json(200, await confirmedAppointmentBody(env, body, input, recovered.recordId, true), request);
          } catch { /* 回查失败时返回原始写入错误 */ }
          const message = error instanceof ExternalServiceError ? error.message : '预约写入失败，请稍后重试';
          return json(502, { error: message, code: 'FEISHU_UNAVAILABLE', requestId: input.requestId }, request);
        }
      }
      const claim = await claimAppointment(env.DB, input.requestId);
      if (!claim.claimed && claim.state?.status === 'submitted' && claim.state.recordId) return json(200, await confirmedAppointmentBody(env, body, input, claim.state.recordId, true), request);
      if (!claim.claimed) return json(409, { error: '这次预约正在提交中，请稍候查看结果', code: 'APPOINTMENT_IN_PROGRESS', requestId: input.requestId }, request);
      try {
        const recordId = await createFeishuAppointment(env, input);
        await saveAppointmentState(env.DB, { requestId: input.requestId, status: 'submitted', recordId, createdAt: claim.state?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString() });
        return json(200, await confirmedAppointmentBody(env, body, input, recordId), request);
      } catch (error) {
        const message = error instanceof ExternalServiceError ? error.message : '预约写入失败，请稍后重试';
        await saveAppointmentState(env.DB, { requestId: input.requestId, status: 'failed', createdAt: claim.state?.createdAt || new Date().toISOString(), updatedAt: new Date().toISOString(), error: message });
        return json(502, { error: message, code: 'FEISHU_UNAVAILABLE', requestId: input.requestId }, request);
      }
    } catch (error) {
      return json(500, { error: error instanceof Error ? error.message : '预约提交失败' }, request);
    }
  }

  const statusMatch = url.pathname.match(/^\/api\/appointments\/([^/]+)\/status$/);
  if (request.method === 'GET' && statusMatch) {
    const requestId = decodeURIComponent(statusMatch[1]);
    if (!env.DB) {
      const found = await findFeishuAppointmentByRequestId(env, requestId);
      if (!found) return json(404, { error: '找不到这次预约请求' }, request);
      let remote: { status?: string; assignedMentor?: string; result?: string } | undefined;
      try { remote = await getFeishuAppointment(env, found.recordId); } catch { /* 查询失败时仍保留已找到的提交状态 */ }
      return json(200, { requestId, status: remote?.status || 'submitted', recordId: found.recordId, assignedMentor: remote?.assignedMentor, result: remote?.result, updatedAt: new Date().toISOString() }, request);
    }
    const stored = await getAppointmentState(env.DB, requestId);
    if (!stored) return json(404, { error: '找不到这次预约请求' }, request);
    let remote: { status?: string; assignedMentor?: string; result?: string } | undefined;
    if (stored.recordId && configurationStatus(env).feishuConfigured) {
      try { remote = await getFeishuAppointment(env, stored.recordId); } catch { /* 飞书状态查询失败时保留本地真实提交状态 */ }
    }
    return json(200, { requestId, status: remote?.status || stored.status, recordId: stored.recordId, assignedMentor: remote?.assignedMentor, result: remote?.result, updatedAt: stored.updatedAt }, request);
  }

  return json(404, { error: '接口不存在' }, request);
}
