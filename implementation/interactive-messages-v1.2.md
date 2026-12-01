# Implementation v1.2 — WhatsApp Interactive Messages

- Requirement: Final Requirement v1.2 (locked)
- Plan: Implementation Plan v1.1 (locked)
- Branch: `feature/interactive-messages-v1.2`
- Supabase project: `kvqukqlyzhokwmkyntad`
- Production deployment: completed
- Database migration: applied

## Implemented
1. Added CTA URL payload validation and support under `interactive.type=cta_url`, including required action name/parameters, absolute HTTP(S) URL validation, body (1,024), button label (20), footer (60), text header (60), and HTTPS media-header asset link validation.
2. Enforced the 24-hour customer-service window for session interactive messages, including CTA URL and interactive Flows. Template messages (`type=template`) remain outside this session-only check.
3. Added outbound-side reconciliation for inbound interactive replies whose `context.id` arrived before the outbound Meta message ID was persisted.
4. Added webhook-side second-pass context lookup to close the concurrent insert/update race.
5. Stopped treating `nfm_reply.name` as a Flow identity; the raw Meta payload and response JSON remain preserved.
6. Added Deno tests for CTA URL validation, existing button/Flow validation, and 24-hour window boundaries.
7. Preserved Public Full Access and `verify_jwt=false`; webhook HMAC signature verification remains in the webhook handler.

## Backup
- `backups/edge-functions/whatsapp-messages-v11/index.ts`
- `backups/edge-functions/whatsapp-webhook-v14/index.ts`
- Both backup files were compared byte-for-byte with the active pre-deployment Supabase sources and matched.

## Database migration
- Migration: `20261201065908_allow_cta_url_interactive_presets`
- File: `supabase/migrations/20261201065908_allow_cta_url_interactive_presets.sql`
- Change: extends the existing `whatsapp_interactive_presets_interactive_type_check` constraint to include `cta_url`.
- No table or column additions; no RLS, grants, or public-access policy changes.
- The new constraint was verified in PostgreSQL. A temporary `cta_url` preset row was inserted successfully to validate the constraint and then deleted; no test row remains.

## Production deployment
| Function | Previous | Active | verify_jwt |
|---|---:|---:|---|
| `whatsapp-messages` | v11 | v12 | `false` |
| `whatsapp-webhook` | v14 | v15 | `false` |

Deployed source hashes:
- `whatsapp-messages`: `9db6d26cd9ccf1259e1c5d3d94ae4069698e4bc02188d79e0231d72a312dcd7e`
- `whatsapp-webhook`: `025be60daadb3bd806888d6699f13a9d39524936f7c3cc62f2df90bbf5fd286c`

The deployed function source files were fetched again and compared with the GitHub feature branch; all three files matched exactly.

## Verification
- Passed 20 source/configuration and behavior-boundary checks from the implementation phase.
- Verified database constraint includes `cta_url`; temporary test insert succeeded and test row was removed.
- Verified both functions are ACTIVE at v12 and v15 with `verify_jwt=false`.
- Verified deployed source matches the branch source byte-for-byte.
- Deployment succeeded, so Supabase accepted and bundled the function entrypoints and relative module.
- Deno test file is committed, but the Deno test suite itself was not run in the available execution environment.
- A direct HTTP health invocation and a live Meta Graph API send test were not completed from this execution environment. No outbound customer message was sent during verification.
- Post-migration Supabase security checks still report the pre-existing `public.rls_auto_enable()` SECURITY DEFINER warning. This is outside GAP-01–10 and was not changed.

## Deliberate non-changes
- No changes to RLS, grants, CORS, authentication, or Public Full Access.
- No CTA click tracking or fabricated webhook events.
- No secrets were read or modified.
- No frontend changes.
