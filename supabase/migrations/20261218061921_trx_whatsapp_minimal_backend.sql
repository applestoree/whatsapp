create table if not exists public.trx_whatsapp_contacts (
  id uuid primary key default gen_random_uuid(),
  wa_id text not null unique,
  profile_name text,
  phone_number text,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trx_whatsapp_contacts_wa_id_nonempty check (length(btrim(wa_id)) > 0)
);

create table if not exists public.trx_whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references public.trx_whatsapp_contacts(id) on delete set null,
  meta_message_id text unique,
  from_number text,
  to_number text,
  direction text not null,
  message_type text,
  text_body text,
  status text not null default 'received',
  message_timestamp timestamptz,
  status_timestamp timestamptz,
  meta_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trx_whatsapp_messages_direction_check check (direction in ('inbound','outbound')),
  constraint trx_whatsapp_messages_status_check check (status in ('received','pending','accepted','sent','delivered','read','failed','unknown')),
  constraint trx_whatsapp_messages_payload_object check (jsonb_typeof(meta_payload) = 'object')
);

create index if not exists trx_whatsapp_messages_contact_idx on public.trx_whatsapp_messages(contact_id, created_at desc);
create index if not exists trx_whatsapp_messages_status_idx on public.trx_whatsapp_messages(status, created_at desc);

alter table public.trx_whatsapp_contacts enable row level security;
alter table public.trx_whatsapp_messages enable row level security;

revoke all on public.trx_whatsapp_contacts from anon, authenticated;
revoke all on public.trx_whatsapp_messages from anon, authenticated;