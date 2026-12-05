# Source Security Audit — Custom MCP Server v1.0.0

## Findings remediated
| Finding in initial ZIP source | Risk | Remediation |
|---|---|---|
| Read SQL used write-capable Management API endpoint | High | Read operations use /database/query/read-only. |
| SQL validator missed SELECT INTO, locking, CTE/system-schema and multi-statement patterns | High | Restrictive single-SELECT validator, allowlisted relations/functions, regression tests. |
| ALTER TABLE validator permitted destructive subcommands | High | ALTER limited to ADD COLUMN or ADD CONSTRAINT; one statement only. |
| Generic Edge Function invocation could invoke message/webhook functions without a gate | Critical | Requires server-side mutation flag, exact project, summary, approval phrase and opt-in allowlist; sensitive slugs are hard-blocked. |
| Edge Function inventory used an invoke endpoint | Medium | Uses Management API /functions inventory. |
| Webhook test accepted arbitrary paths on project host | Medium | Exact /functions/v1/whatsapp-webhook path; rejects query strings and URL credentials. |
| Wildcard CORS default | Medium | No CORS origin by default; configure one exact origin if required. |
| Raw upstream error bodies could leak information | Medium | Management API errors expose status only; known secrets are redacted. |
| Upstream response size was unbounded | Medium | Response streams and MCP request bodies are capped at 1 MB. |

## Validation
- Static source review completed.
- Regression tests cover authentication comparison, SQL and migration restrictions, E.164 normalization, and secret redaction.
- Security module compiled with TypeScript 5.8.3 in strict mode; local Node syntax and static security checks passed.
- GitHub Actions Deno 2.9.8: existing WhatsApp tests passed (12/12); MCP security tests passed (5/5); `deno check supabase/functions/whatsapp-backend-mcp/index.ts` passed.
- Repository CI on the reviewed PR head passed: frontend build, existing Edge Function checks, and Deno checks.
- Deno dependency resolution is configured with root `deno.json` (`nodeModulesDir: auto`).
- CI evidence: https://github.com/applestoree/whatsapp/actions/runs/47508400462

## Limitations
- Local Supabase Edge Runtime serving and deployment smoke tests were not run. Supabase CLI is not installed in the local environment.
- No live Supabase Management API call, production migration, Edge Function deployment, secret configuration, or WhatsApp send was performed.
- Supabase read-only Management API query endpoint is Beta/experimental; verify availability and token scopes before deployment.
- Supabase documents database migration apply endpoint as restricted to selected partner OAuth applications. It fails closed if unavailable; no arbitrary SQL fallback.
- One shared bearer token is used. OAuth, per-user identity, granular role mapping, and server-side quotas are not implemented in v1.0. Use a unique 32+ character token and upstream rate limiting.
- The send confirmation phrase is an agent workflow guardrail, not cryptographic proof of human consent.
- Audit logging is best-effort and not an immutable compliance ledger.
- `deploy_edge_function` and `inspect_function_logs` remain intentionally disabled.
