const visitorKey = 'jieyou-operations-visitor-id';
const sessionKey = 'jieyou-operations-session-id';
const activityKey = 'jieyou-operations-last-activity-at';
const idleMilliseconds = 30 * 60 * 1_000;

function randomId(prefix: string) {
  return globalThis.crypto?.randomUUID?.().replaceAll('-', '') || `${prefix}${Date.now()}${Math.random().toString(16).slice(2)}`;
}

function safeGet(storage: Storage, key: string) { try { return storage.getItem(key); } catch { return null; } }
function safeSet(storage: Storage, key: string, value: string) { try { storage.setItem(key, value); } catch { /* private browsing may deny storage */ } }

export interface OperationsAnalyticsIdentity { visitorId: string; sessionId: string; eventId?: string; }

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
