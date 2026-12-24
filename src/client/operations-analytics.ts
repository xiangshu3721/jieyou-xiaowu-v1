const visitorKey = 'jieyou-operations-visitor-id';
const visitorFirstChatKey = 'jieyou-operations-visitor-first-chat-at';
const sessionKey = 'jieyou-operations-session-id';
const activityKey = 'jieyou-operations-last-activity-at';
const pendingKey = 'jieyou-operations-pending-v1';
const idleMilliseconds = 30 * 60 * 1_000;
const activeGapMilliseconds = 5 * 60 * 1_000;
const pendingMaximumAge = 7 * 24 * 60 * 60 * 1_000;

function randomId(prefix: string) {
  return globalThis.crypto?.randomUUID?.().replaceAll('-', '') || `${prefix}${Date.now()}${Math.random().toString(16).slice(2)}`;
}

function safeGet(storage: Storage, key: string) { try { return storage.getItem(key); } catch { return null; } }
function safeSet(storage: Storage, key: string, value: string) { try { storage.setItem(key, value); } catch { /* private browsing may deny storage */ } }

export interface OperationsAnalyticsIdentity { visitorId: string; sessionId: string; eventId?: string; }
export interface OperationsCheckpoint extends OperationsAnalyticsIdentity {
  visitorFirstChatAt: string;
  firstChatAt: string;
  lastInteractionAt: string;
  effectiveTurns: number;
  effectiveSeconds: number;
  primaryTopic?: string;
}

interface PendingCheckpoint extends OperationsCheckpoint {
  lastSentTurns: number;
  lastSentTopic?: string;
  updatedAt: number;
}

function readPending(now = Date.now()) {
  try {
    const value = JSON.parse(safeGet(localStorage, pendingKey) || '[]') as unknown;
    return Array.isArray(value) ? value.filter((item): item is PendingCheckpoint => Boolean(item && typeof item === 'object' && typeof (item as PendingCheckpoint).visitorId === 'string' && typeof (item as PendingCheckpoint).sessionId === 'string' && typeof (item as PendingCheckpoint).updatedAt === 'number' && now - (item as PendingCheckpoint).updatedAt <= pendingMaximumAge)) : [];
  } catch { return [] as PendingCheckpoint[]; }
}

function writePending(value: PendingCheckpoint[]) {
  safeSet(localStorage, pendingKey, JSON.stringify(value));
}

/** Browser-local random IDs only. No IP, device fingerprint, or profile field participates. */
export function operationsIdentity(eventId?: string, now = Date.now()): OperationsAnalyticsIdentity {
  const storedVisitor = safeGet(localStorage, visitorKey);
  const visitorId = storedVisitor || randomId('visitor_');
  if (!storedVisitor) safeSet(localStorage, visitorKey, visitorId);
  const previousAt = Number(safeGet(sessionStorage, activityKey) || 0);
  const storedSession = safeGet(sessionStorage, sessionKey);
  const sessionId = storedSession && now - previousAt <= idleMilliseconds ? storedSession : randomId('session_');
  safeSet(sessionStorage, sessionKey, sessionId);
  safeSet(sessionStorage, activityKey, String(now));
  return eventId ? { visitorId, sessionId, eventId } : { visitorId, sessionId };
}

/** Records one local user turn. Network delivery is intentionally asynchronous. */
export function checkpointOperationsTurn(eventId: string, now = Date.now()): OperationsCheckpoint {
  const identity = operationsIdentity(eventId, now);
  const pending = readPending(now);
  const existing = pending.find((item) => item.sessionId === identity.sessionId);
  const previousAt = existing ? Date.parse(existing.lastInteractionAt) : now;
  const gap = Math.max(0, now - previousAt);
  const next: PendingCheckpoint = {
    visitorId: identity.visitorId,
    sessionId: identity.sessionId,
    eventId,
    visitorFirstChatAt: safeGet(localStorage, visitorFirstChatKey) || new Date(now).toISOString(),
    firstChatAt: existing?.firstChatAt || new Date(now).toISOString(),
    lastInteractionAt: new Date(now).toISOString(),
    effectiveTurns: (existing?.effectiveTurns || 0) + 1,
    effectiveSeconds: (existing?.effectiveSeconds || 0) + (existing && gap <= activeGapMilliseconds ? Math.floor(gap / 1_000) : 0),
    primaryTopic: existing?.primaryTopic,
    lastSentTurns: existing?.lastSentTurns || 0,
    lastSentTopic: existing?.lastSentTopic,
    updatedAt: now,
  };
  if (!safeGet(localStorage, visitorFirstChatKey)) safeSet(localStorage, visitorFirstChatKey, next.visitorFirstChatAt);
  writePending([...pending.filter((item) => item.sessionId !== identity.sessionId), next]);
  return next;
}

