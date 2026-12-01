function isObject(value: unknown): value is Record<string, any> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function requireTextObject(value: unknown, label: string, max = 1024) {
  if (!isObject(value) || typeof value.text !== "string" || !value.text.trim() || value.text.length > max) {
    throw new Error(label + " must contain text of 1-" + max + " characters.");
  }
}

function validAbsoluteHttpUrl(value: unknown): value is string {
  if (typeof value !== "string" || !value || value !== value.trim()) return false;
  try {
    const parsed = new URL(value);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") && !!parsed.hostname &&
      !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

function validateCtaUrl(content: Record<string, any>) {
  requireTextObject(content.body, "CTA URL body", 1024);

  if (content.header !== undefined) {
    const header = content.header;
    if (!isObject(header) || !["text", "image", "video", "document"].includes(header.type)) {
      throw new Error("CTA URL header must be text, image, video, or document.");
    }
    if (header.type === "text") {
      if (typeof header.text !== "string" || !header.text.trim() || header.text.length > 60) {
        throw new Error("CTA URL text header must contain 1-60 characters.");
      }
    } else {
      const media = header[header.type];
      if (!isObject(media) || !validAbsoluteHttpUrl(media.link) || !media.link.startsWith("https://")) {
        throw new Error("CTA URL media header requires an HTTPS asset link that Meta can access publicly.");
      }
    }
  }

  if (content.footer !== undefined) requireTextObject(content.footer, "CTA URL footer", 60);

  const action = content.action;
  if (!isObject(action) || action.name !== "cta_url" || !isObject(action.parameters)) {
    throw new Error("CTA URL requires action.name=cta_url and action.parameters.");
  }
  const { display_text, url } = action.parameters;
  if (typeof display_text !== "string" || !display_text.trim() || display_text.length > 20) {
    throw new Error("CTA URL display_text must contain 1-20 characters.");
  }
  if (!validAbsoluteHttpUrl(url)) {
    throw new Error("CTA URL parameters.url must be a valid absolute HTTP or HTTPS URL.");
  }
}

export function validateInteractive(content: Record<string, any>) {
  const subtype = content.type, action = content.action;
  if (subtype === "cta_url") {
    validateCtaUrl(content);
    return;
  }
  if (!["button", "list", "product", "product_list", "flow"].includes(subtype)) {
    throw new Error("Unsupported interactive subtype. Supported: button, list, product, product_list, flow, cta_url.");
  }
  if (!isObject(action)) throw new Error("Interactive action must be an object.");
  if (content.body !== undefined) requireTextObject(content.body, "Interactive body");
  else if (subtype !== "flow") throw new Error("Interactive body is required.");
  if (content.footer !== undefined) requireTextObject(content.footer, "Interactive footer", 60);
  if (subtype === "button") {
    if (!Array.isArray(action.buttons) || action.buttons.length < 1 || action.buttons.length > 3) throw new Error("Reply Buttons require 1-3 buttons.");
    for (const b of action.buttons) if (!isObject(b) || b.type !== "reply" || !isObject(b.reply) || typeof b.reply.id !== "string" || !b.reply.id.trim() || b.reply.id !== b.reply.id.trim() || typeof b.reply.title !== "string" || !b.reply.title.trim() || b.reply.title.length > 20) throw new Error("Each Reply Button requires type=reply and reply.id/reply.title (title max 20 characters).");
    if (content.header !== undefined && (!isObject(content.header) || !["text","image","video","document"].includes(content.header.type) || (content.header.type === "text" && (typeof content.header.text !== "string" || content.header.text.length > 60)))) throw new Error("Invalid Reply Buttons header.");
  } else if (subtype === "list") {
    if (typeof action.button !== "string" || !action.button.trim() || action.button.length > 20 || !Array.isArray(action.sections) || action.sections.length < 1 || action.sections.length > 10) throw new Error("List Messages require action.button (max 20 characters) and 1-10 sections.");
    let count = 0;
    for (const s of action.sections) {
      if (!isObject(s) || !Array.isArray(s.rows) || !s.rows.length || (s.title !== undefined && (typeof s.title !== "string" || s.title.length > 24))) throw new Error("Each List Message section requires rows; section title max 24 characters.");
      count += s.rows.length;
      for (const row of s.rows) if (!isObject(row) || typeof row.id !== "string" || !row.id.trim() || typeof row.title !== "string" || !row.title.trim() || row.title.length > 24 || (row.description !== undefined && (typeof row.description !== "string" || row.description.length > 72))) throw new Error("Each List Message row requires id/title (title max 24; description max 72 characters).");
    }
    if (count > 10) throw new Error("List Messages support a maximum of 10 rows in total.");
    if (content.header !== undefined && (!isObject(content.header) || content.header.type !== "text" || typeof content.header.text !== "string" || content.header.text.length > 60)) throw new Error("List Message header must be text and at most 60 characters.");
  } else if (subtype === "product") {
    if (typeof action.catalog_id !== "string" || !action.catalog_id.trim() || typeof action.product_retailer_id !== "string" || !action.product_retailer_id.trim()) throw new Error("Single Product requires action.catalog_id and action.product_retailer_id.");
  } else if (subtype === "product_list") {
    if (typeof action.catalog_id !== "string" || !action.catalog_id.trim() || !Array.isArray(action.sections) || !action.sections.length) throw new Error("Multi Product requires action.catalog_id and at least one section.");
    if (!isObject(content.header) || content.header.type !== "text" || typeof content.header.text !== "string" || !content.header.text.trim()) throw new Error("Multi Product requires a text header.");
    let count = 0;
    for (const s of action.sections) {
      if (!isObject(s) || !Array.isArray(s.product_items) || !s.product_items.length) throw new Error("Each Multi Product section requires product_items.");
      count += s.product_items.length;
      for (const item of s.product_items) if (!isObject(item) || typeof item.product_retailer_id !== "string" || !item.product_retailer_id.trim()) throw new Error("Each Multi Product item requires product_retailer_id.");
    }
    if (count > 30) throw new Error("Multi Product supports a maximum of 30 products.");
  } else if (subtype === "flow") {
    if (action.name !== "flow" || !isObject(action.parameters)) throw new Error("WhatsApp Flows requires action.name=flow and action.parameters.");
    const p = action.parameters;
    if (typeof p.flow_message_version !== "string" || !p.flow_message_version || typeof p.flow_cta !== "string" || !p.flow_cta.trim() || (!(typeof p.flow_id === "string" && p.flow_id.trim()) && !(typeof p.flow_name === "string" && p.flow_name.trim()))) throw new Error("WhatsApp Flows requires flow_message_version, flow_cta, and flow_id or flow_name.");
  }
}

export function isWithinCustomerServiceWindow(lastSeenAt: string | null, nowMs = Date.now()): boolean {
  if (!lastSeenAt) return false;
  const timestamp = Date.parse(lastSeenAt);
  const age = nowMs - timestamp;
  return Number.isFinite(timestamp) && age >= 0 && age <= 24 * 60 * 60 * 1000;
}
