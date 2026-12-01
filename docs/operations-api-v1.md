# 解忧小屋运营统计 API V1

## Consumer boundary

This endpoint is for the ASVA server only. Do not call it from an ASVA browser bundle and do not expose its bearer token. The endpoint intentionally does not grant ASVA browser CORS access.

运营数据存于现有飞书多维表格中的专用表“解忧小屋运营统计”，与真人预约表隔离。该表必须先由管理员按 [FEISHU.md](FEISHU.md) 建立；正常应用启动不会创建表、变更预约表或启用统计。

## Request

`GET /api/admin/operations/overview?range=today|7d|30d`

Required header: `Authorization: Bearer <JIEYOU_OPERATIONS_API_TOKEN>`.

`range` defaults to `7d`. Calendar boundaries are fixed to `Asia/Shanghai`: `today` is the current local calendar day, while `7d` and `30d` include today plus the preceding 6 or 29 local calendar days. `range` accepts exactly `today`, `7d`, or `30d`.

## Response

```json
{
  "schema_version": "operations.v1",
  "generated_at": "2026-11-30T00:00:00.000Z",
  "timezone": "Asia/Shanghai",
  "range": { "key": "7d", "timezone": "Asia/Shanghai", "start_at": "2026-11-24T00:00:00+08:00", "end_at": "2026-12-01T00:00:00+08:00" },
  "metrics": {
    "active_anonymous_visitors": 0,
    "valid_chat_sessions": 0,
    "average_effective_turns": 0,
    "average_effective_interaction_seconds": 0,
    "successful_booking_visitors": 0,
    "chat_attributed_booking_visitors": 0,
    "human_booking_conversion_rate": 0
  },
  "profiles": { "first_use_visitors": 0, "returning_visitors": 0, "primary_concern_categories": [] }
}
```

| Field | Type | Meaning |
| --- | --- | --- |
| `schema_version` | literal string | Always `operations.v1`. |
| `generated_at` | RFC 3339 UTC string | Aggregate response generation time. |
| `timezone` | literal string | Always `Asia/Shanghai`. |
| `range.key` | string | Accepted range: `today`, `7d`, or `30d`. |
| `range.timezone` | literal string | Always `Asia/Shanghai`. |
| `range.start_at` / `end_at` | RFC 3339 offset string | Half-open calendar window: `start_at <= event < end_at`. |
| `metrics.active_anonymous_visitors` | integer | Deduplicated hashed visitors with a saved valid chat session in the window. |
| `metrics.valid_chat_sessions` | integer | Deduplicated saved sessions with at least one user message; the browser starts a new session after 30 quiet minutes. |
| `metrics.average_effective_turns` | number | Mean saved effective user-message total per valid session. |
| `metrics.average_effective_interaction_seconds` | number | Mean saved active seconds per valid session; a user-message gap over five minutes adds zero. |
| `metrics.successful_booking_visitors` | integer | Deduplicated visitors with a confirmed Feishu booking saved in the window, including direct bookings. |
| `metrics.chat_attributed_booking_visitors` | integer | Successful-booking visitors with an earlier saved chat session in the same window. |
| `metrics.human_booking_conversion_rate` | number | `chat_attributed_booking_visitors / active_anonymous_visitors * 100`, rounded to two decimals. |
| `profiles.first_use_visitors` / `returning_visitors` | integer | Window chat visitors whose retained browser-local first-chat time is in / before the window. |
| `profiles.primary_concern_categories` | array | `{ code: TopicCode, sessions: integer, share: number }`; categories below three sessions are omitted. |

All percentages use `0–100`; numbers are never `null`; `primary_concern_categories` is always an array. `TopicCode` is one of `EMOTION`, `CAREER`, `MONEY`, `INTIMACY`, `FAMILY`, `PARENTING`, `SELF_KNOWLEDGE`, `INTERPERSONAL`, `BODY_LIFE`, or `OTHER`. `share` is category sessions divided by all valid sessions on the same 0–100 scale.

## Collection and approximation boundary

The H5 generates a random browser-local visitor ID and a separate session ID. It sends no IP address, fingerprint, message body, profile information, name, contact information, appointment content, or server secret. The backend salts and hashes IDs before writing the dedicated Bitable table.

The first effective user message starts a session record. The browser sends a cumulative checkpoint after turn 1 and then each additional three turns; `pagehide` attempts a final upload, while failed checkpoints remain in browser storage for retry on the next launch. A checkpoint update is idempotent: the server keeps the largest saved cumulative turn/duration total for its unique session key. A delayed or failed checkpoint is not counted until Feishu has acknowledged it.

Consequently, these are operational, approximate aggregates: an abrupt offline close can omit its last one or two turns, and a cross-day session belongs to the window of its last successfully saved interaction. The H5 measures the active gap locally and caps each adjacent user-message gap at five minutes. The API does not claim an unsaved browser event was persisted.

`successful_booking_visitors` includes every successful booking in the window. A booking is written to the statistics table only after the original Feishu appointment write has returned success; a server-issued receipt prevents an arbitrary browser request from inventing a booking event. A direct booking has no preceding chat and therefore does not increase `chat_attributed_booking_visitors` or the conversion numerator.

The aggregation reads only two filtered, paginated record sets in the requested window: chat records by `最后互动时间`, and booking records by `预约成功时间`. It does not run an unfiltered whole-table scan. Retention is 180 days by operational policy; no Cron is enabled. An administrator must execute and verify the documented manual cleanup before records exceed that window.

## Security, errors, and caching

`OPERATIONS_ENABLED` defaults to `false`. The endpoint requires the separate `OPERATIONS_API_TOKEN`; it never accepts `DEV_TOKEN` as an alternative. The token and `OPERATIONS_HASH_SECRET` are server-only values. The response contains aggregates only, never hashed IDs, record IDs, or raw Bitable fields.

- `400`: invalid range or malformed browser telemetry.
- `401`: missing or invalid operations bearer token.
- `503`: operations storage is disabled or unavailable.
- `500`: aggregate query failed; response contains no storage detail.

Responses use `Cache-Control: no-store`. ASVA may cache a successful aggregate server-side for at most 60 seconds. Statistics writes are asynchronous from chat and booking; their failure never changes a chat reply or an appointment outcome.
