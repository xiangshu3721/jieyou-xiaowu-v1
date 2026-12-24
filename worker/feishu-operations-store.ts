import {
  summarizeOperations, validFunnelEventType, type OperationsBookingSuccess, type OperationsChatSession, type OperationsFunnelEvent, type OperationsFunnelEventType, type OperationsOverview, type OperationsRange, type OperationsStore,
} from '../server/operations-analytics.js';

export const operationsFields = {
  type: '记录类型',
  visitorHash: '匿名访客哈希',
  sessionHash: '匿名会话哈希',
  uniqueKey: '唯一记录键',
  visitorFirstChatAt: '访客首次聊天时间',
  firstChatAt: '首次聊天时间',
  lastInteractionAt: '最后互动时间',
  effectiveTurns: '有效互动轮次',
  effectiveSeconds: '有效互动秒数',
  primaryTopic: '主要困扰TopicCode',
  bookingSuccessAt: '预约成功时间',
} as const;

type BitableFields = Record<string, unknown>;
export interface BitableRecord { recordId: string; fields: BitableFields; }
export interface BitablePage { items: BitableRecord[]; hasMore: boolean; pageToken?: string; }
export interface OperationsBitableApi {
  listRecords(input: { filter: string; pageToken?: string; pageSize: number }): Promise<BitablePage>;
  createRecord(input: { fields: BitableFields; clientToken: string }): Promise<BitableRecord>;
  updateRecord(input: { recordId: string; fields: BitableFields }): Promise<void>;
}

function text(value: unknown) {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item : item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string' ? (item as { text: string }).text : '').join('');
  return '';
}

function number(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0;
}

