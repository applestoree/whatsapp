import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-hub-signature-256",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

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

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function signatureIsValid(rawBody: string, signature: string, appSecret: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody)));
  const hex = [...digest].map((b) => b.toString(16).padStart(2, "0")).join("");
  return constantTimeEqual(signature.toLowerCase(), `sha256=${hex}`);
}

function unixTime(value: unknown): string | null {
  if (typeof value !== "string" || !/^\d+$/.test(value)) return null;
  const date = new Date(Number(value) * 1000);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function sha256Base64ToHex(value: unknown): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") throw new Error("Media SHA-256 must be a Base64 string.");
  const encoded = value.trim();
  let binary: string;
  try {
    binary = atob(encoded);
  } catch {
    throw new Error("Media SHA-256 is not valid Base64.");
  }
  if (binary.length !== 32) {
    throw new Error("Media SHA-256 Base64 value must decode to exactly 32 bytes.");
  }
  return [...binary].map((character) => character.charCodeAt(0).toString(16).padStart(2, "0")).join("");
}

function mediaId(message: Record<string, any>): string | null {
  const type = typeof message.type === "string" ? message.type : "";
  const id = message[type]?.id;
  return typeof id === "string" ? id : null;
}

async function upsertContact(db: ReturnType<typeof admin>, waId: string, profileName?: string, seenAt?: string | null) {
  const { data: current, error: findError } = await db.from("whatsapp_contact")
    .select("id,last_seen_at").eq("wa_id", waId).maybeSingle();
  if (findError) throw findError;
  const patch: Record<string, unknown> = { phone_number: waId, updated_at: new Date().toISOString() };
  if (profileName) patch.profile_name = profileName.slice(0, 200);
  if (seenAt && (!current?.last_seen_at || Date.parse(seenAt) > Date.parse(current.last_seen_at))) patch.last_seen_at = seenAt;
  if (current?.id) {
    const { error } = await db.from("whatsapp_contact").update(patch).eq("id", current.id);
    if (error) throw error;
    return current.id as string;
  }
  const { data, error } = await db.from("whatsapp_contact").insert({ wa_id: waId, ...patch }).select("id").single();
  if (error?.code === "23505") {
    const { data: raced, error: raceError } = await db.from("whatsapp_contact").select("id").eq("wa_id", waId).single();
    if (raceError) throw raceError;
    return raced.id as string;
  }
  if (error) throw error;
  return data.id as string;
}

const statusRank: Record<string, number> = { received: 0, pending: 1, accepted: 2, sent: 3, failed: 4, delivered: 5, read: 6 };

async function applyPendingStatuses(db: ReturnType<typeof admin>, metaMessageId: string) {
  const { data: message, error: messageError } = await db.from("whatsapp_messages")
    .select("id,status,status_timestamp,meta_payload").eq("meta_message_id", metaMessageId).maybeSingle();
  if (messageError) throw messageError;
  if (!message) return;

  const { data: events, error: eventsError } = await db.from("whatsapp_message_status_events")
    .select("id,status,status_timestamp,payload,errors").eq("meta_message_id", metaMessageId)
    .is("processed_at", null).order("status_timestamp", { ascending: true, nullsFirst: true });
  if (eventsError) throw eventsError;

  let currentStatus = message.status ?? "received";
  let currentTimestamp = message.status_timestamp ? Date.parse(message.status_timestamp) : Number.NEGATIVE_INFINITY;
  let metaPayload = message.meta_payload && typeof message.meta_payload === "object" ? message.meta_payload : {};

  for (const event of events ?? []) {
    const eventTimestamp = event.status_timestamp ? Date.parse(event.status_timestamp) : Number.NEGATIVE_INFINITY;
    const newer = eventTimestamp > currentTimestamp;
    const sameTimeHigherRank = eventTimestamp === currentTimestamp && (statusRank[event.status] ?? -1) > (statusRank[currentStatus] ?? -1);
    const notRegression = (statusRank[event.status] ?? -1) >= (statusRank[currentStatus] ?? -1);
    if (notRegression && (newer || sameTimeHigherRank)) {
      currentStatus = event.status;
      if (Number.isFinite(eventTimestamp)) currentTimestamp = eventTimestamp;
      metaPayload = { ...metaPayload, latest_status_event: event.payload, status_errors: event.errors ?? [] };
      const update: Record<string, unknown> = {
        status: currentStatus,
        updated_at: new Date().toISOString(),
        meta_payload: metaPayload,
      };
      if (event.status_timestamp) update.status_timestamp = event.status_timestamp;
      const { error } = await db.from("whatsapp_messages").update(update).eq("id", message.id);
      if (error) throw error;
    }
    const { error: markError } = await db.from("whatsapp_message_status_events")
      .update({ processed_at: new Date().toISOString() }).eq("id", event.id);
    if (markError) throw markError;
  }
}

