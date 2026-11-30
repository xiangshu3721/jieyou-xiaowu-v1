import type { TopicCode } from '../src/shared.js';

export const OPERATIONS_TIMEZONE = 'Asia/Shanghai';
export const OPERATIONS_RETENTION_DAYS = 180;
export const ACTIVE_GAP_SECONDS = 5 * 60;
export const SESSION_IDLE_MINUTES = 30;
export const CATEGORY_PRIVACY_MINIMUM = 3;

export type OperationsRangeKey = 'today' | '7d' | '30d';

export interface OperationsRange {
  key: OperationsRangeKey;
  timezone: typeof OPERATIONS_TIMEZONE;
  start_at: string;
  end_at: string;
}

export interface OperationsChatTurn {
  event_id: string;
  visitor_hash: string;
  session_hash: string;
  occurred_at: string;
  active_seconds: number;
  primary_topic: TopicCode | null;
}

export interface OperationsBookingSuccess {
  booking_hash: string;
  visitor_hash: string;
  session_hash: string;
  occurred_at: string;
}

export interface OperationsOverview {
  schema_version: 'operations.v1';
  generated_at: string;
  timezone: typeof OPERATIONS_TIMEZONE;
  range: OperationsRange;
  metrics: {
    active_anonymous_visitors: number;
    valid_chat_sessions: number;
    average_effective_turns: number;
    average_effective_interaction_seconds: number;
    successful_booking_visitors: number;
    chat_attributed_booking_visitors: number;
    human_booking_conversion_rate: number;
  };
  profiles: {
    first_use_visitors: number;
    returning_visitors: number;
    primary_concern_categories: Array<{ code: TopicCode; sessions: number; share: number }>;
  };
}

export interface OperationsStore {
  recordChatTurn(input: Omit<OperationsChatTurn, 'active_seconds'>): Promise<void>;
  recordBookingSuccess(input: OperationsBookingSuccess): Promise<void>;
  overview(range: OperationsRange): Promise<OperationsOverview>;
  pruneExpired(cutoff: string): Promise<number>;
}

const topicCodes = new Set<TopicCode>([
  'EMOTION', 'CAREER', 'MONEY', 'INTIMACY', 'FAMILY', 'PARENTING',
  'SELF_KNOWLEDGE', 'INTERPERSONAL', 'BODY_LIFE', 'OTHER',
]);

function shanghaiDateParts(now: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: OPERATIONS_TIMEZONE,
    year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const value = (type: string) => Number(parts.find((part) => part.type === type)?.value || 0);
  return { year: value('year'), month: value('month'), day: value('day') };
}

