
create table public.whatsapp_contact (
  id uuid primary key default gen_random_uuid(),
  wa_id text not null unique,
  profile_name text,
  phone_number text,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint whatsapp_contact_wa_id_nonempty check (length(btrim(wa_id)) > 0)
);

create table public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references public.whatsapp_contact(id) on delete set null,
  meta_message_id text,
  from_number text,
  to_number text,
  direction text not null check (direction in ('inbound','outbound')),
  message_type text,
  text_body text,
  status text not null default 'received'
    check (status in ('received','accepted','sent','delivered','read','failed','deleted','unknown')),
  message_timestamp timestamptz,
  status_timestamp timestamptz,
  media_id text,
  meta_payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(meta_payload) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index whatsapp_messages_meta_message_id_uidx
  on public.whatsapp_messages (meta_message_id)
  where meta_message_id is not null;

create index whatsapp_messages_contact_timestamp_idx
  on public.whatsapp_messages (contact_id, message_timestamp desc);

create index whatsapp_messages_status_idx
  on public.whatsapp_messages (status);

create index whatsapp_contact_phone_number_idx
  on public.whatsapp_contact (phone_number);

alter table public.whatsapp_contact enable row level security;
alter table public.whatsapp_messages enable row level security;

revoke all on table public.whatsapp_contact from anon, authenticated;
revoke all on table public.whatsapp_messages from anon, authenticated;
grant all on table public.whatsapp_contact to service_role;
grant all on table public.whatsapp_messages to service_role;

comment on table public.whatsapp_contact is 'WhatsApp Cloud API contacts. Access is mediated by server-side Edge Functions; no public table grants.';
comment on table public.whatsapp_messages is 'WhatsApp Cloud API messages and status notifications. Access is mediated by server-side Edge Functions; no public table grants.';