async function persistStatus(db: ReturnType<typeof admin>, item: Record<string, any>) {
  if (typeof item.id !== "string" || !item.id || !["sent", "delivered", "read", "failed"].includes(item.status)) return;
  const timestamp = unixTime(item.timestamp);
  let lookup = db.from("whatsapp_message_status_events").select("id").eq("meta_message_id", item.id).eq("status", item.status);
  lookup = timestamp ? lookup.eq("status_timestamp", timestamp) : lookup.is("status_timestamp", null);
  const { data: existing, error: findError } = await lookup.maybeSingle();
  if (findError) throw findError;
  if (!existing) {
    const { error } = await db.from("whatsapp_message_status_events").insert({
      meta_message_id: item.id,
      status: item.status,
      status_timestamp: timestamp,
      recipient_id: typeof item.recipient_id === "string" ? item.recipient_id : null,
      errors: Array.isArray(item.errors) ? item.errors : [],
      payload: item,
    });
    if (error && error.code !== "23505") throw error;
  }
  await applyPendingStatuses(db, item.id);
}


type NormalizedInteractiveReply = {
  interactionType: "button_reply" | "list_reply" | "nfm_reply";
  selectedId: string | null;
  selectedTitle: string | null;
  selectedDescription: string | null;
  flowName: string | null;
  responseData: Record<string, unknown>;
};

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function normalizeInteractiveReply(message: Record<string, any>): NormalizedInteractiveReply | null {
  const interactive = message.interactive && typeof message.interactive === "object" ? message.interactive : {};

  if (interactive.button_reply && typeof interactive.button_reply === "object") {
    const reply = interactive.button_reply;
    return { interactionType: "button_reply", selectedId: asString(reply.id), selectedTitle: asString(reply.title), selectedDescription: null, flowName: null, responseData: { ...reply } };
  }
  if (interactive.list_reply && typeof interactive.list_reply === "object") {
    const reply = interactive.list_reply;
    return { interactionType: "list_reply", selectedId: asString(reply.id), selectedTitle: asString(reply.title), selectedDescription: asString(reply.description), flowName: null, responseData: { ...reply } };
  }
  if (interactive.nfm_reply && typeof interactive.nfm_reply === "object") {
    const reply = interactive.nfm_reply;
    const rawResponse = reply.response_json ?? null;
    let parsedResponse: unknown = rawResponse;
    if (typeof rawResponse === "string") {
      try { parsedResponse = JSON.parse(rawResponse); }
      catch { parsedResponse = { raw_response_json: rawResponse }; }
    }
    const responseData = parsedResponse !== null && typeof parsedResponse === "object" && !Array.isArray(parsedResponse)
      ? parsedResponse as Record<string, unknown>
      : parsedResponse === null ? {} : { response_json: parsedResponse };
    // nfm_reply.name is an action name, not a guaranteed Flow identity. Keep the original
    // Meta message (including name and response_json) in meta_payload; do not mislabel it.
    return { interactionType: "nfm_reply", selectedId: null, selectedTitle: null, selectedDescription: null, flowName: null, responseData };
  }
  // Template quick-reply callbacks use message.type="button".
  if (message.type === "button" && message.button && typeof message.button === "object") {
    const reply = message.button;
    return { interactionType: "button_reply", selectedId: asString(reply.payload), selectedTitle: asString(reply.text), selectedDescription: null, flowName: null, responseData: { ...reply } };
  }
  return null;
}

