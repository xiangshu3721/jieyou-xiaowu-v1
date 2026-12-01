import { describe, expect, it } from 'vitest';
import { CATEGORY_PRIVACY_MINIMUM, operationsRange, retentionCutoff, summarizeOperations } from './operations-analytics.js';

const range = operationsRange('7d', new Date('2026-11-30T12:00:00+08:00'));
const session = (record_key: string, visitor_hash: string, session_hash: string, first_chat_at: string, last_interaction_at = first_chat_at, effective_turns = 1, effective_seconds = 0, primary_topic: any = 'EMOTION', visitor_first_chat_at = first_chat_at) => ({ record_key, visitor_hash, session_hash, visitor_first_chat_at, first_chat_at, last_interaction_at, effective_turns, effective_seconds, primary_topic });

describe('operations analytics V1', () => {
  it('uses Shanghai calendar windows and a half-open end boundary', () => {
    expect(range).toMatchObject({ key: '7d', timezone: 'Asia/Shanghai', start_at: '2026-11-24T00:00:00+08:00', end_at: '2026-12-01T00:00:00+08:00' });
    expect(operationsRange('invalid', new Date('2026-11-30T12:00:00+08:00')).key).toBe('7d');
  });

  it('counts only saved sessions and attributes a booking only after earlier in-range chat', () => {
    const result = summarizeOperations({ range, now: new Date('2026-11-30T01:00:00Z'), sessions: [
      session('session-a', 'visitor-a', 'session-a', '2026-11-25T01:00:00Z', '2026-11-25T01:02:00Z', 2, 120),
    ], bookings: [
      { booking_hash: 'booking-a', visitor_hash: 'visitor-a', session_hash: 'session-a', occurred_at: '2026-11-25T01:03:00Z' },
      { booking_hash: 'booking-direct', visitor_hash: 'visitor-direct', session_hash: 'session-direct', occurred_at: '2026-11-25T01:03:00Z' },
    ] });
    expect(result.metrics).toMatchObject({ active_anonymous_visitors: 1, valid_chat_sessions: 1, average_effective_turns: 2, average_effective_interaction_seconds: 120, successful_booking_visitors: 2, chat_attributed_booking_visitors: 1, human_booking_conversion_rate: 100 });
    expect(result.profiles).toMatchObject({ first_use_visitors: 1, returning_visitors: 0 });
  });

  it('suppresses low-sample categories and treats a previous retained visit as returning', () => {
    const sessions = [
      session('session-a', 'visitor-returning', 'session-a', '2026-11-24T01:00:00Z', '2026-11-24T01:00:00Z', 1, 0, 'CAREER', '2026-11-01T01:00:00Z'),
      ...Array.from({ length: CATEGORY_PRIVACY_MINIMUM - 1 }, (_, index) => session(`session-${index}`, `visitor-${index}`, `session-${index}`, '2026-11-25T01:00:00Z', '2026-11-25T01:00:00Z', 1, 0, 'CAREER')),
    ];
    const result = summarizeOperations({ range, sessions, bookings: [] });
    expect(result.profiles.returning_visitors).toBe(1);
    expect(result.profiles.primary_concern_categories).toEqual([{ code: 'CAREER', sessions: CATEGORY_PRIVACY_MINIMUM, share: 100 }]);
  });

  it('keeps the retention cutoff at exactly 180 days', () => {
    expect(retentionCutoff(new Date('2026-11-30T00:00:00.000Z'))).toBe('2026-06-03T00:00:00.000Z');
  });

  it('uses the latest cumulative checkpoint rather than inflating a retry', () => {
    const original = session('session-a', 'visitor-a', 'session-a', '2026-11-25T01:00:00Z', '2026-11-25T01:00:00Z', 1);
    const result = summarizeOperations({ range, sessions: [original, { ...original, effective_turns: 2, effective_seconds: 60, last_interaction_at: '2026-11-25T01:01:00Z' }], bookings: [] });
    expect(result.metrics).toMatchObject({ active_anonymous_visitors: 1, valid_chat_sessions: 1, average_effective_turns: 2, average_effective_interaction_seconds: 60 });
  });
});
