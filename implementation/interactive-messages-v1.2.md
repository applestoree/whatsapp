# Integrated Implementation — GAP-02 + Interactive Messages v1.2

- Requirement: Final Requirement v1.2 (locked)
- Plan: Implementation Plan v1.1 (locked)
- Integration branch: `integration/gap-02-interactive-v1.2`
- Pull request: [#4](https://github.com/applestoree/whatsapp/pull/4)
- Supabase project: `kvqukqlyzhokwmkyntad`
- Production deployment of this integrated branch: **not performed**

## Integrated
1. GAP-02 message-send-only Edge Function contract and direct Supabase frontend CRUD architecture.
2. Required idempotency key and SHA-256 normalized-payload fingerprint; HTTP 409 for key/payload conflicts.
3. Existing-contact requirement; sending does not create contacts.
4. `pending` state before outbound Meta request, `unknown` for ambiguous outcomes, and no automatic retry.
5. Interactive validation for Reply Buttons, List, Product, Product List, Flow, and CTA URL.
6. 24-hour customer-service window for session interactive messages only; template messages excluded.
7. Outbound and webhook-side reconciliation for inbound interactive reply context races.
8. Flow `nfm_reply` response preservation without misclassifying `nfm_reply.name` as Flow identity.
9. Existing webhook media metadata parsing and inline status reconciliation.

## Public access compatibility
- Preserves Public Full Access.
- Preserves `verify_jwt=false` for the two public functions and preserves `whatsapp-api-request-mcp` config.
- No RLS, policy, table/column grant, CORS, authentication, or secret changes.
- Excluded the original PR #1 migration that revoked and replaced public column grants.
- Added a narrow pending-status migration only; it does not modify grants or policies.

## Database migrations
| Migration | State | Scope |
|---|---|---|
| `20261201065908_allow_cta_url_interactive_presets` | Already applied in production | Adds `cta_url` to interactive preset constraint |
| `20261201140000_allow_pending_whatsapp_message_status` | Included in PR #4; not yet applied | Adds `pending` to message status constraint |

Read-only production schema inspection confirmed the current `whatsapp_messages_status_check` allows `unknown` but not `pending`. The current public column privileges remain broad. Apply the pending-status migration before deploying this integrated Edge Function source.

## CI verification for integration PR
- Frontend `npm run build`: passed.
- Deno Edge Function type checks for `whatsapp-messages/index.ts` and `whatsapp-webhook/index.ts`: passed.
- Deno interactive helper suite: 12 passed, 0 failed.
- CI workflow run: [Validate run 46597106381](https://github.com/applestoree/whatsapp/actions/runs/46597106381).
- Deno test workflow run: [Run 46597106042](https://github.com/applestoree/whatsapp/actions/runs/46597106042).

## Production state and limitations
- The earlier standalone Interactive Messages v1.2 source was deployed to Supabase as `whatsapp-messages` v12 and `whatsapp-webhook` v15. Those deployed versions are not the newly integrated GAP-02 + v1.2 source from PR #4.
- The integrated branch has not been deployed.
- The pending-status migration has not been applied.
- A live Meta Graph API send test and live HTTP integration test have not been performed.
- No outbound customer message was sent as part of this integration or verification.
- No production secrets were read or modified.

## Backups
- `backups/edge-functions/whatsapp-messages-v11/index.ts`
- `backups/edge-functions/whatsapp-webhook-v14/index.ts`
