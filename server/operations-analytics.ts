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

/** One Bitable record per anonymous browser session; it never contains message text. */
export interface OperationsChatSession {
  record_key: string;
  visitor_hash: string;
  session_hash: string;
  visitor_first_chat_at: string;
  first_chat_at: string;
  last_interaction_at: string;
  effective_turns: number;
  effective_seconds: number;
  primary_topic: TopicCode | null;
}

export type OperationsFunnelEventType =
  | 'CARD_DRAWN'
  | 'QUIZ_COMPLETED'
  | 'MIRROR_VIEWED'
  | 'BOOKING_CTA_SHOWN'
  | 'BOOKING_CTA_CLICKED';

export interface OperationsFunnelEvent {
  event_key: string;
  event_type: OperationsFunnelEventType;
  visitor_hash: string;
  session_hash: string;
  occurred_at: string;
}

export interface OperationsBookingSuccess {
  booking_hash: string;
  visitor_hash: string;
  session_hash: string;
  occurred_at: string;
}

export interface OperationsFunnelSummary {
  card_drawn_visitors: number;
  quiz_completed_visitors: number;
  mirror_viewed_visitors: number;
  booking_cta_shown_visitors: number;
  booking_cta_clicked_visitors: number;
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
  funnel?: OperationsFunnelSummary;
}

export interface OperationsStore {
  recordChatSession(input: OperationsChatSession): Promise<void>;
  recordBookingSuccess(input: OperationsBookingSuccess): Promise<void>;
  recordFunnelEvent?(input: OperationsFunnelEvent): Promise<void>;
  overview(range: OperationsRange): Promise<OperationsOverview>;
}

const funnelEventTypes = new Set<OperationsFunnelEventType>([
  'CARD_DRAWN', 'QUIZ_COMPLETED', 'MIRROR_VIEWED', 'BOOKING_CTA_SHOWN', 'BOOKING_CTA_CLICKED',
]);

export function validFunnelEventType(value: unknown): value is OperationsFunnelEventType {
  return typeof value === 'string' && funnelEventTypes.has(value as OperationsFunnelEventType);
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

export function validAnalyticsTimestamp(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}

export function validAnalyticsTotal(value: unknown, maximum: number) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum;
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
  sessions: OperationsChatSession[];
  bookings: OperationsBookingSuccess[];
  funnelEvents?: OperationsFunnelEvent[];
  now?: Date;
}): OperationsOverview {
  const start = Date.parse(input.range.start_at);
  const end = Date.parse(input.range.end_at);
  const inRange = (value: string) => Date.parse(value) >= start && Date.parse(value) < end;
  const sessionsByKey = new Map<string, OperationsChatSession>();
  for (const session of input.sessions) {
    const previous = sessionsByKey.get(session.record_key);
    if (!previous || session.effective_turns > previous.effective_turns || (session.effective_turns === previous.effective_turns && session.last_interaction_at > previous.last_interaction_at)) sessionsByKey.set(session.record_key, session);
  }
  const sessions = [...sessionsByKey.values()].filter((session) => inRange(session.last_interaction_at));
  const bookingKeys = new Set<string>();
  const bookings = input.bookings.filter((booking) => {
    if (bookingKeys.has(booking.booking_hash) || !inRange(booking.occurred_at)) return false;
    bookingKeys.add(booking.booking_hash);
    return true;
  });
  const visitors = new Set(sessions.map((session) => session.visitor_hash));
  const uniqueBookingVisitors = new Set(bookings.map((booking) => booking.visitor_hash));
  const attributed = new Set(bookings.filter((booking) => sessions.some((session) => session.visitor_hash === booking.visitor_hash && session.first_chat_at < booking.occurred_at)).map((booking) => booking.visitor_hash));
  const categories = new Map<TopicCode, number>();
  for (const session of sessions) if (session.primary_topic) categories.set(session.primary_topic, (categories.get(session.primary_topic) || 0) + 1);
  const average = (values: number[]) => values.length ? Number((values.reduce((sum, value) => sum + value, 0) / values.length).toFixed(2)) : 0;
  return {
    schema_version: 'operations.v1', generated_at: (input.now || new Date()).toISOString(), timezone: OPERATIONS_TIMEZONE, range: input.range,
    metrics: {
      active_anonymous_visitors: visitors.size,
      valid_chat_sessions: sessions.length,
      average_effective_turns: average(sessions.map((session) => session.effective_turns)),
      average_effective_interaction_seconds: average(sessions.map((session) => session.effective_seconds)),
      successful_booking_visitors: uniqueBookingVisitors.size,
      chat_attributed_booking_visitors: attributed.size,
      human_booking_conversion_rate: visitors.size ? Number((attributed.size / visitors.size * 100).toFixed(2)) : 0,
    },
    profiles: {
      first_use_visitors: [...visitors].filter((visitor) => {
        const session = sessions.find((item) => item.visitor_hash === visitor);
        return session ? Date.parse(session.visitor_first_chat_at) >= start : false;
      }).length,
      returning_visitors: [...visitors].filter((visitor) => {
        const session = sessions.find((item) => item.visitor_hash === visitor);
        return session ? Date.parse(session.visitor_first_chat_at) < start : false;
      }).length,
      primary_concern_categories: [...categories.entries()].filter(([, count]) => count >= CATEGORY_PRIVACY_MINIMUM).map(([code, count]) => ({ code, sessions: count, share: sessions.length ? Number((count / sessions.length * 100).toFixed(2)) : 0 })).sort((a, b) => b.sessions - a.sessions),
    },
    ...(input.funnelEvents ? {
      funnel: (() => {
        const seenKeys = new Set<string>();
        const events = input.funnelEvents.filter((event) => {
          if (seenKeys.has(event.event_key) || !inRange(event.occurred_at)) return false;
          seenKeys.add(event.event_key);
          return true;
        });
        const uniqueVisitors = (type: OperationsFunnelEventType) => new Set(events.filter((event) => event.event_type === type).map((event) => event.visitor_hash)).size;
        return {
          card_drawn_visitors: uniqueVisitors('CARD_DRAWN'),
          quiz_completed_visitors: uniqueVisitors('QUIZ_COMPLETED'),
          mirror_viewed_visitors: uniqueVisitors('MIRROR_VIEWED'),
          booking_cta_shown_visitors: uniqueVisitors('BOOKING_CTA_SHOWN'),
          booking_cta_clicked_visitors: uniqueVisitors('BOOKING_CTA_CLICKED'),
        };
      })(),
    } : {}),
  };
}
