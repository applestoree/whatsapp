# GAP-02 Implementation Notes

## Architecture

- Frontend reads and manages local contacts/messages through the Supabase Client.
- `whatsapp-messages` only accepts `send_text` and `send_message`; it no longer exposes contacts/messages CRUD routes.
- `whatsapp-webhook` remains the Meta webhook receiver and status reconciler.
- Meta access tokens remain in Edge Function secrets, never in Vite frontend variables.

## Message sending contract

All send responses use `success`, `data`, and `error`.

The client must provide a unique `idempotency_key` (1-128 characters). The backend hashes the normalized recipient, message type, and payload and stores the hash inside `whatsapp_messages.meta_payload.idempotency.payload_hash`; no extra fingerprint column is required.

- Same key + same payload: return the prior record without sending again.
- Same key + different payload: HTTP 409.
- A legacy idempotency record without a fingerprint: HTTP 409 and manual verification; it is never resent.
- A timeout/network interruption: status `unknown`, HTTP 504, no automatic retry.
- Meta rejection: status `failed`, HTTP 502.
- A successful Meta response must include a WAMID before status becomes `accepted`.

## Contacts

The send function checks `whatsapp_contact.wa_id` before creating an outbound message. It never creates or upserts a contact during send. Idempotency replay is resolved before checking current contact existence, so an already-recorded request can be safely replayed.

## Status reconciliation

WAMID remains the primary Meta message identifier. The existing webhook event deduplication and timestamp/rank reconciliation are retained and extended to recognize `pending`. `biz_opaque_callback_data` is intentionally not sent or consumed until support for the deployed Cloud API version and relevant webhook payloads is verified against official Meta documentation.

## Database privileges

The migration adds `pending` to the message status constraint. It narrows INSERT/UPDATE column privileges on `whatsapp_messages` for `anon` and `authenticated`, while retaining public SELECT/DELETE and local-content INSERT/UPDATE. A trigger forces public inserts to use a local status and prevents public updates from changing system-managed delivery fields. The public RLS policy remains unchanged. service_role continues to manage system fields.

Apply migrations before deploying the Edge Function. This repository change does not itself deploy or alter the production Supabase project.

## Frontend environment

Use `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the frontend. These values are public. Never expose Meta access tokens or Supabase service-role/secret keys in Vite variables.
