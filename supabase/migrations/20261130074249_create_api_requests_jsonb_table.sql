
create table public.api_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  collection text,
  request jsonb not null default '{}'::jsonb,
  params jsonb not null default '[]'::jsonb,
  "authorization" jsonb not null default '{}'::jsonb,
  headers jsonb not null default '[]'::jsonb,
  body jsonb not null default '{}'::jsonb,
  script jsonb not null default '{}'::jsonb,
  test jsonb not null default '{}'::jsonb,
  setting jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint api_requests_request_object check (jsonb_typeof(request) = 'object'),
  constraint api_requests_params_array check (jsonb_typeof(params) = 'array'),
  constraint api_requests_authorization_object check (jsonb_typeof("authorization") = 'object'),
  constraint api_requests_headers_array check (jsonb_typeof(headers) = 'array'),
  constraint api_requests_body_object check (jsonb_typeof(body) = 'object'),
  constraint api_requests_script_object check (jsonb_typeof(script) = 'object'),
  constraint api_requests_test_object check (jsonb_typeof(test) = 'object'),
  constraint api_requests_setting_object check (jsonb_typeof(setting) = 'object')
);

create index api_requests_collection_idx on public.api_requests (collection);
create index api_requests_updated_at_idx on public.api_requests (updated_at desc);

alter table public.api_requests enable row level security;
revoke all on table public.api_requests from anon, authenticated;
grant all on table public.api_requests to service_role;
