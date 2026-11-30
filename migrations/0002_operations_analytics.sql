-- Aggregated operations source. It deliberately contains no chat body, name,
-- contact detail, browser fingerprint, IP address, or raw browser identifier.
CREATE TABLE IF NOT EXISTS public.jieyou_operations_chat_turns (
  event_id TEXT PRIMARY KEY,
  visitor_hash TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL,
  active_seconds INTEGER NOT NULL DEFAULT 0 CHECK (active_seconds >= 0 AND active_seconds <= 300),
  primary_topic TEXT NULL CHECK (primary_topic IN ('EMOTION','CAREER','MONEY','INTIMACY','FAMILY','PARENTING','SELF_KNOWLEDGE','INTERPERSONAL','BODY_LIFE','OTHER'))
);
CREATE INDEX IF NOT EXISTS idx_jieyou_operations_turns_time ON public.jieyou_operations_chat_turns (occurred_at);
CREATE INDEX IF NOT EXISTS idx_jieyou_operations_turns_visitor_time ON public.jieyou_operations_chat_turns (visitor_hash, occurred_at);
CREATE INDEX IF NOT EXISTS idx_jieyou_operations_turns_session_time ON public.jieyou_operations_chat_turns (session_hash, occurred_at);

CREATE TABLE IF NOT EXISTS public.jieyou_operations_booking_success (
  booking_hash TEXT PRIMARY KEY,
  visitor_hash TEXT NOT NULL,
  session_hash TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_jieyou_operations_bookings_time ON public.jieyou_operations_booking_success (occurred_at);
CREATE INDEX IF NOT EXISTS idx_jieyou_operations_bookings_visitor_time ON public.jieyou_operations_booking_success (visitor_hash, occurred_at);

ALTER TABLE public.jieyou_operations_chat_turns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.jieyou_operations_booking_success ENABLE ROW LEVEL SECURITY;
-- Make a reviewed, interrupted migration safe to re-run. These policies belong
-- only to the two tables created above; no existing application policy changes.
DROP POLICY IF EXISTS jieyou_operations_turns_service_policy ON public.jieyou_operations_chat_turns;
DROP POLICY IF EXISTS jieyou_operations_bookings_service_policy ON public.jieyou_operations_booking_success;
CREATE POLICY jieyou_operations_turns_service_policy ON public.jieyou_operations_chat_turns FOR ALL TO service_role USING (true) WITH CHECK (true);
CREATE POLICY jieyou_operations_bookings_service_policy ON public.jieyou_operations_booking_success FOR ALL TO service_role USING (true) WITH CHECK (true);
