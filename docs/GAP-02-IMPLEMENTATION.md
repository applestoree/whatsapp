# GAP-02 Implementation Notes

## Architecture
- Frontend reads and manages contacts/messages through the Supabase Client.
- `whatsapp-messages` accepts only `send_text` and `send_message`; it does not expose contacts/messages CRUD routes.
- `whatsapp-webhook` remains the Meta webhook receiver and status reconciler.
- Meta access tokens remain in Edge Function secrets, never in Vite frontend variables.

## Message sending contract
All send responses use `success`, `data`, and `error`.

The client must provide a unique `idempotency_key` (1-128 characters). The backend hashes the normalized recipient, message type, and payload and stores the hash in `whatsapp_messages.meta_payload.idempotency.payload_hash`.

- Same key + same payload: return the prior record without sending again.
- Same key + different payload: HTTP 409.
- A legacy idempotency record without a fingerprint: HTTP 409 and manual verification; it is never resent.
- A timeout/network interruption: status `unknown`, HTTP 504, no automatic retry.
- Meta rejection: status `failed`, HTTP 502.
- A successful Meta response must include a WAMID before status becomes `accepted`.

## Contacts
The send function checks `whatsapp_contact.wa_id` before creating an outbound message. It never creates or upserts a contact during send. Idempotency replay is resolved before checking current contact existence.

## Interactive messages
- Reply Buttons, List, Product, Product List, Flow, and CTA URL payloads are validated before sending.
- Session interactive messages require an inbound customer message within the preceding 24-hour customer-service window.
- Approved template messages (`type=template`) are not blocked by the session-only window check.
- Inbound interactive replies are linked to outbound messages through `context.id`, with both webhook-side and outbound-side reconciliation for race conditions.
- Flow `nfm_reply.name` is not treated as a guaranteed Flow identity; original Meta payload and response data are preserved.

## Status reconciliation
WAMID remains the primary Meta message identifier. Webhook status events are deduplicated and reconciled using event timestamps and status rank. The implementation retains inline status reconciliation and does not introduce a database RPC dependency.

## Database and access model
- Public Full Access remains the locked access model.
- Existing public table/column grants, RLS policies, and CORS behavior are not changed by this integration.
- `verify_jwt=false` remains configured for `whatsapp-messages` and `whatsapp-webhook`; the webhook continues to verify Meta's HMAC signature internally.
- Migration `20261201140000_allow_pending_whatsapp_message_status.sql` adds `pending` to the existing `whatsapp_messages_status_check` values. It does not alter grants, RLS, or policies.
- The previously proposed GAP-02 migration that narrowed public column grants and added a trigger was excluded because it conflicted with the locked Public Full Access decision.
- Migration `20261201065908_allow_cta_url_interactive_presets.sql` extends the interactive preset constraint to include `cta_url`; it is already present in the production migration history.

Apply the pending-status migration before deploying the integrated Edge Functions. Merging this repository PR does not itself deploy or alter the production Supabase project.

## Frontend environment
Use `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` in the frontend. These values are public. Never expose Meta access tokens or Supabase service-role/secret keys in Vite variables.
