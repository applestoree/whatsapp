import { createClient } from "npm:@supabase/supabase-js@2";
import { isWithinCustomerServiceWindow, validateInteractive } from "./interactive.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
};
const allowedStatuses = ["received", "accepted", "sent", "delivered", "read", "failed", "deleted", "unknown"];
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

async function applyPendingStatuses(db: ReturnType<typeof admin>, metaMessageId: string) {
  const { data: message, error: messageError } = await db.from("whatsapp_messages")
    .select("id,status,status_timestamp,meta_payload").eq("meta_message_id", metaMessageId).maybeSingle();
  if (messageError) throw messageError;
  if (!message) return;
  const { data: events, error: eventsError } = await db.from("whatsapp_message_status_events")
    .select("id,status,status_timestamp,payload,errors").eq("meta_message_id", metaMessageId)
    .is("processed_at", null).order("status_timestamp", { ascending: true, nullsFirst: true });
  if (eventsError) throw eventsError;
  const rank: Record<string, number> = { received: 0, accepted: 1, sent: 2, failed: 3, delivered: 4, read: 5 };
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

async function upsertContact(db: ReturnType<typeof admin>, waId: string, profileName?: string, phoneNumber?: string) {
  const row: Record<string, unknown> = { wa_id: waId, phone_number: phoneNumber ?? waId, updated_at: new Date().toISOString() };
  if (profileName !== undefined) row.profile_name = profileName;
  const { data, error } = await db.from("whatsapp_contact")
    .upsert(row, { onConflict: "wa_id" }).select("*").single();
  if (error) throw error;
  return data;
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
  if (!validPhone(body.to)) throw new Error("A valid recipient phone number is required.");
  const to = normalizePhone(body.to);
  const token = Deno.env.get("WHATSAPP_ACCESS_TOKEN");
  const phoneNumberId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID");
  const graphVersion = Deno.env.get("WHATSAPP_GRAPH_API_VERSION");
  if (!token || !phoneNumberId || !graphVersion) throw new Error("Outbound WhatsApp credentials/configuration are not complete.");
  if (!/^v\d+\.\d+$/.test(graphVersion)) throw new Error("WHATSAPP_GRAPH_API_VERSION must use documented vNN.N format.");

  const { type, content } = buildMessage(body);
  const idempotencyKey = typeof body.idempotency_key === "string" ? body.idempotency_key.trim() : null;
  if (idempotencyKey && (idempotencyKey.length < 1 || idempotencyKey.length > 128)) throw new Error("idempotency_key must be 1-128 characters.");
  if (idempotencyKey) {
    const { data: prior, error } = await db.from("whatsapp_messages").select("id,meta_message_id,status,created_at")
      .eq("idempotency_key", idempotencyKey).maybeSingle();
    if (error) throw error;
    if (prior) return { data: prior, replayed: true };
  }

  // Session interactive messages (including CTA URL and interactive Flows) require
  // an inbound customer message within the preceding 24-hour customer-service window.
  // Approved template messages use type="template" and are intentionally not blocked here.
  if (type === "interactive") {
    const { data: recipient, error: recipientError } = await db.from("whatsapp_contact")
      .select("last_seen_at").eq("wa_id", to).maybeSingle();
    if (recipientError) throw recipientError;
    if (!isWithinCustomerServiceWindow(recipient?.last_seen_at ?? null)) {
      throw new Error("Session interactive messages require an inbound customer message within the 24-hour customer-service window. Use an approved message template outside this window.");
    }
  }

  const contact = await upsertContact(db, to, undefined, to);
  const initial = await db.from("whatsapp_messages").insert({
    contact_id: contact.id, to_number: to, direction: "outbound", message_type: type,
    text_body: type === "text" ? content.body : null, status: "unknown",
    message_timestamp: new Date().toISOString(), idempotency_key: idempotencyKey,
    meta_payload: { send_state: "pending", type },
  }).select("id,meta_message_id,status,created_at").single();

  if (initial.error?.code === "23505" && idempotencyKey) {
    const { data: prior, error } = await db.from("whatsapp_messages").select("id,meta_message_id,status,created_at")
      .eq("idempotency_key", idempotencyKey).single();
    if (error) throw error;
    return { data: prior, replayed: true };
  }
  if (initial.error) throw initial.error;

  const payload: Record<string, unknown> = {
    messaging_product: "whatsapp", recipient_type: "individual", to, type,
    [type]: content,
  };
  let response: Response;
  let result: Record<string, any> = {};
  try {
    response = await fetch(`https://graph.facebook.com/${graphVersion}/${phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(20000),
    });
    result = await response.json().catch(() => ({}));
  } catch (error) {
    await db.from("whatsapp_messages").update({
      status: "failed", meta_payload: { send_state: "network_error", error: error instanceof Error ? error.message : "network error" },
      updated_at: new Date().toISOString(),
    }).eq("id", initial.data.id);
    throw new Error("Meta request failed or timed out. Do not retry with the same idempotency key.");
  }

  if (!response.ok) {
    await db.from("whatsapp_messages").update({
      status: "failed", meta_payload: { send_state: "rejected", meta_error: result?.error ?? null },
      updated_at: new Date().toISOString(),
    }).eq("id", initial.data.id);
    return { error: "Meta rejected the message request.", details: result?.error ?? null, status: 502 };
  }

  const metaMessageId = typeof result?.messages?.[0]?.id === "string" ? result.messages[0].id : null;
  const { data: saved, error: saveError } = await db.from("whatsapp_messages").update({
    meta_message_id: metaMessageId, status: "accepted",
    meta_payload: { send_state: "accepted", type, request_payload: payload, meta_response: result },
    updated_at: new Date().toISOString(),
  }).eq("id", initial.data.id).select("id,meta_message_id,status,created_at").single();
  if (saveError) throw saveError;
  if (metaMessageId) {
    await applyPendingStatuses(db, metaMessageId);
    await reconcilePendingInteractiveReplies(db, metaMessageId, initial.data.id);
  }
  return { data: saved, meta: { messaging_product: result?.messaging_product ?? "whatsapp" }, replayed: false };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (req.headers.get("content-length") && Number(req.headers.get("content-length")) > 1_000_000) return json({ error: "Payload too large." }, 413);

  try {
    const url = new URL(req.url);
    const db = admin();

    if (req.method === "GET") {
      const action = url.searchParams.get("action") ?? "health";
      if (action === "health") return json({ ok: true, service: "whatsapp-messages" });
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50), 1), 100);
      const offset = Math.max(Number(url.searchParams.get("offset") ?? 0), 0);
      if (!Number.isInteger(limit) || !Number.isInteger(offset)) return json({ error: "Invalid pagination." }, 400);

      if (action === "contacts") {
        let query = db.from("whatsapp_contact")
          .select("id,wa_id,profile_name,phone_number,last_seen_at,created_at,updated_at")
          .order("updated_at", { ascending: false }).range(offset, offset + limit - 1);
        const id = url.searchParams.get("id");
        if (id) query = query.eq("id", id);
        const waId = url.searchParams.get("wa_id");
        if (waId) query = query.eq("wa_id", waId);
        const { data, error } = await query;
        if (error) throw error;
        return json({ data, limit, offset });
      }

      if (action === "messages") {
        let query = db.from("whatsapp_messages")
          .select("id,contact_id,meta_message_id,from_number,to_number,direction,message_type,text_body,status,message_timestamp,status_timestamp,media_id,meta_payload,idempotency_key,created_at,updated_at")
          .order("message_timestamp", { ascending: false, nullsFirst: false }).range(offset, offset + limit - 1);
        const id = url.searchParams.get("id");
        if (id) query = query.eq("id", id);
        const contactId = url.searchParams.get("contact_id");
        if (contactId) query = query.eq("contact_id", contactId);
        const status = url.searchParams.get("status");
        if (status && allowedStatuses.includes(status)) query = query.eq("status", status);
        const { data, error } = await query;
        if (error) throw error;
        return json({ data, limit, offset });
      }
      return json({ error: "Unknown action." }, 400);
    }

    if (req.method === "POST") {
      let body: Record<string, any>;
      try { body = await req.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
      if (!isObject(body)) return json({ error: "JSON object required." }, 400);

      if (body.action === "upsert_contact" || body.action === "create_contact") {
        if (typeof body.wa_id !== "string" || !/^\d{6,20}$/.test(body.wa_id.trim())) return json({ error: "wa_id must contain 6-20 digits." }, 400);
        if (body.profile_name !== undefined && (typeof body.profile_name !== "string" || body.profile_name.length > 200)) return json({ error: "Invalid profile_name." }, 400);
        if (body.phone_number !== undefined && !validPhone(body.phone_number)) return json({ error: "Invalid phone_number." }, 400);
        const data = await upsertContact(db, body.wa_id.trim(), body.profile_name, body.phone_number ? normalizePhone(body.phone_number) : undefined);
        return json({ data }, 201);
      }

      if (body.action === "create_message") {
        if (!["inbound", "outbound"].includes(body.direction)) return json({ error: "direction must be inbound or outbound." }, 400);
        if (body.contact_id !== undefined && body.contact_id !== null && typeof body.contact_id !== "string") return json({ error: "Invalid contact_id." }, 400);
        if (body.message_type !== undefined && !allowedTypes.includes(body.message_type) && body.message_type !== "unknown") return json({ error: "Unsupported message_type." }, 400);
        if (body.text_body !== undefined && body.text_body !== null && typeof body.text_body !== "string") return json({ error: "text_body must be text." }, 400);
        if (body.meta_payload !== undefined && !isObject(body.meta_payload)) return json({ error: "meta_payload must be an object." }, 400);
        const row = {
          contact_id: body.contact_id ?? null, meta_message_id: body.meta_message_id ?? null,
          from_number: body.from_number ?? null, to_number: body.to_number ?? null, direction: body.direction,
          message_type: body.message_type ?? "text", text_body: typeof body.text_body === "string" ? body.text_body.slice(0, 10000) : null,
          status: allowedStatuses.includes(body.status) ? body.status : "received",
          message_timestamp: body.message_timestamp ?? new Date().toISOString(), media_id: body.media_id ?? null,
          idempotency_key: typeof body.idempotency_key === "string" ? body.idempotency_key : null,
          meta_payload: body.meta_payload ?? {},
        };
        const { data, error } = await db.from("whatsapp_messages").insert(row).select("*").single();
        if (error) throw error;
        if (row.meta_message_id) await applyPendingStatuses(db, row.meta_message_id);
        return json({ data }, 201);
      }

      if (body.action === "send_text" || body.action === "send_message") {
        try {
          const result = await sendMessage(db, body);
          if ("status" in result) return json({ error: result.error, details: result.details }, result.status);
          return json(result, result.replayed ? 200 : 201);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Invalid send request.";
          const status = /credentials|configuration/.test(message) ? 503 : 400;
          return json({ error: message }, status);
        }
      }
      return json({ error: "Unknown action." }, 400);
    }

    if (req.method === "PATCH") {
      let body: Record<string, any>;
      try { body = await req.json(); } catch { return json({ error: "Invalid JSON body." }, 400); }
      if (!isObject(body) || typeof body.id !== "string" || !body.id) return json({ error: "id is required." }, 400);
      const resource = body.resource ?? url.searchParams.get("resource") ?? "messages";
      if (resource === "contacts") {
        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (typeof body.wa_id === "string" && /^\d{6,20}$/.test(body.wa_id.trim())) patch.wa_id = body.wa_id.trim();
        else if (body.wa_id !== undefined) return json({ error: "Invalid wa_id." }, 400);
        if (typeof body.profile_name === "string" && body.profile_name.length <= 200) patch.profile_name = body.profile_name;
        else if (body.profile_name !== undefined) return json({ error: "Invalid profile_name." }, 400);
        if (typeof body.phone_number === "string" && validPhone(body.phone_number)) patch.phone_number = normalizePhone(body.phone_number);
        else if (body.phone_number !== undefined) return json({ error: "Invalid phone_number." }, 400);
        if (Object.keys(patch).length === 1) return json({ error: "No supported fields to update." }, 400);
        const { data, error } = await db.from("whatsapp_contact").update(patch).eq("id", body.id).select("*").maybeSingle();
        if (error) throw error;
        if (!data) return json({ error: "Contact not found." }, 404);
        return json({ data });
      }
      if (resource !== "messages") return json({ error: "resource must be contacts or messages." }, 400);
      const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
      if (typeof body.text_body === "string" && body.text_body.length <= 10000) patch.text_body = body.text_body;
      else if (body.text_body !== undefined) return json({ error: "Invalid text_body." }, 400);
      if (typeof body.status === "string" && allowedStatuses.includes(body.status)) patch.status = body.status;
      else if (body.status !== undefined) return json({ error: "Invalid status." }, 400);
      if (typeof body.message_type === "string" && (allowedTypes.includes(body.message_type) || body.message_type === "unknown")) patch.message_type = body.message_type;
      else if (body.message_type !== undefined) return json({ error: "Invalid message_type." }, 400);
      if (typeof body.meta_payload === "object" && body.meta_payload !== null && !Array.isArray(body.meta_payload)) patch.meta_payload = body.meta_payload;
      else if (body.meta_payload !== undefined) return json({ error: "Invalid meta_payload." }, 400);
      if (Object.keys(patch).length === 1) return json({ error: "No supported fields to update." }, 400);
      const { data, error } = await db.from("whatsapp_messages").update(patch).eq("id", body.id)
        .select("id,meta_message_id,status,text_body,updated_at").maybeSingle();
      if (error) throw error;
      if (!data) return json({ error: "Message not found." }, 404);
      return json({ data });
    }

    if (req.method === "DELETE") {
      const id = url.searchParams.get("id");
      const resource = url.searchParams.get("resource");
      if (!id || !["contacts", "messages"].includes(resource ?? "")) return json({ error: "resource and id are required." }, 400);
      const table = resource === "contacts" ? "whatsapp_contact" : "whatsapp_messages";
      const { data: existing, error: findError } = await db.from(table).select("id").eq("id", id).maybeSingle();
      if (findError) throw findError;
      if (!existing) return json({ error: "Record not found." }, 404);
      const { error } = await db.from(table).delete().eq("id", id);
      if (error?.code === "23503") return json({ error: "Contact has related messages; delete or reassign them first." }, 409);
      if (error) throw error;
      return json({ deleted: true, resource, id });
    }

    return json({ error: "Method not allowed." }, 405);
  } catch (error) {
    console.error("whatsapp-messages request failed:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "Request failed. Check input and server configuration." }, 500);
  }
});
