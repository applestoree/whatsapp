import { createClient } from "npm:@supabase/supabase-js@2";
import { isWithinCustomerServiceWindow, validateInteractive } from "./interactive.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
};
const allowedTypes = ["text", "image", "video", "audio", "document", "sticker", "location", "contacts", "interactive", "template", "reaction"];

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
function admin() {
  const url = Deno.env.get("SUPABASE_URL");
  let key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    key = keys.default ?? key;
  } catch { /* use legacy service-role secret */ }
  if (!url || !key) throw new Error("Supabase server credentials are unavailable.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
function isObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
function validPhone(value: unknown): value is string {
  return typeof value === "string" && /^\+?\d{6,20}$/.test(value.replace(/[\s()-]/g, ""));
}
function normalizePhone(value: string) { return value.replace(/\D/g, ""); }

class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly data: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

function sortJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJson);
  if (isObject(value)) {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sortJson(value[key])]));
  }
  return value;
}

async function payloadFingerprint(value: unknown): Promise<string> {
  const canonical = JSON.stringify(sortJson(value));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical)));
  return [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function responseSuccess(data: unknown) {
  return { success: true, data, error: null };
}

function responseFailure(code: string, message: string, data: unknown = null) {
  return { success: false, data, error: { code, message } };
}

async function applyPendingStatuses(db: ReturnType<typeof admin>, metaMessageId: string) {
  const { data: message, error: messageError } = await db.from("whatsapp_messages")
    .select("id,status,status_timestamp,meta_payload").eq("meta_message_id", metaMessageId).maybeSingle();
  if (messageError) throw messageError;
  if (!message) return;
  const { data: events, error: eventsError } = await db.from("whatsapp_message_status_events")
    .select("id,status,status_timestamp,payload,errors").eq("meta_message_id", metaMessageId)
    .is("processed_at", null).order("status_timestamp", { ascending: true, nullsFirst: true });
  if (eventsError) throw eventsError;
  const rank: Record<string, number> = { received: 0, pending: 1, accepted: 2, sent: 3, failed: 4, delivered: 5, read: 6 };
  let status = message.status ?? "received";
  let timestamp = message.status_timestamp ? Date.parse(message.status_timestamp) : Number.NEGATIVE_INFINITY;
  let metaPayload = isObject(message.meta_payload) ? message.meta_payload : {};
  for (const event of events ?? []) {
    const eventTime = event.status_timestamp ? Date.parse(event.status_timestamp) : Number.NEGATIVE_INFINITY;
    if ((rank[event.status] ?? -1) >= (rank[status] ?? -1) &&
        (eventTime > timestamp || (eventTime === timestamp && (rank[event.status] ?? -1) > (rank[status] ?? -1)))) {
      status = event.status;
      if (Number.isFinite(eventTime)) timestamp = eventTime;
      metaPayload = { ...metaPayload, latest_status_event: event.payload, status_errors: event.errors ?? [] };
      const patch: Record<string, unknown> = { status, meta_payload: metaPayload, updated_at: new Date().toISOString() };
      if (event.status_timestamp) patch.status_timestamp = event.status_timestamp;
      const { error } = await db.from("whatsapp_messages").update(patch).eq("id", message.id);
      if (error) throw error;
    }
    const { error } = await db.from("whatsapp_message_status_events")
      .update({ processed_at: new Date().toISOString() }).eq("id", event.id);
    if (error) throw error;
  }
}

function buildMessage(body: Record<string, any>) {
  const type = body.action === "send_text" ? "text" : body.type;
  if (!allowedTypes.includes(type)) throw new Error("Unsupported WhatsApp message type.");
  let content = body.action === "send_text" ? { body: body.text, preview_url: false } : (body.payload ?? body[type]);
  if (type === "text") {
    if (typeof content === "string") content = { body: content, preview_url: false };
    if (!isObject(content) || typeof content.body !== "string" || !content.body.trim() || content.body.length > 4096) {
      throw new Error("Text payload must contain a body of 1-4096 characters.");
    }
    content = { preview_url: content.preview_url === true, body: content.body.trim() };
  } else if (["image", "video", "audio", "document", "sticker"].includes(type)) {
    if (!isObject(content) || (!(typeof content.id === "string" && content.id) && !(typeof content.link === "string" && /^https:\/\//i.test(content.link)))) {
      throw new Error("Media payload must contain a Meta media id or HTTPS link.");
    }
    if (type === "document" && content.filename !== undefined && typeof content.filename !== "string") throw new Error("document filename must be text.");
  } else if (type === "location") {
    if (!isObject(content) || typeof content.latitude !== "number" || typeof content.longitude !== "number" ||
        Math.abs(content.latitude) > 90 || Math.abs(content.longitude) > 180) throw new Error("Location requires valid latitude and longitude.");
  } else if (type === "contacts") {
    if (!Array.isArray(content) || content.length < 1 || content.length > 10) throw new Error("Contacts payload must be an array containing 1-10 contacts.");
  } else if (type === "interactive" || type === "template" || type === "reaction") {
    if (!isObject(content)) throw new Error(type + " payload must be an object.");
    if (type === "reaction" && (typeof content.message_id !== "string" || typeof content.emoji !== "string")) {
      throw new Error("Reaction requires message_id and emoji.");
    }
    if (type === "template" && (typeof content.name !== "string" || !isObject(content.language))) {
      throw new Error("Template requires name and language.");
    }
    if (type === "interactive") validateInteractive(content);
  }
  return { type, content };
}


async function reconcilePendingInteractiveReplies(
  db: ReturnType<typeof admin>,
  metaMessageId: string,
  outboundLocalMessageId: string,
) {
  const { data: replies, error: findError } = await db.from("whatsapp_messages")
    .select("id")
    .eq("direction", "inbound")
    .contains("meta_payload", { context: { id: metaMessageId } })
    .limit(1000);
  if (findError) throw findError;
  for (const reply of replies ?? []) {
    const { error } = await db.from("whatsapp_message_interactions")
      .update({ context_message_id: outboundLocalMessageId })
      .eq("message_id", reply.id)
      .is("context_message_id", null);
    if (error) throw error;
  }
}

async function sendMessage(db: ReturnType<typeof admin>, body: Record<string, any>) {
  if (!validPhone(body.to)) throw new ApiError(400, "INVALID_RECIPIENT", "A valid recipient phone number is required.");
  const to = normalizePhone(body.to);
  const { type, content } = buildMessage(body);
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : "";
  if (!idempotencyKey || idempotencyKey.length > 128) {
    throw new ApiError(400, "IDEMPOTENCY_KEY_REQUIRED", "idempotency_key is required and must be 1-128 characters.");
  }

  const fingerprint = await payloadFingerprint({ to, type, content });
  const resolveReplay = (prior: Record<string, any>) => {
    const storedHash = isObject(prior.meta_payload) && isObject(prior.meta_payload.idempotency)
      ? prior.meta_payload.idempotency.payload_hash
      : null;
    if (typeof storedHash !== "string") {
      throw new ApiError(409, "IDEMPOTENCY_FINGERPRINT_UNAVAILABLE",
        "The existing request has no payload fingerprint. Verify its outcome before creating a new request.",
        { message_id: prior.id, status: prior.status, replayed: true });
    }
    if (storedHash !== fingerprint) {
      throw new ApiError(409, "IDEMPOTENCY_KEY_REUSED",
        "This idempotency_key was already used with a different payload.",
        { message_id: prior.id, status: prior.status, replayed: true });
    }
    return {
      message_id: prior.id,
      meta_message_id: prior.meta_message_id,
      status: prior.status,
      created_at: prior.created_at,
      replayed: true,
    };
  };

  const { data: prior, error: priorError } = await db.from("whatsapp_messages")
    .select("id,meta_message_id,status,created_at,meta_payload")
    .eq("idempotency_key", idempotencyKey).maybeSingle();
  if (priorError) throw priorError;
  if (prior) return resolveReplay(prior);

  // A recipient must already exist. Sending never creates or upserts a contact.
  const { data: contact, error: contactError } = await db.from("whatsapp_contact")
    .select("id,last_seen_at").eq("wa_id", to).maybeSingle();
  if (contactError) throw contactError;
  if (!contact) throw new ApiError(404, "CONTACT_NOT_FOUND", "The recipient must exist in contacts before sending.");

  // Session interactive messages require a recent inbound customer message.
  // Approved template messages remain outside this session-only restriction.
  if (type === "interactive" && !isWithinCustomerServiceWindow(contact.last_seen_at ?? null)) {
    throw new ApiError(400, "CUSTOMER_SERVICE_WINDOW_CLOSED",
      "Session interactive messages require an inbound customer message within the 24-hour customer-service window. Use an approved message template outside this window.");
  }

  const token = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const graphVersion = Deno.env.get("WHATSAPP_GRAPH_API_VERSION");
  if (!token || !phoneNumberId || !graphVersion) {
    throw new ApiError(503, "BACKEND_CONFIGURATION_ERROR", "Outbound WhatsApp credentials/configuration are not complete.");
  }
  if (!/^v\d+\.\d+$/.test(graphVersion)) {
    throw new ApiError(503, "BACKEND_CONFIGURATION_ERROR", "WHATSAPP_GRAPH_API_VERSION must use documented vNN.N format.");
  }

  const now = new Date().toISOString();
  const initial = await db.from("whatsapp_messages").insert({
    contact_id: contact.id,
    to_number: to,
    direction: "outbound",
    message_type: type,
    text_body: type === "text" ? content.body : null,
    status: "pending",
    message_timestamp: now,
    idempotency_key: idempotencyKey,
    meta_payload: { send_state: "pending", type, idempotency: { payload_hash: fingerprint } },
  }).select("id,meta_message_id,status,created_at").single();

  if (initial.error?.code === "23505") {
    const { data: raced, error: raceError } = await db.from("whatsapp_messages")
      .select("id,meta_message_id,status,created_at,meta_payload")
      .eq("idempotency_key", idempotencyKey).single();
    if (raceError) throw raceError;
    return resolveReplay(raced);
  }
  if (initial.error) throw initial.error;

  const messagePayload: Record<string, unknown> = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to,
    type,
    [type]: content,
  };

  let response: Response;
  let result: Record<string, any> = {};
  try {
    response = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(messagePayload),
      signal: AbortSignal.timeout(20000),
    });
    result = await response.json().catch(() => ({}));
  } catch {
    const { error: persistError } = await db.from("whatsapp_messages").update({
      status: "unknown",
      meta_payload: {
        send_state: "outcome_unknown",
        type,
        idempotency: { payload_hash: fingerprint },
      },
      updated_at: new Date().toISOString(),
    }).eq("id", initial.data.id);
    if (persistError) console.error("Could not persist unknown send outcome:", persistError.message);
    throw new ApiError(504, "SEND_OUTCOME_UNKNOWN",
      "The send outcome could not be confirmed. Do not retry automatically; verify the message status first.",
      { message_id: initial.data.id, status: "unknown", replayed: false });
  }

  if (!response.ok) {
    const { error: persistError } = await db.from("whatsapp_messages").update({
      status: "failed",
      meta_payload: {
        send_state: "rejected",
        type,
        idempotency: { payload_hash: fingerprint },
        meta_error: result?.error ?? null,
      },
      updated_at: new Date().toISOString(),
    }).eq("id", initial.data.id);
    if (persistError) console.error("Could not persist Meta rejection:", persistError.message);
    throw new ApiError(502, "META_REQUEST_REJECTED", "Meta rejected the message request.",
      { message_id: initial.data.id, status: "failed", meta_error: result?.error ?? null, replayed: false });
  }

  const metaMessageId = typeof result?.messages?.[0]?.id === "string" ? result.messages[0].id : null;
  if (!metaMessageId) {
    const { error: persistError } = await db.from("whatsapp_messages").update({
      status: "unknown",
      meta_payload: {
        send_state: "accepted_without_message_id",
        type,
        idempotency: { payload_hash: fingerprint },
        meta_response: result,
      },
      updated_at: new Date().toISOString(),
    }).eq("id", initial.data.id);
    if (persistError) console.error("Could not persist uncorrelated Meta response:", persistError.message);
    throw new ApiError(502, "META_RESPONSE_UNCORRELATED",
      "Meta returned a successful response without a message ID. The outcome requires manual verification.",
      { message_id: initial.data.id, status: "unknown", replayed: false });
  }

  const { data: saved, error: saveError } = await db.from("whatsapp_messages").update({
    meta_message_id: metaMessageId,
    status: "accepted",
    meta_payload: {
      send_state: "accepted",
      type,
      idempotency: { payload_hash: fingerprint },
      request_payload: messagePayload,
      meta_response: result,
    },
    updated_at: new Date().toISOString(),
  }).eq("id", initial.data.id).select("id,meta_message_id,status,created_at").single();

  if (saveError) {
    throw new ApiError(500, "MESSAGE_PERSISTENCE_FAILED",
      "Meta accepted the request, but the response could not be fully saved. Do not resend automatically.",
      { message_id: initial.data.id, status: "unknown", replayed: false });
  }

  try {
    await applyPendingStatuses(db, metaMessageId);
    await reconcilePendingInteractiveReplies(db, metaMessageId, initial.data.id);
  } catch (error) {
    console.error("Pending status reconciliation failed:", error instanceof Error ? error.message : "unknown error");
  }

  return {
    message_id: saved.id,
    meta_message_id: saved.meta_message_id,
    status: saved.status,
    created_at: saved.created_at,
    replayed: false,
  };
}


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.method === "GET") {
    const url = new URL(req.url);
    if ((url.pathname.endsWith("/whatsapp-messages") || url.pathname.endsWith("/whatsapp-messages/")) &&
        (url.searchParams.get("action") ?? "health") === "health") {
      return json({ ok: true, service: "whatsapp-messages" });
    }
    return json(responseFailure("NOT_FOUND", "This endpoint only supports message sending."), 404);
  }
  if (req.method !== "POST") {
    return json(responseFailure("METHOD_NOT_ALLOWED", "Method not allowed."), 405);
  }

  const rawBody = await req.text();
  if (new TextEncoder().encode(rawBody).byteLength > 1_000_000) {
    return json(responseFailure("PAYLOAD_TOO_LARGE", "Payload too large."), 413);
  }

  let body: Record<string, any>;
  try { body = JSON.parse(rawBody); }
  catch { return json(responseFailure("INVALID_JSON", "A valid JSON body is required."), 400); }
  if (!isObject(body)) return json(responseFailure("INVALID_REQUEST", "A JSON object is required."), 400);
  if (body.action !== "send_text" && body.action !== "send_message") {
    return json(responseFailure("UNSUPPORTED_ACTION", "Only send_text and send_message actions are supported."), 400);
  }

  try {
    const result = await sendMessage(admin(), body);
    return json(responseSuccess(result), 200);
  } catch (error) {
    if (error instanceof ApiError) {
      return json(responseFailure(error.code, error.message, error.data), error.status);
    }
    const message = error instanceof Error ? error.message : "Unexpected server error.";
    if (/credentials|configuration/i.test(message)) {
      return json(responseFailure("BACKEND_CONFIGURATION_ERROR", "Backend configuration is incomplete."), 503);
    }
    console.error("whatsapp-messages request failed:", message);
    return json(responseFailure("INTERNAL_ERROR", "The message request could not be completed."), 500);
  }
});
