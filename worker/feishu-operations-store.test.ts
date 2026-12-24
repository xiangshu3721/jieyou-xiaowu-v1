import { describe, expect, it } from 'vitest';
import { FeishuOperationsStore, operationsFields, type BitableRecord, type OperationsBitableApi } from './feishu-operations-store.js';
import { operationsRange } from '../server/operations-analytics.js';

const at = '2026-11-25T01:00:00.000Z';
const session = (turns = 1, seconds = 0) => ({
  record_key: 'ops_session_key', visitor_hash: 'ops_visitor_hash', session_hash: 'ops_session_hash',
  visitor_first_chat_at: at, first_chat_at: at, last_interaction_at: at,
  effective_turns: turns, effective_seconds: seconds, primary_topic: 'CAREER' as const,
});

function record(id: string, fields: Record<string, unknown>): BitableRecord { return { recordId: id, fields }; }

describe('Feishu operations store', () => {
  it('uses a stable client token and recovers a timed-out create without a duplicate', async () => {
    const records: BitableRecord[] = [];
    const createTokens: string[] = [];
    const api: OperationsBitableApi = {
      listRecords: async ({ filter }) => ({ items: filter.includes('ops_session_key') ? records : [], hasMore: false }),
      createRecord: async ({ fields, clientToken }) => {
        createTokens.push(clientToken); records.push(record('rec-session', fields));
        throw new Error('response lost after write');
      },
      updateRecord: async () => undefined,
    };
    await new FeishuOperationsStore(api).recordChatSession(session());
    expect(records).toHaveLength(1);
    expect(createTokens[0]).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(JSON.stringify(records[0].fields)).not.toContain('content');
  });

  it('serializes concurrent cumulative checkpoints and never adds turns twice', async () => {
    const records: BitableRecord[] = [];
    const updates: Record<string, unknown>[] = [];
    const api: OperationsBitableApi = {
      listRecords: async ({ filter }) => ({ items: filter.includes('ops_session_key') ? records : [], hasMore: false }),
      createRecord: async ({ fields }) => {
        const created = record('rec-session', fields); records.push(created); return created;
      },
      updateRecord: async ({ recordId, fields }) => {
        updates.push(fields); const target = records.find((item) => item.recordId === recordId); if (target) target.fields = fields;
      },
    };
    const store = new FeishuOperationsStore(api);
    await Promise.all([store.recordChatSession(session(1)), store.recordChatSession(session(4, 180))]);
    expect(records).toHaveLength(1);
    expect(records[0].fields[operationsFields.effectiveTurns]).toBe(4);
    expect(records[0].fields[operationsFields.effectiveSeconds]).toBe(180);
    expect(updates).toHaveLength(1);
  });

  it('uses bounded, filtered pagination for overview aggregation', async () => {
    const now = Date.parse(at);
    const pages: string[] = [];
    const api: OperationsBitableApi = {
      listRecords: async ({ filter, pageToken }) => {
        pages.push(filter);
        if (filter.includes('CHAT_SESSION')) {
          if (!pageToken) return { items: [record('rec-a', { [operationsFields.type]: 'CHAT_SESSION', [operationsFields.uniqueKey]: 'session-a', [operationsFields.visitorHash]: 'visitor-a', [operationsFields.sessionHash]: 'session-a', [operationsFields.visitorFirstChatAt]: now, [operationsFields.firstChatAt]: now, [operationsFields.lastInteractionAt]: now, [operationsFields.effectiveTurns]: 2, [operationsFields.effectiveSeconds]: 60, [operationsFields.primaryTopic]: 'CAREER' })], hasMore: true, pageToken: 'next-session' };
          return { items: [record('rec-b', { [operationsFields.type]: 'CHAT_SESSION', [operationsFields.uniqueKey]: 'session-b', [operationsFields.visitorHash]: 'visitor-b', [operationsFields.sessionHash]: 'session-b', [operationsFields.visitorFirstChatAt]: now, [operationsFields.firstChatAt]: now, [operationsFields.lastInteractionAt]: now, [operationsFields.effectiveTurns]: 1, [operationsFields.effectiveSeconds]: 0, [operationsFields.primaryTopic]: 'CAREER' })], hasMore: false };
        }
        return { items: [record('rec-booking', { [operationsFields.type]: 'BOOKING_SUCCESS', [operationsFields.uniqueKey]: 'booking-a', [operationsFields.visitorHash]: 'visitor-a', [operationsFields.sessionHash]: 'session-a', [operationsFields.bookingSuccessAt]: now + 1_000 })], hasMore: false };
      },
      createRecord: async () => { throw new Error('not used'); }, updateRecord: async () => undefined,
    };
    const overview = await new FeishuOperationsStore(api).overview(operationsRange('7d', new Date('2026-11-30T12:00:00+08:00')));
    expect(overview.metrics).toMatchObject({ active_anonymous_visitors: 2, valid_chat_sessions: 2, chat_attributed_booking_visitors: 1, human_booking_conversion_rate: 50 });
    expect(pages).toHaveLength(4);
    expect(pages[0]).toContain('最后互动时间');
    expect(pages[0]).toContain('TODATE("2026-11-24")');
    expect(pages[0]).toContain('TODATE("2026-12-01")');
    expect(pages[2]).toContain('预约成功时间');
    expect(pages[2]).toContain('TODATE("2026-11-24")');
    expect(pages[3]).toContain('FUNNEL_CARD_DRAWN');
    expect(pages[3]).toContain('最后互动时间');
  });

  it('parses Feishu numeric strings and aggregates one real-shaped session', async () => {
    const now = Date.parse(at);
    const filters: string[] = [];
    const api: OperationsBitableApi = {
      listRecords: async ({ filter }) => {
        filters.push(filter);
        if (filter.includes('CHAT_SESSION')) {
          return {
            items: [record('rec-synthetic', {
              [operationsFields.type]: 'CHAT_SESSION',
              [operationsFields.uniqueKey]: 'synthetic-session',
              [operationsFields.visitorHash]: 'synthetic-visitor',
              [operationsFields.sessionHash]: 'synthetic-session-hash',
              [operationsFields.visitorFirstChatAt]: String(now),
              [operationsFields.firstChatAt]: String(now),
              [operationsFields.lastInteractionAt]: String(now),
              [operationsFields.effectiveTurns]: '1',
              [operationsFields.effectiveSeconds]: '30',
              [operationsFields.primaryTopic]: 'CAREER',
            })],
            hasMore: false,
          };
        }
        return { items: [], hasMore: false };
      },
      createRecord: async () => { throw new Error('not used'); },
      updateRecord: async () => undefined,
    };
    const overview = await new FeishuOperationsStore(api).overview(operationsRange('today', new Date('2026-11-25T12:00:00+08:00')));
    expect(overview.metrics).toMatchObject({ active_anonymous_visitors: 1, valid_chat_sessions: 1, average_effective_turns: 1, average_effective_interaction_seconds: 30 });
    expect(filters[0]).toContain('TODATE("2026-11-25")');
    expect(filters[0]).toContain('TODATE("2026-11-26")');
  });
});
