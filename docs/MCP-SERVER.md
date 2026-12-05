# Custom MCP Server — WhatsApp Backend v1.0

Status: Source implementation prepared. Production deployment is not included.

## Target architecture

- Repository: applestoree/whatsapp
- Supabase project: apple-trx (kvqukqlyzhokwmkyntad)
- Function: whatsapp-mcp
- Runtime: Supabase Edge Functions / Deno
- Transport: MCP Streamable HTTP, stateless JSON responses
- SDK: @modelcontextprotocol/server 2.4.0
- Authentication: dedicated Bearer token checked by the function itself. The Supabase gateway JWT check is disabled for this function only; no request is accepted without MCP_AUTH_TOKEN.

## Required Edge Function secrets

| Secret | Purpose |
|---|---|
| MCP_AUTH_TOKEN | High-entropy MCP client bearer credential (minimum 32 characters) |
| SUPABASE_PROJECT_REF | Must equal kvqukqlyzhokwmkyntad |
| SUPABASE_ACCESS_TOKEN | Least-privilege Management API token for SQL and function metadata/deploy |
| SUPABASE_SERVICE_ROLE_KEY | Used only for approved internal function invocation |
| WHATSAPP_ACCESS_TOKEN | Meta Cloud API token |
| WHATSAPP_PHONE_NUMBER_ID | Meta phone number resource |
| WHATSAPP_APP_SECRET | Meta webhook signature verification |
| WHATSAPP_VERIFY_TOKEN | Meta webhook verification |
| WHATSAPP_GRAPH_API_VERSION | Explicit Graph API version |
| GITHUB_TOKEN | Optional fine-grained token for migration file creation |
| GITHUB_REPOSITORY | Optional owner/repository target |
| GITHUB_BRANCH | Optional feature branch; main is rejected |

Only secret-presence booleans are returned. Secret values are never returned.

## Tool inventory

Project inspection: inspect_project, inspect_database, inspect_tables, inspect_relationships, inspect_edge_functions, inspect_realtime.

Database: read_schema, execute_sql, create_migration, apply_migration, verify_database.

WhatsApp: inspect_whatsapp_config, test_meta_connection, test_send_message, inspect_message_status, inspect_webhook, test_webhook.

Edge Functions: read_edge_function, deploy_edge_function, invoke_edge_function, inspect_function_logs.

Realtime: inspect_realtime_config, inspect_realtime_events, test_realtime.

Audit: audit_database, audit_edge_functions, audit_webhook, audit_security, audit_backend.

## Safety gates

- execute_sql allows one read-only SELECT/WITH/EXPLAIN statement and caps SELECT/WITH output at 500 rows.
- create_migration writes only to a configured non-main GitHub branch. Without GitHub configuration it returns a draft and does not claim persistence.
- apply_migration and deploy_edge_function require the exact phrase APPROVE PRODUCTION CHANGE, matching project ref, and a change summary. The calling agent must obtain explicit user approval before passing it.
- apply_migration executes approved SQL through the Management API but does not create or update Supabase CLI migration-history records. Versioned migrations must use the repository's approved Supabase CLI/CI workflow.
- test_send_message sends a real WhatsApp message directly through Meta. It requires confirmation fields that exactly match the recipient and content plus CONFIRM SEND TEST MESSAGE. The agent must obtain explicit per-send confirmation in the current conversation. This diagnostic send does not persist a local message row; normal application sending must continue through whatsapp-messages.
- test_webhook is dry-run validation and does not invoke the live webhook.
- test_realtime verifies publication membership; it does not claim to observe a live WebSocket connection.
- inspect_function_logs returns an explicit unavailable status; use Supabase project logs or the connected Supabase logs integration.
- deploy_edge_function accepts a list of source files, including relative dependencies such as security.ts.

## Existing legacy MCP endpoint — security finding

The Supabase project already has an active function named whatsapp-api-request-mcp (version 11) with verify_jwt=false. Its deployed source does not check an MCP bearer token or another caller identity before exposing list_requests and execute_request. The execute_request tool can send requests to Meta Graph API and may mutate Meta state. Treat this legacy endpoint as publicly callable until it is separately secured or disabled.

This v1.0 implementation does not modify or disable the legacy endpoint because that is a production security change and requires separate explicit approval. Do not connect new clients to the legacy endpoint. Use only the new whatsapp-mcp endpoint after its deployment and authentication test.

## Deployment procedure

1. Review and merge the implementation through the repository PR workflow.
2. Configure the secrets above in the dedicated Supabase project.
3. Obtain explicit user approval before production deployment.
4. Deploy function whatsapp-mcp.
5. Verify unauthenticated requests return HTTP 401.
6. Connect the private endpoint to the approved MCP client with the bearer token.
7. Run read-only audit tools first. Production migrations, deployments, and test messages each require their own approval.

Endpoint after deployment:
https://kvqukqlyzhokwmkyntad.supabase.co/functions/v1/whatsapp-mcp

## v1.0 limitations

- inspect_function_logs is not implemented in this server; use Supabase logs tooling.
- test_realtime checks publication membership only, not live subscriber delivery.
- test_webhook validates the envelope locally; it does not replay a signed webhook.
- This implementation does not modify existing tables, RLS, grants, Realtime publication, or existing WhatsApp Edge Functions.