export function setOperationsCheckpointTopic(sessionId: string, topic: string | null | undefined) {
  if (!topic) return;
  const pending = readPending();
  const next = pending.map((item) => item.sessionId === sessionId ? { ...item, primaryTopic: topic, updatedAt: Date.now() } : item);
  writePending(next);
}

function checkpointNeedsFlush(item: PendingCheckpoint, force: boolean) {
  const turnCheckpoint = item.effectiveTurns > item.lastSentTurns && (item.effectiveTurns === 1 || item.effectiveTurns - item.lastSentTurns >= 3);
  // The first write can race the model's first TopicCode. Fill that one field
  // once, then defer topic changes to the next three-turn checkpoint.
  const initialTopicFill = item.effectiveTurns === item.lastSentTurns && Boolean(item.primaryTopic && !item.lastSentTopic);
  return force || turnCheckpoint || initialTopicFill;
}

function checkpointPayload(item: PendingCheckpoint) {
  return {
    operationsAnalytics: {
      visitorId: item.visitorId, sessionId: item.sessionId, eventId: item.eventId,
      visitorFirstChatAt: item.visitorFirstChatAt, firstChatAt: item.firstChatAt, lastInteractionAt: item.lastInteractionAt,
      effectiveTurns: item.effectiveTurns, effectiveSeconds: item.effectiveSeconds, primaryTopic: item.primaryTopic,
    },
  };
}

function acknowledge(item: PendingCheckpoint) {
  const pending = readPending();
  writePending(pending.map((candidate) => candidate.sessionId === item.sessionId ? { ...candidate, lastSentTurns: item.effectiveTurns, lastSentTopic: item.primaryTopic } : candidate));
}

/** Flushes only a small, browser-local anonymous checkpoint; it never includes chat text. */
export async function flushOperationsCheckpoints(baseUrl: string, force = false) {
  const pending = readPending();
  for (const item of pending.filter((candidate) => checkpointNeedsFlush(candidate, force))) {
    try {
      const response = await fetch(`${baseUrl}/api/operations/checkpoint`, {
        method: 'POST', keepalive: true,
        headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
        body: JSON.stringify(checkpointPayload(item)),
      });
      if (response.ok) acknowledge(item);
    } catch { /* Keep the local checkpoint for the next launch. */ }
  }
}

/** Best effort only: pagehide cannot reliably wait for a response, so keep the local retry copy. */
export function beaconOperationsCheckpoints(baseUrl: string) {
  const items = readPending().filter((candidate) => checkpointNeedsFlush(candidate, true));
  for (const item of items) {
    const body = JSON.stringify(checkpointPayload(item));
    try {
      if (navigator.sendBeacon?.(`${baseUrl}/api/operations/checkpoint`, new Blob([body], { type: 'text/plain;charset=UTF-8' }))) continue;
      void fetch(`${baseUrl}/api/operations/checkpoint`, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'text/plain;charset=UTF-8' }, body });
    } catch { /* The next launch retains the checkpoint. */ }
  }
}

export async function sendOperationsBooking(baseUrl: string, identity: OperationsAnalyticsIdentity, requestId: string, receipt: string) {
  try {
    await fetch(`${baseUrl}/api/operations/booking-success`, {
      method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({ operationsAnalytics: identity, requestId, receipt }),
    });
  } catch { /* Booking is already confirmed; analytics retries on a user retry. */ }
}

export type ClientFunnelEventType =
  | 'CARD_DRAWN'
  | 'QUIZ_COMPLETED'
  | 'MIRROR_VIEWED'
  | 'BOOKING_CTA_SHOWN'
  | 'BOOKING_CTA_CLICKED';

/** Fires at most once per anonymous browser session per event type; never sends chat text or PII. */
export function trackOperationsFunnelEvent(baseUrl: string, eventType: ClientFunnelEventType) {
  try {
    const identity = operationsIdentity();
    const dedupeKey = `jieyou-ops-funnel:${identity.sessionId}:${eventType}`;
    if (safeGet(sessionStorage, dedupeKey) === '1') return;
    safeSet(sessionStorage, dedupeKey, '1');
    void fetch(`${baseUrl}/api/operations/event`, {
      method: 'POST', keepalive: true,
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify({
        operationsAnalytics: identity,
        eventType,
        occurredAt: new Date().toISOString(),
      }),
    }).catch(() => undefined);
  } catch { /* Analytics must never affect user experience. */ }
}
