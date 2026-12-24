import {
  ACTIVE_GAP_SECONDS,
  operationsRange,
  protectedAnalyticsHash,
  validAnalyticsIdentifier,
  validAnalyticsTimestamp,
  validAnalyticsTotal,
  validFunnelEventType,
  validTopic,
  type OperationsStore,
} from '../../server/operations-analytics.js';
import { apiConfig, type HandlerDeps, type WorkerEnv } from '../env.js';
import { createFeishuRecord, listFeishuRecords, updateFeishuRecord } from '../clients/feishu.js';
import { FeishuOperationsStore } from '../feishu-operations-store.js';
import { isOperationsAuthorized, json, readBody, stringValue } from '../http-utils.js';

let operationsStoreCache: { key: string; store: OperationsStore | null } | null = null;

export function operationsStoreFor(env: WorkerEnv, deps?: HandlerDeps) {
  if (deps?.operationsStore !== undefined) return deps.operationsStore;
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
    visitorFirstChatAt: String(input.visitorFirstChatAt),
    firstChatAt: String(input.firstChatAt),
    lastInteractionAt: String(input.lastInteractionAt),
    effectiveTurns: Number(input.effectiveTurns),
    effectiveSeconds: Number(input.effectiveSeconds),
    primaryTopic: validTopic(input.primaryTopic) ? input.primaryTopic : null,
  };
}

async function recordOperationsCheckpoint(env: WorkerEnv, body: Record<string, unknown>, deps: HandlerDeps) {
  const store = operationsStoreFor(env, deps);
  const checkpoint = analyticsCheckpoint(body);
  if (!store || !checkpoint || !env.OPERATIONS_HASH_SECRET) return false;
  const visitorHash = await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `visitor:${checkpoint.visitorId}`);
  const sessionHash = await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `session:${checkpoint.sessionId}`);
  await store.recordChatSession({
    record_key: await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `session-record:${checkpoint.sessionId}`),
    visitor_hash: visitorHash,
    session_hash: sessionHash,
    visitor_first_chat_at: checkpoint.visitorFirstChatAt,
    first_chat_at: checkpoint.firstChatAt,
    last_interaction_at: checkpoint.lastInteractionAt,
    effective_turns: checkpoint.effectiveTurns,
    effective_seconds: checkpoint.effectiveSeconds,
    primary_topic: checkpoint.primaryTopic,
  });
  return true;
}

export async function bookingReceipt(env: WorkerEnv, body: Record<string, unknown>, requestId: string, deps?: HandlerDeps) {
  const identity = analyticsIdentity(body);
  if (!operationsStoreFor(env, deps) || !identity || !env.OPERATIONS_HASH_SECRET) return undefined;
  return protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `booking-receipt:${requestId}:${identity.visitorId}:${identity.sessionId}`);
}

async function recordOperationsBooking(env: WorkerEnv, body: Record<string, unknown>, requestId: string, receipt: string, deps: HandlerDeps) {
  const store = operationsStoreFor(env, deps);
  const identity = analyticsIdentity(body);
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

async function recordOperationsFunnelEvent(env: WorkerEnv, body: Record<string, unknown>, deps: HandlerDeps) {
  const store = operationsStoreFor(env, deps);
  const identity = analyticsIdentity(body);
  if (!store?.recordFunnelEvent || !identity || !env.OPERATIONS_HASH_SECRET || !validFunnelEventType(body.eventType)) return false;
  const occurredAt = validAnalyticsTimestamp(body.occurredAt) ? String(body.occurredAt) : new Date().toISOString();
  await store.recordFunnelEvent({
    event_key: await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `funnel:${identity.sessionId}:${body.eventType}`),
    event_type: body.eventType,
    visitor_hash: await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `visitor:${identity.visitorId}`),
    session_hash: await protectedAnalyticsHash(env.OPERATIONS_HASH_SECRET, `session:${identity.sessionId}`),
    occurred_at: occurredAt,
  });
  return true;
}

export async function handleOperationsRoutes(request: Request, url: URL, env: WorkerEnv, deps: HandlerDeps): Promise<Response | null> {
  const allowAll = Boolean(deps.allowAllOrigins);

  if (request.method === 'GET' && url.pathname === '/api/admin/operations/overview') {
    if (!isOperationsAuthorized(request, env)) return json(401, { error: '需要运营统计访问令牌' }, request, allowAll);
    const rangeValue = url.searchParams.get('range');
    if (rangeValue !== null && !['today', '7d', '30d'].includes(rangeValue)) return json(400, { error: '统计范围仅支持 today、7d 或 30d' }, request, allowAll);
    const store = operationsStoreFor(env, deps);
    if (!store || !env.OPERATIONS_HASH_SECRET) return json(503, { error: '运营统计存储尚未配置', code: 'OPERATIONS_STORE_UNAVAILABLE' }, request, allowAll);
    try { return json(200, await store.overview(operationsRange(rangeValue)), request, allowAll); }
    catch { return json(500, { error: '运营统计暂时不可用', code: 'OPERATIONS_OVERVIEW_UNAVAILABLE' }, request, allowAll); }
  }

  if (request.method === 'POST' && url.pathname === '/api/operations/checkpoint') {
    if (env.OPERATIONS_ENABLED !== 'true') return new Response(null, { status: 204 });
    try {
      const stored = await recordOperationsCheckpoint(env, await readBody(request), deps);
      return stored ? new Response(null, { status: 204 }) : json(400, { error: '运营统计事件格式不正确', code: 'OPERATIONS_EVENT_INVALID' }, request, allowAll);
    } catch {
      return json(503, { error: '运营统计暂时不可用', code: 'OPERATIONS_STORE_UNAVAILABLE' }, request, allowAll);
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/operations/booking-success') {
    if (env.OPERATIONS_ENABLED !== 'true') return new Response(null, { status: 204 });
    try {
      const body = await readBody(request);
      const requestId = stringValue(body.requestId, 80);
      const receipt = stringValue(body.receipt, 200);
      const stored = requestId && receipt ? await recordOperationsBooking(env, body, requestId, receipt, deps) : false;
      return stored ? new Response(null, { status: 204 }) : json(400, { error: '运营统计事件格式不正确', code: 'OPERATIONS_EVENT_INVALID' }, request, allowAll);
    } catch {
      return json(503, { error: '运营统计暂时不可用', code: 'OPERATIONS_STORE_UNAVAILABLE' }, request, allowAll);
    }
  }

  if (request.method === 'POST' && url.pathname === '/api/operations/event') {
    if (env.OPERATIONS_ENABLED !== 'true') return new Response(null, { status: 204 });
    try {
      const stored = await recordOperationsFunnelEvent(env, await readBody(request), deps);
      return stored ? new Response(null, { status: 204 }) : json(400, { error: '运营统计事件格式不正确', code: 'OPERATIONS_EVENT_INVALID' }, request, allowAll);
    } catch {
      return json(503, { error: '运营统计暂时不可用', code: 'OPERATIONS_STORE_UNAVAILABLE' }, request, allowAll);
    }
  }

  return null;
}
