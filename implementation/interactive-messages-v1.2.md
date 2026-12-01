# Implementation v1.2 — WhatsApp Interactive Messages

- Requirement: Final Requirement v1.2 (locked)
- Plan: Implementation Plan v1.1 (locked)
- Branch: `feature/interactive-messages-v1.2`
- Baseline: `whatsapp-messages` v11; `whatsapp-webhook` v14
- Production deployment: not performed
- Database migrations / SQL: not performed

## Implemented in branch
1. Added CTA URL payload validation and support under `interactive.type=cta_url`, including required action name/parameters, absolute HTTP(S) URL validation, body (1,024), button label (20), footer (60), text header (60), and HTTPS media-header link validation.
2. Enforced the 24-hour customer-service window for session interactive messages, including CTA URL and interactive Flows. Template messages (`type=template`) remain outside this session-only check.
3. Added outbound-side reconciliation for inbound interactive replies whose `context.id` arrived before the outbound Meta message ID was persisted.
4. Added webhook-side second-pass context lookup to close the concurrent insert/update race.
5. Stopped treating `nfm_reply.name` as a Flow identity; the raw Meta payload and response JSON remain preserved.
6. Added Deno tests for CTA URL validation, existing button/Flow validation, and 24-hour window boundaries.
7. Preserved Public Full Access configuration with `verify_jwt=false`; webhook HMAC signature verification remains in the webhook handler.

## Backup
- `backups/edge-functions/whatsapp-messages-v11/index.ts`
- `backups/edge-functions/whatsapp-webhook-v14/index.ts`

Both backup files were compared byte-for-byte with the currently active Supabase function sources and matched.

## Verification
- Passed 20 source/configuration and behavior-boundary checks, including backup equality, CTA validation wiring, session/template separation, both sides of context reconciliation, Flow semantics, and public access settings.
- The 24-hour helper boundary checks passed for recent, exact-24-hour, expired, future, and missing timestamps.
- Deno test file is committed, but the Deno runtime is not installed in the available execution environment; therefore the Deno suite has **not** been executed.
- HTTPS syntax for media-header asset links is validated locally; actual public reachability from Meta is confirmed only by a Meta API send, which is pending deployment approval.
- Meta Graph API live-send tests cannot be run until the updated functions are deployed. No live request was sent.

## Deliberate non-changes
- No schema or migration changes. Existing message payload and interaction columns are used.
- The existing `whatsapp_interactive_presets.interactive_type` constraint still excludes `cta_url`; the send endpoint does not use this presets table. Persisting CTA URL presets would require a separately approved schema change.
- No changes to RLS, grants, CORS, authentication, or `verify_jwt=false`.
- No CTA click tracking or fabricated webhook events.
- No Supabase deployment.
