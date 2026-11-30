import { describe, expect, it } from 'vitest';
import { CATEGORY_PRIVACY_MINIMUM, operationsRange, retentionCutoff, summarizeOperations } from './operations-analytics.js';

const range = operationsRange('7d', new Date('2026-11-30T12:00:00+08:00'));
const turn = (event_id: string, visitor_hash: string, session_hash: string, occurred_at: string, active_seconds = 0, primary_topic: any = 'EMOTION') => ({ event_id, visitor_hash, session_hash, occurred_at, active_seconds, primary_topic });

describe('operations analytics V1', () => {
  it('uses Shanghai calendar windows and a half-open end boundary', () => {
    expect(range).toMatchObject({ key: '7d', timezone: 'Asia/Shanghai', start_at: '2026-11-24T00:00:00+08:00', end_at: '2026-12-01T00:00:00+08:00' });
    expect(operationsRange('invalid', new Date('2026-11-30T12:00:00+08:00')).key).toBe('7d');
  });

  it('counts only chat visitors and attributes a booking only after an earlier in-range turn', () => {
    const result = summarizeOperations({ range, now: new Date('2026-11-30T01:00:00Z'), turns: [
      turn('one', 'visitor-a', 'session-a', '2026-11-25T01:00:00Z', 0),
      turn('two', 'visitor-a', 'session-a', '2026-11-25T01:02:00Z', 120),
    ], bookings: [
      { booking_hash: 'booking-a', visitor_hash: 'visitor-a', session_hash: 'session-a', occurred_at: '2026-11-25T01:03:00Z' },
      { booking_hash: 'booking-direct', visitor_hash: 'visitor-direct', session_hash: 'session-direct', occurred_at: '2026-11-25T01:03:00Z' },
    ] });
    expect(result.metrics).toMatchObject({ active_anonymous_visitors: 1, valid_chat_sessions: 1, average_effective_turns: 2, average_effective_interaction_seconds: 120, successful_booking_visitors: 2, chat_attributed_booking_visitors: 1, human_booking_conversion_rate: 100 });
    expect(result.profiles).toMatchObject({ first_use_visitors: 1, returning_visitors: 0 });
  });

  it('suppresses low-sample categories and treats historical visitors as returning', () => {
    const turns = [
      turn('old', 'visitor-returning', 'old-session', '2026-11-01T01:00:00Z'),
      turn('a', 'visitor-returning', 'session-a', '2026-11-24T01:00:00Z', 0, 'CAREER'),
      ...Array.from({ length: CATEGORY_PRIVACY_MINIMUM - 1 }, (_, index) => turn(`s${index}`, `visitor-${index}`, `session-${index}`, '2026-11-25T01:00:00Z', 0, 'CAREER')),
    ];
    const result = summarizeOperations({ range, turns, bookings: [] });
    expect(result.profiles.returning_visitors).toBe(1);
    expect(result.profiles.primary_concern_categories).toEqual([{ code: 'CAREER', sessions: CATEGORY_PRIVACY_MINIMUM, share: 100 }]);
  });

  it('keeps the retention cutoff at exactly 180 days', () => {
    expect(retentionCutoff(new Date('2026-11-30T00:00:00.000Z'))).toBe('2026-06-03T00:00:00.000Z');
  });

  it('does not inflate a session when an offline retry repeats an event id', () => {
    const original = turn('retryable-event', 'visitor-a', 'session-a', '2026-11-25T01:00:00Z');
    const result = summarizeOperations({ range, turns: [original, { ...original, active_seconds: 120 }], bookings: [] });
    expect(result.metrics).toMatchObject({ active_anonymous_visitors: 1, valid_chat_sessions: 1, average_effective_turns: 1, average_effective_interaction_seconds: 0 });
  });
});
