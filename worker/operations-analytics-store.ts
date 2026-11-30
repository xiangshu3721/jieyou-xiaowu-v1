import {
  ACTIVE_GAP_SECONDS, type OperationsBookingSuccess, type OperationsChatTurn, type OperationsOverview, type OperationsRange, type OperationsStore,
} from '../server/operations-analytics.js';

export interface CloudBaseOperationsEnv { CLOUDBASE_APIKEY?: string; CLOUDBASE_ENV_ID?: string; CLOUDBASE_API_ENDPOINT?: string; }
type SqlRow = Record<string, unknown>;
const turnsTable = 'jieyou_operations_chat_turns';
const bookingsTable = 'jieyou_operations_booking_success';

function sql(value: string) { return `'${value.replaceAll("'", "''")}'`; }
function rows(value: unknown) { return Array.isArray(value) ? value as SqlRow[] : []; }
function numberValue(value: unknown) { return typeof value === 'number' && Number.isFinite(value) ? value : Number(value) || 0; }

export class CloudBaseOperationsStore implements OperationsStore {
  constructor(private readonly env: CloudBaseOperationsEnv) {}
  private async execute(statement: string) {
    const envId = this.env.CLOUDBASE_ENV_ID?.trim(); const apiKey = this.env.CLOUDBASE_APIKEY?.trim();
    if (!envId || !apiKey) throw new Error('运营统计存储未配置');
    const endpoint = this.env.CLOUDBASE_API_ENDPOINT || `https://${envId}.api.tcloudbasegateway.com/v1/rdb/exec-pgsql`;
    const response = await fetch(endpoint, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ sql: statement, role: 'cloudbase_postgres' }) });
    const payload = await response.json().catch(() => null) as unknown;
    if (!response.ok || (payload && !Array.isArray(payload) && typeof payload === 'object' && 'code' in payload)) throw new Error('运营统计存储请求失败');
    return payload;
  }
  async recordChatTurn(input: Omit<OperationsChatTurn, 'active_seconds'>) {
    await this.execute(`WITH previous AS (SELECT occurred_at FROM public.${turnsTable} WHERE session_hash = ${sql(input.session_hash)} ORDER BY occurred_at DESC LIMIT 1) INSERT INTO public.${turnsTable} (event_id, visitor_hash, session_hash, occurred_at, active_seconds, primary_topic) SELECT ${sql(input.event_id)}, ${sql(input.visitor_hash)}, ${sql(input.session_hash)}, ${sql(input.occurred_at)}::timestamptz, CASE WHEN (SELECT occurred_at FROM previous) IS NULL THEN 0 WHEN EXTRACT(EPOCH FROM (${sql(input.occurred_at)}::timestamptz - (SELECT occurred_at FROM previous))) BETWEEN 0 AND ${ACTIVE_GAP_SECONDS} THEN EXTRACT(EPOCH FROM (${sql(input.occurred_at)}::timestamptz - (SELECT occurred_at FROM previous)))::integer ELSE 0 END, ${input.primary_topic ? sql(input.primary_topic) : 'NULL'} ON CONFLICT (event_id) DO NOTHING`);
  }
  async recordBookingSuccess(input: OperationsBookingSuccess) {
    await this.execute(`INSERT INTO public.${bookingsTable} (booking_hash, visitor_hash, session_hash, occurred_at) VALUES (${sql(input.booking_hash)}, ${sql(input.visitor_hash)}, ${sql(input.session_hash)}, ${sql(input.occurred_at)}::timestamptz) ON CONFLICT (booking_hash) DO NOTHING`);
  }
  async overview(range: OperationsRange): Promise<OperationsOverview> {
    const start = sql(range.start_at); const end = sql(range.end_at);
    const result = rows(await this.execute(`WITH turns AS (SELECT * FROM public.${turnsTable} WHERE occurred_at >= ${start}::timestamptz AND occurred_at < ${end}::timestamptz), sessions AS (SELECT session_hash, visitor_hash, count(*) AS turns, sum(active_seconds) AS seconds, (array_agg(primary_topic ORDER BY occurred_at DESC) FILTER (WHERE primary_topic IS NOT NULL))[1] AS topic FROM turns GROUP BY session_hash, visitor_hash), visitors AS (SELECT DISTINCT visitor_hash FROM turns), bookings AS (SELECT * FROM public.${bookingsTable} WHERE occurred_at >= ${start}::timestamptz AND occurred_at < ${end}::timestamptz), attributed AS (SELECT DISTINCT b.visitor_hash FROM bookings b WHERE EXISTS (SELECT 1 FROM turns t WHERE t.visitor_hash = b.visitor_hash AND t.occurred_at < b.occurred_at)), first_seen AS (SELECT visitor_hash, min(occurred_at) AS first_at FROM public.${turnsTable} GROUP BY visitor_hash) SELECT (SELECT count(*) FROM visitors) AS active_visitors, (SELECT count(*) FROM sessions) AS sessions, (SELECT coalesce(avg(turns), 0) FROM sessions) AS avg_turns, (SELECT coalesce(avg(seconds), 0) FROM sessions) AS avg_seconds, (SELECT count(DISTINCT visitor_hash) FROM bookings) AS booking_visitors, (SELECT count(*) FROM attributed) AS attributed_visitors, (SELECT count(*) FROM visitors v JOIN first_seen f USING (visitor_hash) WHERE f.first_at >= ${start}::timestamptz) AS first_visitors, (SELECT count(*) FROM visitors v JOIN first_seen f USING (visitor_hash) WHERE f.first_at < ${start}::timestamptz) AS returning_visitors`));
    const row = result[0] || {};
    const categoryRows = rows(await this.execute(`WITH turns AS (SELECT * FROM public.${turnsTable} WHERE occurred_at >= ${start}::timestamptz AND occurred_at < ${end}::timestamptz), latest AS (SELECT DISTINCT ON (session_hash) session_hash, primary_topic FROM turns WHERE primary_topic IS NOT NULL ORDER BY session_hash, occurred_at DESC) SELECT primary_topic AS code, count(*) AS sessions FROM latest GROUP BY primary_topic HAVING count(*) >= 3 ORDER BY sessions DESC`));
    const active = numberValue(row.active_visitors); const attributed = numberValue(row.attributed_visitors);
    return { schema_version: 'operations.v1', generated_at: new Date().toISOString(), timezone: range.timezone, range, metrics: { active_anonymous_visitors: active, valid_chat_sessions: numberValue(row.sessions), average_effective_turns: Number(numberValue(row.avg_turns).toFixed(2)), average_effective_interaction_seconds: Number(numberValue(row.avg_seconds).toFixed(2)), successful_booking_visitors: numberValue(row.booking_visitors), chat_attributed_booking_visitors: attributed, human_booking_conversion_rate: active ? Number((attributed / active * 100).toFixed(2)) : 0 }, profiles: { first_use_visitors: numberValue(row.first_visitors), returning_visitors: numberValue(row.returning_visitors), primary_concern_categories: categoryRows.map((item) => ({ code: String(item.code) as OperationsOverview['profiles']['primary_concern_categories'][number]['code'], sessions: numberValue(item.sessions), share: numberValue(row.sessions) ? Number((numberValue(item.sessions) / numberValue(row.sessions) * 100).toFixed(2)) : 0 })) } };
  }
  async pruneExpired(cutoff: string) {
    const output = rows(await this.execute(`WITH removed_turns AS (DELETE FROM public.${turnsTable} WHERE occurred_at < ${sql(cutoff)}::timestamptz RETURNING 1), removed_bookings AS (DELETE FROM public.${bookingsTable} WHERE occurred_at < ${sql(cutoff)}::timestamptz RETURNING 1) SELECT (SELECT count(*) FROM removed_turns) + (SELECT count(*) FROM removed_bookings) AS removed`));
    return numberValue(output[0]?.removed);
  }
}

export function createCloudBaseOperationsStore(env: CloudBaseOperationsEnv) {
  return env.CLOUDBASE_APIKEY && env.CLOUDBASE_ENV_ID ? new CloudBaseOperationsStore(env) : null;
}
