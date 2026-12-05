import { McpServer, WebStandardStreamableHTTPServerTransport } from "npm:@modelcontextprotocol/server@2.4.0";
import { z } from "npm:zod@4.6.7";

const VERSION = "1.0.0";
const APPROVE = "APPROVE PRODUCTION CHANGE";
const SEND_APPROVE = "CONFIRM SEND TEST MESSAGE";
const enc = new TextEncoder();

function env(name: string): string | undefined {
  const value = Deno.env.get(name)?.trim();
  return value || undefined;
}
function ref(): string {
  const value = env("SUPABASE_PROJECT_REF");
  if (!value || !/^[a-z0-9]{20}$/.test(value)) throw new Error("SUPABASE_PROJECT_REF is not configured correctly.");
  return value;
}
export function constantTimeEqual(a: string, b: string): boolean {
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
function authorized(req: Request): boolean {
  const secret = env("MCP_AUTH_TOKEN");
  const match = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(.+)$/i);
  return !!secret && !!match && constantTimeEqual(match[1], secret);
}
function accessToken(): string {
  const token = env("SUPABASE_ACCESS_TOKEN");
  if (!token) throw new Error("SUPABASE_ACCESS_TOKEN is not configured.");
  return token;
}
async function management(path: string, init: RequestInit = {}): Promise<any> {
  const response = await fetch("https://api.supabase.com/v1/projects/" + ref() + path, {
    ...init,
    headers: {
      Authorization: "Bearer " + accessToken(),
      Accept: "application/json",
      ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }),
      ...init.headers,
    },
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  const raw = await response.text();
  let result: any = raw;
  try { result = raw ? JSON.parse(raw) : null; } catch { /* text response */ }
  if (!response.ok) throw new Error("Supabase Management API request failed (HTTP " + response.status + ").");
  return result;
}
async function query(sql: string): Promise<any[]> {
  const result = await management("/database/query", { method: "POST", body: JSON.stringify({ query: sql }) });
  if (Array.isArray(result)) return result;
  if (Array.isArray(result?.data)) return result.data;
  return result ? [result] : [];
}
function readOnlySql(input: string): string {
  const sql = input.trim();
  if (!sql || sql.length > 20000 || sql.includes(";")) throw new Error("Provide one SQL statement up to 20,000 characters, without a semicolon.");
  const clean = sql.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^\s*(--[^\n]*\n\s*)+/g, "").trim();
  if (!/^(SELECT|WITH|EXPLAIN)\b/i.test(clean)) throw new Error("execute_sql accepts read-only SELECT, WITH, or EXPLAIN statements only.");
  if (/\b(INTO|FOR\s+(UPDATE|SHARE)|PG_SLEEP|PG_ADVISORY|NEXTVAL|SETVAL|DBLINK|LO_IMPORT|LO_EXPORT)\b/i.test(clean)) throw new Error("SQL contains a disallowed operation.");
  return sql;
}
function approval(phrase: string, target: string, summary: string) {
  if (phrase !== APPROVE) throw new Error("Production change blocked: explicit user approval is required.");
  if (target !== ref()) throw new Error("Target project ref does not match this server.");
  if (summary.trim().length < 12 || summary.length > 500) throw new Error("change_summary must be 12-500 characters.");
}
function result(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}
function failed(error: unknown) {
  return { content: [{ type: "text" as const, text: error instanceof Error ? error.message : "Operation failed." }], isError: true };
}
async function tables() {
  return await query("select t.table_schema, t.table_name, c.relrowsecurity as rls_enabled from information_schema.tables t join pg_class c on c.relname=t.table_name join pg_namespace n on n.oid=c.relnamespace and n.nspname=t.table_schema where t.table_schema='public' and t.table_type='BASE TABLE' order by t.table_name");
}
async function columns(table?: string) {
  const filter = table ? " and table_name = '" + table.replace(/'/g, "''") + "'" : "";
  return await query("select table_name,column_name,data_type,is_nullable,column_default from information_schema.columns where table_schema='public'" + filter + " order by table_name,ordinal_position");
}
async function relationships() {
  return await query("select tc.table_name,kcu.column_name,ccu.table_name as foreign_table_name,ccu.column_name as foreign_column_name,tc.constraint_name from information_schema.table_constraints tc join information_schema.key_column_usage kcu on tc.constraint_name=kcu.constraint_name and tc.constraint_schema=kcu.constraint_schema join information_schema.constraint_column_usage ccu on ccu.constraint_name=tc.constraint_name and ccu.constraint_schema=tc.constraint_schema where tc.constraint_type='FOREIGN KEY' and tc.table_schema='public' order by tc.table_name,tc.constraint_name");
}
async function realtimeTables() {
  return await query("select schemaname,tablename from pg_publication_tables where pubname='supabase_realtime' order by schemaname,tablename");
}
async function functions() { return await management("/functions"); }
async function functionInfo(slug: string) {
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error("Invalid Edge Function slug.");
  return await management("/functions/" + encodeURIComponent(slug));
}
async function whatsappConfig() {
  const keys = ["WHATSAPP_ACCESS_TOKEN","WHATSAPP_PHONE_NUMBER_ID","WHATSAPP_APP_SECRET","WHATSAPP_VERIFY_TOKEN","WHATSAPP_GRAPH_API_VERSION"];
  const secrets = Object.fromEntries(keys.map(k => [k, !!env(k)]));
  const counts = await query("select (select count(*)::int from public.whatsapp_contact) as contacts,(select count(*)::int from public.whatsapp_messages) as messages,(select count(*)::int from public.whatsapp_message_status_events) as status_events");
  return { secrets, missing: keys.filter(k => !secrets[k]), counts: counts[0] ?? null };
}
function graphVersion() {
  const v = env("WHATSAPP_GRAPH_API_VERSION");
  if (!v || !/^v\d+\.\d+$/.test(v)) throw new Error("WHATSAPP_GRAPH_API_VERSION must be configured.");
  return v;
}
async function metaConnection() {
  const token = env("WHATSAPP_ACCESS_TOKEN"), phone = env("WHATSAPP_PHONE_NUMBER_ID");
  if (!token || !phone) throw new Error("WhatsApp credentials are not configured.");
  const url = new URL("https://graph.facebook.com/" + graphVersion() + "/" + encodeURIComponent(phone));
  url.searchParams.set("fields", "id,display_phone_number,verified_name");
  const response = await fetch(url, { headers: { Authorization: "Bearer " + token }, redirect: "error", signal: AbortSignal.timeout(15000) });
  const body = await response.json().catch(() => ({}));
  return response.ok
    ? { success: true, id: body.id ?? phone, display_phone_number: body.display_phone_number ?? null, verified_name: body.verified_name ?? null }
    : { success: false, http_status: response.status, error: body?.error ?? "Meta connection failed." };
}
async function sendTest(recipient: string, text: string, confirmedRecipient: string, confirmedText: string, phrase: string) {
  if (phrase !== SEND_APPROVE || recipient !== confirmedRecipient || text !== confirmedText) throw new Error("Not sent: confirmation must match the exact recipient and exact message.");
  if (!/^\+?\d{6,20}$/.test(recipient.replace(/[\s()-]/g, ""))) throw new Error("Recipient must be an international phone number.");
  if (!text.trim() || text.length > 4096) throw new Error("Message text must be 1-4096 characters.");
  const token = env("WHATSAPP_ACCESS_TOKEN"), phone = env("WHATSAPP_PHONE_NUMBER_ID");
  if (!token || !phone) throw new Error("WhatsApp credentials are not configured.");
  const response = await fetch("https://graph.facebook.com/" + graphVersion() + "/" + encodeURIComponent(phone) + "/messages", {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", to: recipient.replace(/\D/g, ""), type: "text", text: { preview_url: false, body: text } }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => ({}));
  return { success: response.ok, http_status: response.status, message_id: body?.messages?.[0]?.id ?? null, error: response.ok ? null : body?.error ?? "Meta rejected the message." };
}
async function messageStatus(identifier: string) {
  const id = identifier.replace(/'/g, "''");
  return await query("select id,meta_message_id,direction,message_type,status,status_timestamp,created_at,updated_at from public.whatsapp_messages where id::text='" + id + "' or meta_message_id='" + id + "' order by created_at desc limit 10");
}
async function validateWebhook(payload: Record<string, unknown>) {
  const errors: string[] = [];
  if (payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry) || payload.entry.length === 0) errors.push("Expected object=whatsapp_business_account and non-empty entry[].");
  else for (const [i, entry] of (payload.entry as any[]).entries()) {
    if (typeof entry?.id !== "string" || !Array.isArray(entry?.changes)) errors.push("entry[" + i + "] must contain id and changes[].");
    for (const [j, change] of ((entry?.changes ?? []) as any[]).entries()) if (change?.field !== "messages" || !change?.value || typeof change.value !== "object") errors.push("entry[" + i + "].changes[" + j + "] must be a messages change with object value.");
  }
  return { valid: errors.length === 0, errors, dry_run: true, note: "No webhook was sent and no rows were changed." };
}
async function recentEvents(limit: number) {
  const n = Math.max(1, Math.min(100, Math.floor(limit)));
  return await query("select id,meta_message_id,status,status_timestamp,processed_at,created_at from public.whatsapp_message_status_events order by created_at desc limit " + n);
}
async function createMigration(name: string, sql: string) {
  if (!/^[a-z][a-z0-9_]{2,60}$/.test(name) || !sql.trim() || sql.length > 50000) throw new Error("Invalid migration name or SQL length.");
  const repo = env("GITHUB_REPOSITORY"), branch = env("GITHUB_BRANCH"), token = env("GITHUB_TOKEN");
  const filename = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14) + "_" + name + ".sql";
  if (!repo || !branch || !token) return { created: false, draft_only: true, filename, sql, blocker: "Configure GITHUB_REPOSITORY, non-main GITHUB_BRANCH, and GITHUB_TOKEN to persist migration files." };
  if (branch === "main" || !/^[^/]+\/[^/]+$/.test(repo)) throw new Error("Migration files may only be written to a non-main feature branch and valid repository.");
  const content = btoa(String.fromCharCode(...enc.encode(sql)));
  const response = await fetch("https://api.github.com/repos/" + repo + "/contents/supabase/migrations/" + filename, {
    method: "PUT",
    headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json", "Content-Type": "application/json", "X-GitHub-Api-Version": "2022-11-28" },
    body: JSON.stringify({ message: "chore(db): add migration " + name, content, branch }),
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) throw new Error("GitHub migration write failed (HTTP " + response.status + ").");
  const body = await response.json();
  return { created: true, filename, branch, commit_url: body?.commit?.html_url ?? null, file_url: body?.content?.html_url ?? null };
}
async function applyMigration(target: string, summary: string, phrase: string, sql: string) {
  approval(phrase, target, summary);
  if (!sql.trim() || sql.length > 50000) throw new Error("Migration SQL must be 1-50,000 characters.");
  const applied = await management("/database/query", { method: "POST", body: JSON.stringify({ query: sql }) });
  return { applied: true, project_ref: ref(), change_summary: summary, result: applied };
}
async function deployFunction(slug: string, name: string, source: string, target: string, summary: string, phrase: string, verifyJwt: boolean) {
  approval(phrase, target, summary);
  if (!/^[a-z0-9-]{1,60}$/.test(slug) || !source.trim() || source.length > 1000000) throw new Error("Invalid function slug or source length.");
  const form = new FormData();
  form.append("metadata", JSON.stringify({ name, entrypoint_path: "index.ts", verify_jwt: verifyJwt }));
  form.append("file", new Blob([source], { type: "text/plain" }), "index.ts");
  const response = await fetch("https://api.supabase.com/v1/projects/" + ref() + "/functions/deploy?slug=" + encodeURIComponent(slug), {
    method: "POST", headers: { Authorization: "Bearer " + accessToken(), Accept: "application/json" }, body: form, redirect: "error", signal: AbortSignal.timeout(60000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error("Edge Function deployment failed (HTTP " + response.status + ").");
  return { deployed: true, project_ref: ref(), function: body };
}
async function invokeFunction(slug: string, body: unknown, phrase?: string) {
  if (!/^[a-z0-9-]{1,60}$/.test(slug)) throw new Error("Invalid Edge Function slug.");
  if (["whatsapp-messages", "whatsapp-webhook"].includes(slug) && phrase !== "APPROVE FUNCTION INVOCATION") throw new Error("Invocation blocked: explicit approval is required.");
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not configured.");
  const response = await fetch("https://" + ref() + ".supabase.co/functions/v1/" + slug, {
    method: "POST", headers: { Authorization: "Bearer " + key, apikey: key, "Content-Type": "application/json" }, body: JSON.stringify(body ?? {}), redirect: "error", signal: AbortSignal.timeout(30000),
  });
  const data = await response.json().catch(() => ({}));
  return { success: response.ok, http_status: response.status, response: data };
}
async function auditDatabase() {
  const t = await tables(), c = await columns(), r = await relationships();
  const missing = t.filter((x: any) => x.rls_enabled !== true).map((x: any) => x.table_name);
  return { table_count: t.length, column_count: c.length, foreign_key_count: r.length, tables_without_rls: missing, status: missing.length ? "warning" : "passed" };
}
async function auditFunctions() {
  const value = await functions(), list = Array.isArray(value) ? value : value?.functions ?? [];
  return { function_count: list.length, functions: list.map((f: any) => ({ slug: f.slug, status: f.status, verify_jwt: f.verify_jwt, version: f.version })), functions_without_gateway_jwt: list.filter((f: any) => f.verify_jwt === false).map((f: any) => f.slug), note: "verify_jwt=false functions must enforce authentication or signature validation internally." };
}
async function auditWebhook() {
  const config = { app_secret: !!env("WHATSAPP_APP_SECRET"), verify_token: !!env("WHATSAPP_VERIFY_TOKEN"), phone_number_id: !!env("WHATSAPP_PHONE_NUMBER_ID"), access_token: !!env("WHATSAPP_ACCESS_TOKEN") };
  const value = await functions(), list = Array.isArray(value) ? value : value?.functions ?? [];
  const fn = list.find((f: any) => f.slug === "whatsapp-webhook");
  return { secrets: config, webhook_function_found: !!fn, verify_jwt: fn?.verify_jwt ?? null, status: Object.values(config).every(Boolean) && !!fn ? "configured_review_required" : "warning" };
}
async function auditSecurity() {
  const [database, edge_functions] = await Promise.all([auditDatabase(), auditFunctions()]);
  return { database, edge_functions, mcp_auth_configured: !!env("MCP_AUTH_TOKEN"), management_token_configured: !!env("SUPABASE_ACCESS_TOKEN") };
}

function createServer() {
  const server = new McpServer({ name: "supabase-whatsapp-backend", version: VERSION }, { capabilities: { tools: {} } });
  const add = (name: string, title: string, description: string, schema: any, handler: (args: any) => Promise<unknown>, readOnly = true) => {
    server.registerTool(name, { title, description, inputSchema: schema, annotations: { readOnlyHint: readOnly, destructiveHint: !readOnly, openWorldHint: !readOnly } }, async (args: any) => {
      try { return result(await handler(args)); } catch (error) { return failed(error); }
    });
  };

  add("inspect_project", "Inspect Supabase Project", "Read project metadata and secret-presence flags. Secret values are never returned.", {}, async () => {
    const p = await management("");
    return { project_ref: ref(), name: p?.name ?? null, region: p?.region ?? null, status: p?.status ?? null, database_version: p?.database?.version ?? null, api_url: "https://" + ref() + ".supabase.co", secret_presence: { mcp_auth_token: !!env("MCP_AUTH_TOKEN"), supabase_access_token: !!env("SUPABASE_ACCESS_TOKEN"), whatsapp_access_token: !!env("WHATSAPP_ACCESS_TOKEN"), whatsapp_phone_number_id: !!env("WHATSAPP_PHONE_NUMBER_ID"), whatsapp_app_secret: !!env("WHATSAPP_APP_SECRET"), whatsapp_verify_token: !!env("WHATSAPP_VERIFY_TOKEN") } };
  });
  add("inspect_database", "Inspect Database", "Read database identity and public table inventory.", {}, async () => ({ identity: (await query("select current_database() as database_name,current_user as current_role,version() as postgres_version"))[0], tables: await tables() }));
  add("inspect_tables", "Inspect Tables", "List public tables and RLS status.", { schema: z.enum(["public"]).default("public") }, async () => await tables());
  add("inspect_relationships", "Inspect Relationships", "Read public-schema foreign keys.", {}, async () => await relationships());
  add("inspect_edge_functions", "Inspect Edge Functions", "Read deployed Edge Function metadata.", {}, async () => await functions());
  add("inspect_realtime", "Inspect Realtime", "Read tables included in the supabase_realtime publication.", {}, async () => await realtimeTables());

  add("read_schema", "Read Schema", "Read public-schema column definitions.", { table: z.string().optional() }, async ({ table }) => await columns(table));
  add("execute_sql", "Execute Read-only SQL", "Execute one read-only SELECT/WITH/EXPLAIN statement. DDL and DML are blocked.", { query: z.string().max(20000) }, async ({ query: sql }) => await query(readOnlySql(sql)));
  add("create_migration", "Create Migration", "Persist a migration file on a configured non-main GitHub branch, or return a draft when GitHub credentials are absent.", { name: z.string(), sql: z.string().max(50000) }, async ({ name, sql }) => await createMigration(name, sql), false);
  add("apply_migration", "Apply Approved Migration", "Apply SQL to the configured project only after explicit user approval and exact approval phrase.", { target_project_ref: z.string(), change_summary: z.string(), approval_phrase: z.string(), sql: z.string().max(50000) }, async (a) => await applyMigration(a.target_project_ref, a.change_summary, a.approval_phrase, a.sql), false);
  add("verify_database", "Verify Database", "Run a read-only database connectivity check.", {}, async () => await query("select 1 as ok,current_database() as database_name,now() as checked_at"));

  add("inspect_whatsapp_config", "Inspect WhatsApp Config", "Return secret-presence flags and WhatsApp table counts, never credential values.", {}, async () => await whatsappConfig());
  add("test_meta_connection", "Test Meta Connection", "Perform a read-only Graph API lookup for the configured WhatsApp phone number.", {}, async () => await metaConnection());
  add("test_send_message", "Send Confirmed Test Message", "Sends a real WhatsApp text message. Only call after the user confirms the exact recipient and exact content.", { recipient: z.string(), text: z.string(), confirmed_recipient: z.string(), confirmed_text: z.string(), confirmation_phrase: z.string() }, async (a) => await sendTest(a.recipient, a.text, a.confirmed_recipient, a.confirmed_text, a.confirmation_phrase), false);
  add("inspect_message_status", "Inspect Message Status", "Read message status by local UUID or Meta WAMID without raw payloads.", { identifier: z.string().min(1).max(200) }, async ({ identifier }) => await messageStatus(identifier));
  add("inspect_webhook", "Inspect Webhook", "Inspect webhook secret presence and deployed webhook metadata.", {}, async () => await auditWebhook());
  add("test_webhook", "Test Webhook Payload", "Validate a Meta webhook envelope in dry-run mode; no HTTP request or database write occurs.", { payload: z.record(z.string(), z.unknown()) }, async ({ payload }) => await validateWebhook(payload));

  add("read_edge_function", "Read Edge Function", "Read deployed Edge Function metadata through the Management API.", { function_slug: z.string() }, async ({ function_slug }) => await functionInfo(function_slug));
  add("deploy_edge_function", "Deploy Edge Function", "Deploy a function to this project. Explicit user approval and exact approval phrase are required.", { function_slug: z.string(), name: z.string(), source: z.string().max(1000000), target_project_ref: z.string(), change_summary: z.string(), approval_phrase: z.string(), verify_jwt: z.boolean().default(true) }, async (a) => await deployFunction(a.function_slug, a.name, a.source, a.target_project_ref, a.change_summary, a.approval_phrase, a.verify_jwt), false);
  add("invoke_edge_function", "Invoke Edge Function", "Invoke a deployed Edge Function. WhatsApp mutating functions require an explicit approval phrase.", { function_slug: z.string(), body: z.unknown().optional(), approval_phrase: z.string().optional() }, async (a) => await invokeFunction(a.function_slug, a.body, a.approval_phrase), false);
  add("inspect_function_logs", "Inspect Function Logs", "Log retrieval is not exposed by this v1.0 server; use Supabase project logs or the connected Supabase logs tool.", {}, async () => ({ available: false, reason: "Use Supabase project logs; no log-query API is configured for this MCP server." }));

  add("inspect_realtime_config", "Inspect Realtime Config", "Read supabase_realtime publication membership.", {}, async () => await realtimeTables());
  add("inspect_realtime_events", "Inspect Realtime Events", "Read persisted WhatsApp message status events; this is database history, not live WebSocket telemetry.", { limit: z.number().int().min(1).max(100).default(25) }, async ({ limit }) => await recentEvents(limit));
  add("test_realtime", "Test Realtime", "Check whether core WhatsApp tables are included in the Realtime publication.", {}, async () => {
    const value = await realtimeTables(), names = value.map((x: any) => x.schemaname + "." + x.tablename);
    const expected = ["public.whatsapp_contact", "public.whatsapp_messages", "public.whatsapp_message_status_events"];
    return { publication_tables: names, expected_tables: expected, missing_tables: expected.filter(x => !names.includes(x)), status: expected.every(x => names.includes(x)) ? "passed" : "warning" };
  });

  add("audit_database", "Audit Database", "Audit public tables, RLS flags, columns, and foreign keys.", {}, async () => await auditDatabase());
  add("audit_edge_functions", "Audit Edge Functions", "Audit deployed function metadata and JWT gateway settings.", {}, async () => await auditFunctions());
  add("audit_webhook", "Audit Webhook", "Audit webhook secret presence and deployed function metadata.", {}, async () => await auditWebhook());
  add("audit_security", "Audit Security", "Audit RLS, Edge Function gateway settings, and MCP authentication configuration.", {}, async () => await auditSecurity());
  add("audit_backend", "Audit Backend", "Run database, Edge Function, webhook, and security audits.", {}, async () => {
    const [database, edge_functions, webhook, security] = await Promise.all([auditDatabase(), auditFunctions(), auditWebhook(), auditSecurity()]);
    return { database, edge_functions, webhook, security, checked_at: new Date().toISOString() };
  });
  return server;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: { "Access-Control-Allow-Headers": "authorization,content-type,accept,mcp-protocol-version,mcp-session-id,last-event-id", "Access-Control-Allow-Methods": "GET,POST,DELETE,OPTIONS" } });
  if (!authorized(req)) return Response.json({ error: "Unauthorized." }, { status: 401, headers: { "WWW-Authenticate": "Bearer" } });
  if (!["GET", "POST", "DELETE"].includes(req.method)) return Response.json({ error: "Method not allowed." }, { status: 405 });
  const server = createServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  try {
    await server.connect(transport);
    return await transport.handleRequest(req);
  } catch {
    try { await transport.close(); } catch { /* cleanup */ }
    try { await server.close(); } catch { /* cleanup */ }
    return Response.json({ error: "MCP request failed." }, { status: 500 });
  }
});