async function persistMessage(db: ReturnType<typeof admin>, message: Record<string, any>, profileName?: string) {
  if (typeof message.id !== "string" || !message.id || typeof message.from !== "string" || !message.from) return null;

  const timestamp = unixTime(message.timestamp);
  const contactId = await upsertContact(db, message.from, profileName, timestamp);
  const type = typeof message.type === "string" ? message.type : "unknown";
  const normalizedReply = normalizeInteractiveReply(message);
  let normalizedText: string | null = type === "text" && typeof message.text?.body === "string" ? message.text.body.slice(0, 10000) : null;

  if (normalizedReply?.selectedTitle) normalizedText = normalizedReply.selectedTitle.slice(0, 10000);
  else if (normalizedReply?.interactionType === "nfm_reply" && typeof message.interactive?.nfm_reply?.response_json === "string") {
    normalizedText = message.interactive.nfm_reply.response_json.slice(0, 10000);
  }

  const row = {
    contact_id: contactId,
    meta_message_id: message.id,
    from_number: message.from,
    direction: "inbound",
    message_type: type,
    text_body: normalizedText,
    status: "received",
    message_timestamp: timestamp,
    media_id: mediaId(message),
    media_mime_type: typeof message[message.type]?.mime_type === "string" ? message[message.type].mime_type.slice(0, 255) : null,
    media_sha256: sha256Base64ToHex(message[message.type]?.sha256),
    media_filename: typeof message[message.type]?.filename === "string" ? message[message.type].filename.slice(0, 512) : null,
    media_caption: typeof message[message.type]?.caption === "string" ? message[message.type].caption.slice(0, 4096) : null,
    media_download_status: mediaId(message) ? "pending" : "not_applicable",
    meta_payload: normalizedReply ? {
      ...message,
      _normalized: {
        interactive_reply: {
          subtype: normalizedReply.interactionType,
          id: normalizedReply.selectedId,
          title: normalizedReply.selectedTitle,
          ...(normalizedReply.selectedDescription ? { description: normalizedReply.selectedDescription } : {}),
          ...(normalizedReply.flowName ? { name: normalizedReply.flowName } : {}),
          ...(normalizedReply.interactionType === "nfm_reply" ? { response_json: normalizedReply.responseData } : {}),
        },
      },
    } : message,
    updated_at: new Date().toISOString(),
  };

  const { data: inserted, error: insertError } = await db.from("whatsapp_messages").insert(row).select("id").single();
  let localMessageId: string | null = inserted?.id ?? null;
  if (insertError) {
    if (insertError.code !== "23505") throw insertError;
    const { data: existing, error: findError } = await db.from("whatsapp_messages")
      .select("id").eq("meta_message_id", message.id).maybeSingle();
    if (findError) throw findError;
    localMessageId = existing?.id ?? null;
  }
  if (!localMessageId) throw new Error("Inbound WhatsApp message was not persisted or resolved.");

  if (normalizedReply) {
    let contextMessageId: string | null = null;
    const contextMetaMessageId = typeof message.context?.id === "string" && message.context.id ? message.context.id : null;
    if (contextMetaMessageId) {
      const { data: contextMessage, error: contextError } = await db.from("whatsapp_messages")
        .select("id").eq("meta_message_id", contextMetaMessageId).maybeSingle();
      if (contextError) throw contextError;
      contextMessageId = contextMessage?.id ?? null;
    }

    const interactionRow = {
      message_id: localMessageId,
      context_message_id: contextMessageId,
      interaction_type: normalizedReply.interactionType,
      selected_id: normalizedReply.selectedId,
      selected_title: normalizedReply.selectedTitle,
      selected_description: normalizedReply.selectedDescription,
      flow_name: normalizedReply.flowName,
      response_data: normalizedReply.responseData,
    };
    const { error: interactionError } = await db.from("whatsapp_message_interactions").insert(interactionRow);
    // Duplicate message_id means this inbound webhook retry was already persisted.
    if (interactionError && interactionError.code !== "23505") throw interactionError;

    // Close the race where the outbound Meta ID is attached after the first context lookup
    // but before this interaction row is inserted.
    if (!contextMessageId && contextMetaMessageId) {
      const { data: lateContext, error: lateContextError } = await db.from("whatsapp_messages")
        .select("id").eq("meta_message_id", contextMetaMessageId).maybeSingle();
      if (lateContextError) throw lateContextError;
      if (lateContext?.id) {
        const { error: reconcileError } = await db.from("whatsapp_message_interactions")
          .update({ context_message_id: lateContext.id })
          .eq("message_id", localMessageId)
          .is("context_message_id", null);
        if (reconcileError) throw reconcileError;
      }
    }
  }

  await applyPendingStatuses(db, message.id);
  return localMessageId;
}

