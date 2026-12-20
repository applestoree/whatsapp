
alter table public.whatsapp_messages
  add column if not exists idempotency_key text;

create unique index if not exists whatsapp_messages_idempotency_key_uidx
  on public.whatsapp_messages (idempotency_key)
  where idempotency_key is not null;

create table if not exists public.whatsapp_message_status_events (
  id uuid primary key default gen_random_uuid(),
  meta_message_id text not null,
  status text not null check (status in ('sent','delivered','read','failed')),
  status_timestamp timestamptz,
  recipient_id text,
  errors jsonb not null default '[]'::jsonb,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  check (jsonb_typeof(errors) = 'array'),
  check (jsonb_typeof(payload) = 'object')
);

create unique index if not exists whatsapp_message_status_events_dedupe_uidx
  on public.whatsapp_message_status_events
  (meta_message_id, status, coalesce(status_timestamp, '-infinity'::timestamptz));

create index if not exists whatsapp_message_status_events_pending_idx
  on public.whatsapp_message_status_events (meta_message_id, status_timestamp)
  where processed_at is null;

alter table public.whatsapp_message_status_events enable row level security;
revoke all on public.whatsapp_message_status_events from anon, authenticated;
grant all on public.whatsapp_message_status_events to service_role;
