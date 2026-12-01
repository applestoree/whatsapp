import { isWithinCustomerServiceWindow, validateInteractive } from "./interactive.ts";

function assert(condition: unknown, message: string) {
  if (!condition) throw new Error(message);
}
function assertThrows(fn: () => void, message: string) {
  let threw = false;
  try { fn(); } catch { threw = true; }
  assert(threw, message);
}

const validCta = {
  type: "cta_url",
  body: { text: "Open the tracking page" },
  header: { type: "text", text: "Your order" },
  footer: { text: "Thank you" },
  action: { name: "cta_url", parameters: { display_text: "Track order", url: "https://example.com/order/123" } },
};

Deno.test("CTA URL accepts valid payload", () => validateInteractive(validCta));
Deno.test("CTA URL accepts media header with HTTPS asset link", () => {
  validateInteractive({ ...validCta, header: { type: "image", image: { link: "https://cdn.example.com/banner.png" } } });
});
Deno.test("CTA URL rejects missing body", () => {
  assertThrows(() => validateInteractive({ ...validCta, body: undefined }), "body must be required");
});
Deno.test("CTA URL rejects display_text longer than 20 characters", () => {
  assertThrows(() => validateInteractive({ ...validCta, action: { name: "cta_url", parameters: { display_text: "A button label that is too long", url: "https://example.com" } } }), "long display_text must fail");
});
Deno.test("CTA URL rejects malformed or non-web URLs", () => {
  for (const url of ["not-a-url", "javascript:alert(1)", "ftp://example.com/file"]) {
    assertThrows(() => validateInteractive({ ...validCta, action: { name: "cta_url", parameters: { display_text: "Open", url } } }), "invalid URL must fail");
  }
});
Deno.test("CTA URL rejects invalid media header", () => {
  assertThrows(() => validateInteractive({ ...validCta, header: { type: "image", image: { link: "http://insecure.example.com/image.png" } } }), "non-HTTPS media URL must fail");
});
Deno.test("CTA URL rejects footer longer than 60 characters", () => {
  assertThrows(() => validateInteractive({ ...validCta, footer: { text: "x".repeat(61) } }), "long footer must fail");
});
Deno.test("Existing Reply Buttons validation remains active", () => {
  validateInteractive({ type: "button", body: { text: "Choose" }, action: { buttons: [{ type: "reply", reply: { id: "yes", title: "Yes" } }] } });
});
Deno.test("Existing Flow validation remains active", () => {
  validateInteractive({ type: "flow", action: { name: "flow", parameters: { flow_message_version: "3", flow_cta: "Continue", flow_id: "123" } } });
});
Deno.test("24-hour window accepts a recent inbound message", () => {
  assert(isWithinCustomerServiceWindow(new Date(1_000_000).toISOString(), 1_000_000 + 23 * 60 * 60 * 1000), "recent inbound should be accepted");
});
Deno.test("24-hour window accepts the exact 24-hour boundary", () => {
  assert(isWithinCustomerServiceWindow(new Date(1_000_000).toISOString(), 1_000_000 + 24 * 60 * 60 * 1000), "exact 24-hour boundary should be accepted");
});
Deno.test("24-hour window rejects expired, future, and missing timestamps", () => {
  assert(!isWithinCustomerServiceWindow(new Date(1_000_000).toISOString(), 1_000_000 + 24 * 60 * 60 * 1000 + 1), "expired window should fail");
  assert(!isWithinCustomerServiceWindow(new Date(2_000_000).toISOString(), 1_000_000), "future timestamp should fail");
  assert(!isWithinCustomerServiceWindow(null, 1_000_000), "missing timestamp should fail");
});
