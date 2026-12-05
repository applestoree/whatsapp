import { assert, assertEquals } from "jsr:@std/assert@1.0.14";
import { constantTimeEqual } from "./index.ts";

Deno.test("constantTimeEqual accepts identical values", () => {
  assert(constantTimeEqual("token-value", "token-value"));
});
Deno.test("constantTimeEqual rejects different values", () => {
  assert(!constantTimeEqual("token-value", "other-value"));
});
Deno.test("constantTimeEqual rejects different lengths", () => {
  assert(!constantTimeEqual("a", "aa"));
});
Deno.test("constantTimeEqual handles empty strings", () => {
  assertEquals(constantTimeEqual("", ""), true);
  assertEquals(constantTimeEqual("", "x"), false);
});
