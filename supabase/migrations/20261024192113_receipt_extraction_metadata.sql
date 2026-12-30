-- Local-only preparation for structured receipt extraction.
-- The raw model response is retained alongside the user-confirmed fields so
-- expense records remain auditable without exposing the OpenAI secret client-side.
alter table public.trip_expenses
  add column if not exists receipt_vendor text,
  add column if not exists receipt_date date,
  add column if not exists receipt_extraction jsonb;
