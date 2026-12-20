create table if not exists public.trx_whatsapp_config (
  id uuid primary key default gen_random_uuid(),
  environment text not null default 'production',
  phone_number_id text not null,
  graph_api_version text not null,
  webhook_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint trx_whatsapp_config_environment_unique unique (environment),
  constraint trx_whatsapp_config_environment_nonempty check (length(btrim(environment)) > 0),
  constraint trx_whatsapp_config_phone_number_id_nonempty check (length(btrim(phone_number_id)) > 0),
  constraint trx_whatsapp_config_graph_api_version_nonempty check (length(btrim(graph_api_version)) > 0)
);

alter table public.trx_whatsapp_config enable row level security;
revoke all on public.trx_whatsapp_config from anon, authenticated;