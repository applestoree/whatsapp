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
- Regression tests added for authentication comparison, SQL and migration restrictions, E.164 normalization, and redaction.
- Security module compiled with TypeScript 5.8.3 in strict mode.
- Node syntax parsing passed for the local Edge Function and test sources.
- Static security assertions passed.

## Limitations
- Deno and Supabase CLI are not installed in this environment. Deno tests, Deno type-check, local Edge Runtime tests, and deploy smoke tests were not run.
- Supabase read-only Management API query endpoint is Beta/experimental; verify availability and token scopes before deployment.
- Supabase documents database migration apply endpoint as restricted to selected partner OAuth applications. It fails closed if unavailable; no arbitrary SQL fallback.
- One shared bearer token is used. OAuth, per-user identity, granular role mapping, and server-side quotas are not implemented in v1.0. Use a unique 32+ character token and upstream rate limiting.
- The send confirmation phrase is an agent workflow guardrail, not cryptographic proof of human consent.
- Audit logging is best-effort and not an immutable compliance ledger.
- deploy_edge_function and inspect_function_logs remain intentionally disabled.
