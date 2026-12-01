# Implementation v1.2 — WhatsApp Interactive Messages

- Requirement: Final Requirement v1.2 (locked)
- Plan: Implementation Plan v1.1 (locked)
- Branch: `feature/interactive-messages-v1.2`
- Baseline: `whatsapp-messages` v11; `whatsapp-webhook` v14
- Production deployment: not performed
- Database migrations / SQL: not performed

## Implemented in branch
1. Added CTA URL payload validation and support under `interactive.type=cta_url`.
2. Enforced the 24-hour customer-service window for session interactive messages, including CTA URL and interactive Flows. Template messages (`type=template`) remain outside this session-only check.
3. Added outbound-side reconciliation for inbound interactive replies whose `context.id` arrived before the outbound Meta message ID was persisted.
4. Added webhook-side second-pass context lookup to close the concurrent insert/update race.
5. Stopped treating `nfm_reply.name` as a Flow identity; the raw Meta payload and response JSON remain preserved.
6. Added Deno tests for CTA URL validation, existing button/Flow validation, and 24-hour window boundaries.

## Deliberate non-changes
- No schema or migration changes. Existing message payload and interaction columns are used.
- No changes to RLS, grants, CORS, authentication, or `verify_jwt=false`.
- No CTA click tracking or fabricated webhook events.
- No Supabase deployment.

## Verification status
- Source-level transformation checks: pending.
- Deno tests: pending runtime availability.
- Meta Graph API live send test: pending deployment approval.
