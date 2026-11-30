import { afterEach, describe, expect, it, vi } from 'vitest';
import { operationsIdentity } from './operations-analytics.js';

function storage() { const values = new Map<string, string>(); return { getItem: (key: string) => values.get(key) || null, setItem: (key: string, value: string) => values.set(key, value) }; }

describe('operations local identity', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('keeps a random visitor while splitting sessions after thirty quiet minutes', () => {
    vi.stubGlobal('localStorage', storage()); vi.stubGlobal('sessionStorage', storage());
    vi.stubGlobal('crypto', { randomUUID: vi.fn().mockReturnValueOnce('visitor-id-000000000000').mockReturnValueOnce('session-id-000000000000').mockReturnValueOnce('session-id-next-000000') });
    const first = operationsIdentity('event-id-000000000000', 1_000);
    const next = operationsIdentity('event-id-000000000001', 1_000 + 29 * 60 * 1_000);
    const later = operationsIdentity('event-id-000000000002', 1_000 + 60 * 60 * 1_000);
    expect(next).toMatchObject({ visitorId: first.visitorId, sessionId: first.sessionId });
    expect(later.visitorId).toBe(first.visitorId);
    expect(later.sessionId).not.toBe(first.sessionId);
  });
});
