create table if not exists public.support_email_deliveries (
  id uuid primary key default gen_random_uuid(),
  resend_email_id text not null unique,
  inbound_message_id text,
  status text not null default 'processing' check (status in ('processing', 'forwarded', 'failed', 'uncertain', 'ignored')),
  attempt_count integer not null default 1 check (attempt_count > 0),
  forwarded_email_id text,
  last_error_code text,
  last_error_status integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  forwarded_at timestamptz
);

alter table public.support_email_deliveries enable row level security;
alter table public.support_email_deliveries force row level security;

revoke all on table public.support_email_deliveries from anon, authenticated;
grant select, insert, update on table public.support_email_deliveries to service_role;

create index if not exists support_email_deliveries_status_updated_idx
  on public.support_email_deliveries (status, updated_at);
