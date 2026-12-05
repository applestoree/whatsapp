const encoder = new TextEncoder();

export function constantTimeEqual(a: string, b: string): boolean {
  const left = encoder.encode(a);
  const right = encoder.encode(b);
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

export function readOnlySql(input: string): string {
  const sql = input.trim();
  if (!sql || sql.length > 20_000 || sql.includes(";")) {
    throw new Error("Provide one SQL statement up to 20,000 characters, without a semicolon.");
  }
  const clean = sql
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/^\s*(--[^\n]*\n\s*)+/g, "")
    .trim();
  if (!/^(SELECT|WITH|EXPLAIN)\b/i.test(clean)) {
    throw new Error("execute_sql accepts read-only SELECT, WITH, or EXPLAIN statements only.");
  }
  if (/\b(INSERT|UPDATE|DELETE|MERGE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE|COPY|CALL|DO|SET|RESET|VACUUM|ANALYZE|REFRESH|LOCK|INTO|PG_SLEEP|PG_ADVISORY|NEXTVAL|SETVAL|DBLINK|LO_IMPORT|LO_EXPORT|PG_READ_FILE|PG_LS_DIR|PG_STAT_FILE|PG_TERMINATE_BACKEND|PG_CANCEL_BACKEND)\b/i.test(clean)) {
    throw new Error("SQL contains a disallowed operation or function.");
  }
  if (/\bFOR\s+(UPDATE|SHARE)\b/i.test(clean)) {
    throw new Error("Locking SELECT statements are not allowed.");
  }
  if (/^EXPLAIN\b/i.test(clean)) return sql;
  return "select * from (" + sql + ") as mcp_read_only_result limit 500";
}
