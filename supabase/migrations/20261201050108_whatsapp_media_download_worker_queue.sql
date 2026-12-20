
alter table public.whatsapp_messages
  add column if not exists media_download_attempts integer not null default 0,
  add column if not exists media_download_error text,
  add column if not exists media_download_next_attempt_at timestamptz,
  add column if not exists media_download_started_at timestamptz,
  add column if not exists media_downloaded_at timestamptz;

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_media_download_status_check;

alter table public.whatsapp_messages
  add constraint whatsapp_messages_media_download_status_check
  check (media_download_status = any (array['not_applicable','pending','processing','downloaded','failed','expired']::text[]));

alter table public.whatsapp_messages
  add constraint whatsapp_messages_media_download_attempts_nonnegative
  check (media_download_attempts >= 0);

create index if not exists whatsapp_messages_media_worker_idx
  on public.whatsapp_messages (media_download_next_attempt_at, created_at)
  where media_id is not null and media_download_status in ('pending','failed','processing');

create or replace function public.whatsapp_claim_pending_media(p_limit integer default 10)
returns setof public.whatsapp_messages
language plpgsql
security definer
set search_path = pg_catalog
as $$
begin
  if p_limit is null or p_limit < 1 or p_limit > 50 then
    raise exception 'p_limit must be between 1 and 50';
  end if;

  return query
  with candidates as (
    select m.id
    from public.whatsapp_messages m
    where m.media_id is not null
      and m.media_download_attempts < 5
      and (
        m.media_download_status = 'pending'
        or (m.media_download_status = 'failed' and coalesce(m.media_download_next_attempt_at, now()) <= now())
        or (m.media_download_status = 'processing' and m.media_download_started_at < now() - interval '15 minutes')
      )
    order by coalesce(m.media_download_next_attempt_at, m.created_at), m.created_at
    for update skip locked
    limit p_limit
  )
  update public.whatsapp_messages m
  set media_download_status = 'processing',
      media_download_attempts = m.media_download_attempts + 1,
      media_download_started_at = now(),
      media_download_error = null,
      updated_at = now()
  from candidates c
  where m.id = c.id
  returning m.*;
end;
$$;

revoke all on function public.whatsapp_claim_pending_media(integer) from public, anon, authenticated;
grant execute on function public.whatsapp_claim_pending_media(integer) to service_role;
comment on function public.whatsapp_claim_pending_media(integer) is
  'Atomically claims a bounded batch of inbound WhatsApp media for the service-role media download worker.';