async function processWebhook(payload: Record<string, any>) {
  if (payload.object !== "whatsapp_business_account" || !Array.isArray(payload.entry) || payload.entry.length === 0) {
    throw new Error("Unsupported webhook envelope.");
  }

  const expectedPhoneId = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID")?.trim();
  const expectedWabaId = Deno.env.get("WHATSAPP_WABA_ID")?.trim();
  if (!expectedPhoneId) throw new Error("WHATSAPP_PHONE_NUMBER_ID is not configured.");

  const db = admin();
  let processedItems = 0;

  for (const entry of payload.entry) {
    if (!entry || typeof entry.id !== "string" || !entry.id.trim()) {
      throw new Error("Webhook entry is missing its WABA ID.");
    }
    if (expectedWabaId && entry.id !== expectedWabaId) {
      throw new Error("Webhook WABA ID mismatch.");
    }
    if (!Array.isArray(entry.changes)) {
      throw new Error("Webhook entry changes must be an array.");
    }

    for (const change of entry.changes) {
      if (change?.field !== "messages") continue;
      const value = change.value;
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new Error("WhatsApp messages change has an invalid value.");
      }
      if (value.messaging_product !== "whatsapp") {
        throw new Error("Unsupported messaging product.");
      }

      const receivedPhoneId = value.metadata?.phone_number_id;
      if (typeof receivedPhoneId !== "string" || !receivedPhoneId.trim()) {
        throw new Error("Webhook metadata.phone_number_id is required.");
      }
      if (receivedPhoneId !== expectedPhoneId) {
        throw new Error("Webhook phone_number_id mismatch.");
      }

      if (value.contacts !== undefined && !Array.isArray(value.contacts)) {
        throw new Error("Webhook contacts must be an array.");
      }
      if (value.messages !== undefined && !Array.isArray(value.messages)) {
        throw new Error("Webhook messages must be an array.");
      }
      if (value.statuses !== undefined && !Array.isArray(value.statuses)) {
        throw new Error("Webhook statuses must be an array.");
      }

      const itemCount = (value.contacts?.length ?? 0) + (value.messages?.length ?? 0) + (value.statuses?.length ?? 0);
      processedItems += itemCount;
      if (processedItems > 1000) {
        throw new Error("Webhook batch exceeds the supported 1000-item processing limit.");
      }

      // Process sequentially to preserve deterministic ordering and bound database concurrency.
      const names = new Map<string, string>();
      for (const contact of value.contacts ?? []) {
        const waId = typeof contact?.wa_id === "string" ? contact.wa_id : null;
        const name = typeof contact?.profile?.name === "string" ? contact.profile.name : undefined;
        if (!waId || !waId.trim()) continue;
        names.set(waId, name ?? "");
        await upsertContact(db, waId, name);
      }

      for (const message of value.messages ?? []) {
        await persistMessage(db, message, names.get(String(message?.from ?? "")) || undefined);
      }

      for (const status of value.statuses ?? []) {
        await persistStatus(db, status);
      }
    }
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  const url = new URL(req.url);

  if (req.method === "GET") {
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge");
    const expected = Deno.env.get("WHATSAPP_VERIFY_TOKEN");
    if (!expected) return new Response("Webhook verification secret is not configured.", { status: 503, headers: cors });
    if (mode === "subscribe" && token && challenge && constantTimeEqual(token, expected)) {
      return new Response(challenge, { status: 200, headers: { ...cors, "Content-Type": "text/plain" } });
    }
    return new Response("Forbidden", { status: 403, headers: cors });
  }

  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  const appSecret = Deno.env.get("WHATSAPP_APP_SECRET");
  if (!appSecret) return json({ error: "Webhook signature secret is not configured." }, 503);
  if (!Deno.env.get("WHATSAPP_PHONE_NUMBER_ID")?.trim()) {
    return json({ error: "Webhook phone number ID is not configured." }, 503);
  }

  const rawBody = await req.text();
  if (new TextEncoder().encode(rawBody).byteLength > 3_000_000) return json({ error: "Payload too large." }, 413);
  const signature = req.headers.get("x-hub-signature-256") ?? "";
  if (!signature || !(await signatureIsValid(rawBody, signature, appSecret))) return json({ error: "Invalid webhook signature." }, 401);

  let payload: Record<string, any>;
  try { payload = JSON.parse(rawBody); } catch { return json({ error: "Invalid JSON payload." }, 400); }
  try {
    await processWebhook(payload);

    // Forward the original, signature-verified Meta payload to the isolated TRX order handler.
    // Keep this best-effort so an order-handler outage cannot interrupt WhatsApp inbox ingestion.
    try {
      const projectUrl = Deno.env.get("SUPABASE_URL");
      if (projectUrl) {
        const orderResponse = await fetch(`${projectUrl}/functions/v1/trx-order-webhook`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-hub-signature-256": req.headers.get("x-hub-signature-256") ?? "",
          },
          body: rawBody,
        });
        if (!orderResponse.ok) {
          console.error("TRX order webhook forwarding failed:", orderResponse.status);
        }
      }
    } catch (error) {
      console.error("TRX order webhook forwarding error:", error instanceof Error ? error.message : "unknown error");
    }

    return json({ received: true });
  } catch (error) {
    console.error("Webhook processing failed:", error instanceof Error ? error.message : "unknown error");
    return json({ error: "Webhook processing failed." }, 500);
  }
});
