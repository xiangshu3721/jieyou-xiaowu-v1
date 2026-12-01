import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkpointOperationsTurn, flushOperationsCheckpoints, operationsIdentity, setOperationsCheckpointTopic } from './operations-analytics.js';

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

  it('checkpoints the first turn, then every three turns, and retains a failed upload for retry', async () => {
    const local = storage(); const session = storage();
    vi.stubGlobal('localStorage', local); vi.stubGlobal('sessionStorage', session);
    vi.stubGlobal('crypto', { randomUUID: vi.fn().mockReturnValueOnce('visitor-id-000000000000').mockReturnValueOnce('session-id-000000000000') });
    const now = Date.now();
    const first = checkpointOperationsTurn('event-id-000000000000', now);
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);
    await flushOperationsCheckpoints('https://api.test');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({ operationsAnalytics: { effectiveTurns: 1, effectiveSeconds: 0 } });
    checkpointOperationsTurn('event-id-000000000001', now + 60_000);
    checkpointOperationsTurn('event-id-000000000002', now + 120_000);
    checkpointOperationsTurn('event-id-000000000003', now + 180_000);
    setOperationsCheckpointTopic(first.sessionId, 'CAREER');
    await flushOperationsCheckpoints('https://api.test');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(String(fetchMock.mock.calls[1][1].body))).toMatchObject({ operationsAnalytics: { effectiveTurns: 4, effectiveSeconds: 180, primaryTopic: 'CAREER' } });
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    checkpointOperationsTurn('event-id-000000000004', now + 240_000);
    checkpointOperationsTurn('event-id-000000000005', now + 300_000);
    checkpointOperationsTurn('event-id-000000000006', now + 360_000);
    await flushOperationsCheckpoints('https://api.test');
    await flushOperationsCheckpoints('https://api.test');
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});
