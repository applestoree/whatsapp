import { assert, assertEquals, assertThrows } from "jsr:@std/assert@1.0.14";
import { constantTimeEqual, readOnlySql } from "./security.ts";

Deno.test("constantTimeEqual accepts identical values", () => {
  assert(constantTimeEqual("token-value", "token-value"));
});
Deno.test("constantTimeEqual rejects different values and lengths", () => {
  assert(!constantTimeEqual("token-value", "other-value"));
  assert(!constantTimeEqual("a", "aa"));
});
Deno.test("constantTimeEqual handles empty strings", () => {
  assertEquals(constantTimeEqual("", ""), true);
  assertEquals(constantTimeEqual("", "x"), false);
});
Deno.test("readOnlySql wraps SELECT with a hard row limit", () => {
  assertEquals(readOnlySql("select id from public.whatsapp_messages"), "select * from (select id from public.whatsapp_messages) as mcp_read_only_result limit 500");
});
Deno.test("readOnlySql allows read-only CTEs", () => {
  assert(readOnlySql("with recent as (select id from public.whatsapp_messages) select * from recent").endsWith("limit 500"));
});
Deno.test("readOnlySql blocks data mutation", () => {
  assertThrows(() => readOnlySql("delete from public.whatsapp_messages"));
  assertThrows(() => readOnlySql("with changed as (delete from public.whatsapp_messages returning *) select * from changed"));
});
Deno.test("readOnlySql blocks multi-statement input and unsafe functions", () => {
  assertThrows(() => readOnlySql("select 1; select 2"));
  assertThrows(() => readOnlySql("select pg_sleep(10)"));
  assertThrows(() => readOnlySql("select public.delete_everything()"));
});
