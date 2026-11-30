# 解忧小屋运营统计 API V1

## Consumer boundary

This endpoint is for the ASVA server only. Do not call it from an ASVA browser bundle and do not expose its bearer token. The endpoint intentionally does not grant ASVA browser CORS access.

The production schema change is the reviewed CloudBase migration at `cloudbase/migrations/20261130131000_operations_analytics.sql`; it is not executed by normal application startup.

## Request

`GET /api/admin/operations/overview?range=today|7d|30d`

Required header: `Authorization: Bearer <JIEYOU_OPERATIONS_API_TOKEN>`.

`range` defaults to `7d`. Calendar boundaries are fixed to `Asia/Shanghai`: `today` is the current local calendar day, while `7d` and `30d` include today plus the preceding 6 or 29 local calendar days. All event timestamps use the server receipt time.

`range` is optional and accepts exactly `today`, `7d`, or `30d`. The endpoint returns `200` only when every field below is present; numeric fields are JSON numbers (never `null`) and `primary_concern_categories` is always an array (possibly empty).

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
| `generated_at` | RFC 3339 UTC string | Server time at which the aggregate response was generated. |
| `timezone` | literal string | Always `Asia/Shanghai`. |
| `range.key` | string | The accepted range key: `today`, `7d`, or `30d`. |
| `range.timezone` | literal string | Always `Asia/Shanghai`. |
| `range.start_at` / `end_at` | RFC 3339 offset string | Half-open calendar window: `start_at <= event < end_at`. |
| `metrics.active_anonymous_visitors` | integer | Deduplicated hashed visitors with at least one valid user turn in the window. |
| `metrics.valid_chat_sessions` | integer | Deduplicated sessions with at least one valid user turn. A session is split after 30 minutes without a user interaction. |
| `metrics.average_effective_turns` | number | Mean deduplicated user turns per valid session. |
| `metrics.average_effective_interaction_seconds` | number | Mean active seconds per valid session; only consecutive user-turn gaps of 5 minutes or less count. |
| `metrics.successful_booking_visitors` | integer | Deduplicated visitors whose Feishu booking was saved successfully in the window, including direct bookings. |
| `metrics.chat_attributed_booking_visitors` | integer | Deduplicated successful-booking visitors that had an earlier valid chat turn in the same window. |
| `metrics.human_booking_conversion_rate` | number | `chat_attributed_booking_visitors / active_anonymous_visitors * 100`, rounded to two decimals. |
| `profiles.first_use_visitors` / `returning_visitors` | integer | Window chat visitors whose first retained user turn is in / before the window. |
| `profiles.primary_concern_categories` | array | Session-level final `TopicCode` aggregates. Each item is `{ code: TopicCode, sessions: integer, share: number }`; categories below three sessions are omitted. `TopicCode` is one of `EMOTION`, `CAREER`, `MONEY`, `INTIMACY`, `FAMILY`, `PARENTING`, `SELF_KNOWLEDGE`, `INTERPERSONAL`, `BODY_LIFE`, `OTHER`. `share` is category sessions divided by all valid sessions, on the same 0–100 scale. |

All percentages use `0–100`. A valid session has at least one real user chat message. A turn is one deduplicated effective user message. Effective duration sums only adjacent server-received user-message gaps of at most five minutes; longer gaps add zero seconds. The final server-side `TopicCode` of a session is its category. Categories with fewer than three sessions are omitted.

`successful_booking_visitors` counts all deduplicated successful Feishu bookings in the range, including a direct booking without chat. `chat_attributed_booking_visitors` additionally requires a prior valid chat turn in that same range. `human_booking_conversion_rate` is the latter divided by active anonymous visitors, avoiding a misleading rate above 100%.

First/revisit means first seen by the random browser-local visitor ID within the retained telemetry data, not a natural-person identity. Chat turns and booking events retain 180 days; after the retention cutoff, a returning browser can become “first use” again because its old anonymous event is no longer retained. The server stores only salted hashes, timestamps, bounded active seconds, and finite category codes—never message text, name, contact data, IP, or fingerprint. Direct-booking-only visitors appear in booking metrics but not chat-based profiles.

Event timestamps are assigned by the server on receipt. A session that crosses midnight contributes its turns to the corresponding event-time window; no synthetic session carry-over is added. Booking attribution is therefore always evaluated from events inside the same half-open window (`start_at <= event < end_at`).

## Consistency, errors, and caching

Operations writes are deliberately best-effort and bounded so they cannot delay or change a chat/booking result. A transient statistics-store outage can therefore omit an event; this endpoint is an operational aggregate, not a financial or user-facing source of truth. Replayed chat events and booking submissions use unique server-side hashes and do not increase the aggregate twice.

- `400`: invalid range.
- `401`: absent or invalid operations token.
- `503`: operations storage is disabled or unavailable.
- `500`: internal aggregate failure; response contains no storage detail.

Responses use `Cache-Control: no-store`. ASVA should cache successful aggregates in its own server for at most 60 seconds. Operations writes are best-effort and never change chat or booking results.
