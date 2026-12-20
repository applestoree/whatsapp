
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
declare
  v_token text;
  v_job_id bigint;
begin
  select value into v_token
  from public.my_env
  where name = 'WHATSAPP_ACCESS_TOKEN'
  limit 1;

  if v_token is null or btrim(v_token) = '' then
    raise exception 'WHATSAPP_ACCESS_TOKEN is missing from public.my_env; media worker schedule was not created.';
  end if;

  perform vault.create_secret(
    v_token,
    'whatsapp_media_worker_token',
    'Bearer token used only by pg_cron to invoke the protected WhatsApp media worker.'
  );

  select jobid into v_job_id from cron.job where jobname = 'whatsapp-media-download-worker';
  if v_job_id is not null then
    perform cron.unschedule(v_job_id);
  end if;

  perform cron.schedule(
    'whatsapp-media-download-worker',
    '* * * * *',
    $job$
      select net.http_post(
        url := 'https://kvqukqlyzhokwmkyntad.supabase.co/functions/v1/whatsapp-media-worker',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || (
            select decrypted_secret
            from vault.decrypted_secrets
            where name = 'whatsapp_media_worker_token'
          )
        ),
        body := '{"limit":3}'::jsonb,
        timeout_milliseconds := 120000
      );
    $job$
  );
end $$;