function offsetIso(date: Date) {
  const parts = shanghaiDateParts(date);
  const hhmmss = new Intl.DateTimeFormat('en-GB', {
    timeZone: OPERATIONS_TIMEZONE, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const value = (type: string) => hhmmss.find((part) => part.type === type)?.value || '00';
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}T${value('hour')}:${value('minute')}:${value('second')}+08:00`;
}

export function operationsRange(value: string | null | undefined, now = new Date()): OperationsRange {
  const key: OperationsRangeKey = value === 'today' || value === '30d' || value === '7d' ? value : '7d';
  const days = key === 'today' ? 1 : key === '7d' ? 7 : 30;
  const { year, month, day } = shanghaiDateParts(now);
  const todayStart = Date.UTC(year, month - 1, day) - 8 * 60 * 60 * 1_000;
  const start = new Date(todayStart - (days - 1) * 24 * 60 * 60 * 1_000);
  const end = new Date(todayStart + 24 * 60 * 60 * 1_000);
  return { key, timezone: OPERATIONS_TIMEZONE, start_at: offsetIso(start), end_at: offsetIso(end) };
}

export function validAnalyticsIdentifier(value: unknown) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,200}$/.test(value);
}

export function validTopic(value: unknown): value is TopicCode {
  return typeof value === 'string' && topicCodes.has(value as TopicCode);
}

export async function protectedAnalyticsHash(secret: string, value: string) {
  const bytes = new TextEncoder().encode(`${secret}:${value}`);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `ops_${Array.from(new Uint8Array(digest)).map((item) => item.toString(16).padStart(2, '0')).join('')}`;
}

export function retentionCutoff(now = new Date()) {
  return new Date(now.getTime() - OPERATIONS_RETENTION_DAYS * 24 * 60 * 60 * 1_000).toISOString();
}

/** Pure reference implementation used by tests and local simulations. */
export function summarizeOperations(input: {
  range: OperationsRange;
  turns: OperationsChatTurn[];
  bookings: OperationsBookingSuccess[];
  now?: Date;
}): OperationsOverview {
  const start = Date.parse(input.range.start_at);
  const end = Date.parse(input.range.end_at);
  const inRange = (value: string) => Date.parse(value) >= start && Date.parse(value) < end;
  // The database enforces the same uniqueness. Keeping the reference path
  // idempotent prevents an offline retry fixture from inflating a metric.
  const eventIds = new Set<string>();
  const allTurns = input.turns.filter((turn) => {
    if (eventIds.has(turn.event_id)) return false;
    eventIds.add(turn.event_id);
    return true;
  });
  const turns = allTurns.filter((turn) => inRange(turn.occurred_at));
  const bookings = input.bookings.filter((booking) => inRange(booking.occurred_at));
  const visitors = new Set(turns.map((turn) => turn.visitor_hash));
  const sessions = new Map<string, OperationsChatTurn[]>();
  for (const turn of turns) sessions.set(turn.session_hash, [...(sessions.get(turn.session_hash) || []), turn]);
  const orderedSessions = [...sessions.values()].map((items) => items.sort((a, b) => a.occurred_at.localeCompare(b.occurred_at)));
  const firstSeen = new Map<string, string>();
  for (const turn of allTurns) {
    const previous = firstSeen.get(turn.visitor_hash);
    if (!previous || turn.occurred_at < previous) firstSeen.set(turn.visitor_hash, turn.occurred_at);
  }
  const uniqueBookingVisitors = new Set(bookings.map((booking) => booking.visitor_hash));
  const attributed = new Set(bookings.filter((booking) => allTurns.some((turn) => turn.visitor_hash === booking.visitor_hash && inRange(turn.occurred_at) && turn.occurred_at < booking.occurred_at)).map((booking) => booking.visitor_hash));
  const categories = new Map<TopicCode, number>();
  for (const session of orderedSessions) {
    const topic = [...session].reverse().find((turn) => turn.primary_topic)?.primary_topic;
    if (topic) categories.set(topic, (categories.get(topic) || 0) + 1);
  }
  const validSessions = orderedSessions.length;
  const average = (values: number[]) => values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : 0;
  return {
    schema_version: 'operations.v1', generated_at: (input.now || new Date()).toISOString(), timezone: OPERATIONS_TIMEZONE, range: input.range,
    metrics: {
      active_anonymous_visitors: visitors.size,
      valid_chat_sessions: validSessions,
      average_effective_turns: average(orderedSessions.map((session) => session.length)),
      average_effective_interaction_seconds: average(orderedSessions.map((session) => session.reduce((sum, turn) => sum + turn.active_seconds, 0))),
      successful_booking_visitors: uniqueBookingVisitors.size,
      chat_attributed_booking_visitors: attributed.size,
      human_booking_conversion_rate: visitors.size ? Number((attributed.size / visitors.size * 100).toFixed(2)) : 0,
    },
    profiles: {
      first_use_visitors: [...visitors].filter((visitor) => (firstSeen.get(visitor) || '') >= input.range.start_at).length,
      returning_visitors: [...visitors].filter((visitor) => (firstSeen.get(visitor) || '') < input.range.start_at).length,
      primary_concern_categories: [...categories.entries()].filter(([, count]) => count >= CATEGORY_PRIVACY_MINIMUM).map(([code, count]) => ({ code, sessions: count, share: validSessions ? Number((count / validSessions * 100).toFixed(2)) : 0 })).sort((a, b) => b.sessions - a.sessions),
    },
  };
}