function isoMilliseconds(value: string) { return Date.parse(value); }
function isoFromMilliseconds(value: unknown) { const milliseconds = number(value); return milliseconds > 0 ? new Date(milliseconds).toISOString() : ''; }
function quoted(value: string) { return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"'); }
function equals(field: string, value: string) { return `CurrentValue.[${field}]="${quoted(value)}"`; }
function dateLiteral(iso: string) { return iso.slice(0, 10); }
function between(field: string, start: string, end: string) {
  return `AND(CurrentValue.[${field}]>=TODATE("${dateLiteral(start)}"),CurrentValue.[${field}]<TODATE("${dateLiteral(end)}"))`;
}
function all(...parts: string[]) { return parts.length === 1 ? parts[0] : `AND(${parts.join(',')})`; }

/** Derives a stable UUIDv4 from a non-secret salted hash for Feishu create idempotency. */
function idempotencyToken(key: string) {
  const hex = key.replace(/[^a-f0-9]/gi, '').padEnd(32, '0').slice(0, 32).toLowerCase();
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${['8', '9', 'a', 'b'][Number.parseInt(hex[16] || '0', 16) % 4]}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function sessionFromRecord(record: BitableRecord): OperationsChatSession | null {
  const fields = record.fields;
  if (text(fields[operationsFields.type]) !== 'CHAT_SESSION') return null;
  const recordKey = text(fields[operationsFields.uniqueKey]);
  const visitorHash = text(fields[operationsFields.visitorHash]);
  const sessionHash = text(fields[operationsFields.sessionHash]);
  const visitorFirstChatAt = isoFromMilliseconds(fields[operationsFields.visitorFirstChatAt]);
  const firstChatAt = isoFromMilliseconds(fields[operationsFields.firstChatAt]);
  const lastInteractionAt = isoFromMilliseconds(fields[operationsFields.lastInteractionAt]);
  if (!recordKey || !visitorHash || !sessionHash || !visitorFirstChatAt || !firstChatAt || !lastInteractionAt) return null;
  return {
    record_key: recordKey, visitor_hash: visitorHash, session_hash: sessionHash,
    visitor_first_chat_at: visitorFirstChatAt, first_chat_at: firstChatAt, last_interaction_at: lastInteractionAt,
    effective_turns: number(fields[operationsFields.effectiveTurns]), effective_seconds: number(fields[operationsFields.effectiveSeconds]),
    primary_topic: text(fields[operationsFields.primaryTopic]) as OperationsChatSession['primary_topic'] || null,
  };
}

function bookingFromRecord(record: BitableRecord): OperationsBookingSuccess | null {
  const fields = record.fields;
  if (text(fields[operationsFields.type]) !== 'BOOKING_SUCCESS') return null;
  const bookingHash = text(fields[operationsFields.uniqueKey]);
  const visitorHash = text(fields[operationsFields.visitorHash]);
  const sessionHash = text(fields[operationsFields.sessionHash]);
  const occurredAt = isoFromMilliseconds(fields[operationsFields.bookingSuccessAt]);
  return bookingHash && visitorHash && sessionHash && occurredAt ? { booking_hash: bookingHash, visitor_hash: visitorHash, session_hash: sessionHash, occurred_at: occurredAt } : null;
}

function sessionFields(input: OperationsChatSession): BitableFields {
  return {
    [operationsFields.type]: 'CHAT_SESSION',
    [operationsFields.visitorHash]: input.visitor_hash,
    [operationsFields.sessionHash]: input.session_hash,
    [operationsFields.uniqueKey]: input.record_key,
    [operationsFields.visitorFirstChatAt]: isoMilliseconds(input.visitor_first_chat_at),
    [operationsFields.firstChatAt]: isoMilliseconds(input.first_chat_at),
    [operationsFields.lastInteractionAt]: isoMilliseconds(input.last_interaction_at),
    [operationsFields.effectiveTurns]: input.effective_turns,
    [operationsFields.effectiveSeconds]: input.effective_seconds,
    ...(input.primary_topic ? { [operationsFields.primaryTopic]: input.primary_topic } : {}),
  };
}

const FUNNEL_TYPE_PREFIX = 'FUNNEL_';

function funnelFromRecord(record: BitableRecord): OperationsFunnelEvent | null {
  const fields = record.fields;
  const rawType = text(fields[operationsFields.type]);
  if (!rawType.startsWith(FUNNEL_TYPE_PREFIX)) return null;
  const eventType = rawType.slice(FUNNEL_TYPE_PREFIX.length);
  if (!validFunnelEventType(eventType)) return null;
  const eventKey = text(fields[operationsFields.uniqueKey]);
  const visitorHash = text(fields[operationsFields.visitorHash]);
  const sessionHash = text(fields[operationsFields.sessionHash]);
  const occurredAt = isoFromMilliseconds(fields[operationsFields.lastInteractionAt]);
  return eventKey && visitorHash && sessionHash && occurredAt
    ? { event_key: eventKey, event_type: eventType, visitor_hash: visitorHash, session_hash: sessionHash, occurred_at: occurredAt }
    : null;
}

function funnelFields(input: OperationsFunnelEvent): BitableFields {
  return {
    [operationsFields.type]: `${FUNNEL_TYPE_PREFIX}${input.event_type}`,
    [operationsFields.visitorHash]: input.visitor_hash,
    [operationsFields.sessionHash]: input.session_hash,
    [operationsFields.uniqueKey]: input.event_key,
    [operationsFields.lastInteractionAt]: isoMilliseconds(input.occurred_at),
  };
}

function bookingFields(input: OperationsBookingSuccess): BitableFields {
  return {
    [operationsFields.type]: 'BOOKING_SUCCESS',
    [operationsFields.visitorHash]: input.visitor_hash,
    [operationsFields.sessionHash]: input.session_hash,
    [operationsFields.uniqueKey]: input.booking_hash,
    [operationsFields.bookingSuccessAt]: isoMilliseconds(input.occurred_at),
  };
}

export class FeishuOperationsStore implements OperationsStore {
  private readonly serialWrites = new Map<string, Promise<void>>();

  constructor(private readonly api: OperationsBitableApi) {}

  private async listAll(filter: string) {
    const records: BitableRecord[] = [];
    let pageToken: string | undefined;
    do {
      const page = await this.api.listRecords({ filter, pageToken, pageSize: 100 });
      records.push(...page.items);
      pageToken = page.hasMore ? page.pageToken : undefined;
      if (page.hasMore && !pageToken) throw new Error('飞书分页响应缺少下一页标记');
    } while (pageToken);
    return records;
  }

  private async serial(key: string, operation: () => Promise<void>) {
    const previous = this.serialWrites.get(key) || Promise.resolve();
    const current = previous.catch(() => undefined).then(operation);
    this.serialWrites.set(key, current);
    try { await current; } finally { if (this.serialWrites.get(key) === current) this.serialWrites.delete(key); }
  }

  private async recordsForKey(key: string) {
    return this.listAll(equals(operationsFields.uniqueKey, key));
  }

  async recordChatSession(input: OperationsChatSession) {
    await this.serial(input.record_key, async () => {
      const existing = (await this.recordsForKey(input.record_key)).flatMap((record) => {
        const value = sessionFromRecord(record);
        return value ? [{ record, value }] : [];
      });
      const canonical = [...existing].sort((a, b) => b.value.effective_turns - a.value.effective_turns || b.value.last_interaction_at.localeCompare(a.value.last_interaction_at))[0];
      if (!canonical) {
        try {
          await this.api.createRecord({ fields: sessionFields(input), clientToken: idempotencyToken(input.record_key) });
          return;
        } catch (error) {
          // A request timeout can mean Feishu created the record but did not
          // return it. Re-read before allowing a later retry to create again.
          const recovered = (await this.recordsForKey(input.record_key)).map(sessionFromRecord).find(Boolean);
          if (recovered) return;
          throw error;
        }
      }
      const currentRecord = canonical.record;
      const next: OperationsChatSession = {
        ...input,
        visitor_first_chat_at: canonical.value.visitor_first_chat_at < input.visitor_first_chat_at ? canonical.value.visitor_first_chat_at : input.visitor_first_chat_at,
        first_chat_at: canonical.value.first_chat_at < input.first_chat_at ? canonical.value.first_chat_at : input.first_chat_at,
        last_interaction_at: canonical.value.last_interaction_at > input.last_interaction_at ? canonical.value.last_interaction_at : input.last_interaction_at,
        effective_turns: Math.max(canonical.value.effective_turns, input.effective_turns),
        effective_seconds: Math.max(canonical.value.effective_seconds, input.effective_seconds),
        primary_topic: input.primary_topic || canonical.value.primary_topic,
      };
      if (next.effective_turns === canonical.value.effective_turns && next.effective_seconds === canonical.value.effective_seconds && next.last_interaction_at === canonical.value.last_interaction_at && next.primary_topic === canonical.value.primary_topic) return;
      await this.api.updateRecord({ recordId: currentRecord.recordId, fields: sessionFields(next) });
    });
  }

  async recordBookingSuccess(input: OperationsBookingSuccess) {
    await this.serial(input.booking_hash, async () => {
      if ((await this.recordsForKey(input.booking_hash)).some((record) => bookingFromRecord(record))) return;
      try {
        await this.api.createRecord({ fields: bookingFields(input), clientToken: idempotencyToken(input.booking_hash) });
      } catch (error) {
        if ((await this.recordsForKey(input.booking_hash)).some((record) => bookingFromRecord(record))) return;
        throw error;
      }
    });
  }

  async recordFunnelEvent(input: OperationsFunnelEvent) {
    await this.serial(input.event_key, async () => {
      if ((await this.recordsForKey(input.event_key)).some((record) => funnelFromRecord(record))) return;
      try {
        await this.api.createRecord({ fields: funnelFields(input), clientToken: idempotencyToken(input.event_key) });
      } catch (error) {
        if ((await this.recordsForKey(input.event_key)).some((record) => funnelFromRecord(record))) return;
        throw error;
      }
    });
  }

  async overview(range: OperationsRange): Promise<OperationsOverview> {
    const sessions = (await this.listAll(all(equals(operationsFields.type, 'CHAT_SESSION'), between(operationsFields.lastInteractionAt, range.start_at, range.end_at)))).map(sessionFromRecord).filter((item): item is OperationsChatSession => Boolean(item));
    const bookings = (await this.listAll(all(equals(operationsFields.type, 'BOOKING_SUCCESS'), between(operationsFields.bookingSuccessAt, range.start_at, range.end_at)))).map(bookingFromRecord).filter((item): item is OperationsBookingSuccess => Boolean(item));
    const funnelTypes: OperationsFunnelEventType[] = ['CARD_DRAWN', 'QUIZ_COMPLETED', 'MIRROR_VIEWED', 'BOOKING_CTA_SHOWN', 'BOOKING_CTA_CLICKED'];
    let funnelEvents: OperationsFunnelEvent[] = [];
    try {
      const funnelTypeFilter = `OR(${funnelTypes.map((type) => equals(operationsFields.type, `${FUNNEL_TYPE_PREFIX}${type}`)).join(',')})`;
      funnelEvents = (await this.listAll(all(funnelTypeFilter, between(operationsFields.lastInteractionAt, range.start_at, range.end_at)))).map(funnelFromRecord).filter((item): item is OperationsFunnelEvent => Boolean(item));
    } catch { /* Funnel queries must never break core operations overview. */ }
    return summarizeOperations({ range, sessions, bookings, funnelEvents });
  }
}
