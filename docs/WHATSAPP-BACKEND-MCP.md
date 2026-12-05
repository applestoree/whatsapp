# WhatsApp Backend Custom MCP Server

Requirement baseline: v1.0. Package version: 1.0.0.

## Integration
- Function folder: supabase/functions/whatsapp-backend-mcp/
- Function slug: whatsapp-backend-mcp
- Transport: stateless MCP Streamable HTTP.
- Authentication: independent Bearer token enforced inside the function. Supabase gateway JWT is disabled only for this function; the in-function authentication check is mandatory.
- Existing whatsapp-api-request-mcp, whatsapp-messages, and whatsapp-webhook functions are preserved.

## Tool catalog
29 tools are registered across project inspection, database/migrations, WhatsApp Cloud API, Edge Functions, Realtime, and audit.

## Secrets
Set MCP_AUTH_TOKEN, SUPABASE_ACCESS_TOKEN, SUPABASE_SERVICE_ROLE_KEY, WHATSAPP_ACCESS_TOKEN, WHATSAPP_APP_SECRET, and WHATSAPP_WEBHOOK_VERIFY_TOKEN only through Supabase Function Secrets or a secure secret manager. Never commit real values or expose them to browser code.

Use a scoped Management API token with database_read for read-only tools. The read-only query endpoint is Beta/experimental. Migration apply uses POST /database/migrations, which Supabase documents as restricted to selected partner OAuth applications; the tool fails closed if unavailable.

## Safety gates
- MCP_ALLOW_PRODUCTION_MUTATIONS defaults to false.
- Production mutation tools require exact project ref, a change summary, and an approval phrase.
- Generic function invocation requires explicit allowlisting and blocks message, webhook, and MCP function slugs.
- Test sends require exact recipient and exact body confirmation immediately before invocation. The phrase is a workflow guardrail, not cryptographic proof of human consent.
- deploy_edge_function and inspect_function_logs remain intentionally disabled.
- execute_sql uses the read-only Management API endpoint and restrictive SQL validation.
- Audit writes to public.mcp_audit_log are optional and best-effort; no table is created automatically.

## Local validation
```bash
deno test supabase/functions/whatsapp-backend-mcp/security.test.ts
deno check supabase/functions/whatsapp-backend-mcp/index.ts
supabase functions serve whatsapp-backend-mcp
```

This integration does not deploy the function, configure secrets, apply migrations, send test messages, or change production Supabase.
