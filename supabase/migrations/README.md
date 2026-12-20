# WhatsApp schema migration ownership

This directory is the canonical migration source for the shared WhatsApp backend schema.

## Recovery record

On 2026-12-20, 16 historical migrations were restored from the read-only applied migration ledger in Supabase project `kvqukqlyzhokwmkyntad`. The two remaining live version/name pairs already existed in this repository:

- `20261201065908_allow_cta_url_interactive_presets.sql`
- `20261201072354_allow_pending_whatsapp_message_status.sql`

The recovered SQL contains the applied statement recorded by Supabase. It may not preserve the original source comments or formatting. No secret values were queried or copied.

## Important: secret-backed media worker schedule

`20261201050239_schedule_whatsapp_media_download_worker.sql` reads the `WHATSAPP_ACCESS_TOKEN` value from `public.my_env`, stores it in Supabase Vault, and schedules a cron request to the project's `whatsapp-media-worker` Edge Function. It contains no literal token, but it is environment-dependent and must not be run on a fresh project until the required secret is configured through a secure channel.

For isolated CI replay, use a local-only stub for this migration that creates the required extensions but does not read Vault or schedule any outbound HTTP request. Never alter the applied migration history in the live project.

## Ownership boundary

- This repository owns WhatsApp inbox, message, media, interactive-message, status-event, and TRX WhatsApp integration schema.
- `applestoree/trx-online-store` owns commerce/order schema and consumes the WhatsApp integration.
- Existing RLS and grants are preserved as historical source; security review and hardening are separate approved work.
