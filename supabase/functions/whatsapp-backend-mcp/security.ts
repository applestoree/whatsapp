const enc = new TextEncoder();
export function constantTimeEqual(a: string, b: string): boolean {
  const x=enc.encode(a), y=enc.encode(b); let d=x.length^y.length;
  for(let i=0;i<Math.max(x.length,y.length);i++) d|=(x[i]??0)^(y[i]??0);
  return d===0;
}
const stripStrings=(s:string)=>s.replace(/'(?:''|[^'])*'/g,"''");
export function validateReadOnlySql(input:string, allowlist:string[]):string {
  const s=input.trim(), q=stripStrings(s);
  if(!s||s.length>20000||s.includes(";")||/--|\/\*/.test(s)||s.includes('"')||s.includes(String.fromCharCode(96))) throw new Error("One SQL statement only; comments, quoted identifiers and semicolons are denied.");
  if(!/^select\b/i.test(q)||/\b(insert|update|delete|merge|create|alter|drop|truncate|grant|revoke|copy|call|do|execute|set|reset|vacuum|analyze|refresh|lock|into|only|tablesample|nextval|setval|pg_sleep|pg_read_file|pg_read_binary_file|pg_ls_dir|pg_stat_file|dblink|lo_import|lo_export|current_setting|set_config|regclass|regproc|regprocedure|with|recursive|information_schema|pg_catalog|pg_temp|pg_toast)\b/i.test(q)) throw new Error("SQL contains a prohibited operation or system reference.");
  if(/\bfor\s+(update|share|no\s+key\s+update|key\s+share)\b/i.test(q)) throw new Error("Locking SELECT is denied.");
  const safe=new Set(["count","sum","avg","min","max","coalesce","nullif","lower","upper","length","char_length","date_trunc","to_char","jsonb_typeof","jsonb_array_length","array_length","cardinality","round","abs","greatest","least"]);
  for(const m of q.matchAll(/\b([a-z_][a-z0-9_$]*)\s*\(/gi)) if(!safe.has(m[1].toLowerCase())) throw new Error("SQL function is not allowlisted.");
  if(/\b[a-z_][a-z0-9_$]*\s*\.\s*[a-z_][a-z0-9_$]*\s*\(/i.test(q)) throw new Error("Schema-qualified functions are denied.");
  const refs=[...q.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_$]*(?:\.[a-z_][a-z0-9_$]*)?)/gi)].map(m=>m[1]);
  if(!refs.length) throw new Error("SELECT must read an allowlisted public table.");
  for(const r of refs){const p=r.split(".");if((p.length===2&&p[0]!=="public")||!allowlist.includes(p.at(-1)!))throw new Error("Relation is not allowlisted: "+r);}
  return s;
}
export function validateMigrationSql(input:string):string {
  const s=input.trim(), q=stripStrings(s);
  if(!s||s.length>20000||s.includes(";")||/--|\/\*/.test(s))throw new Error("Migration must be one statement without comments or semicolons.");
  if(/\b(drop|truncate|delete|update|insert|merge|grant|revoke|copy|call|do|execute|security\s+definer|create\s+(role|user|extension|database|function|trigger)|alter\s+(role|user|database|system))\b/i.test(q))throw new Error("Destructive or out-of-scope migration.");
  if(!/^(create\s+table|create\s+(unique\s+)?index|create\s+policy|comment\s+on|alter\s+table)\b/i.test(q))throw new Error("Unsupported migration statement.");
  if(/^alter\s+table\b/i.test(q)&&!/^alter\s+table\s+(if\s+exists\s+)?[a-z_][a-z0-9_$]*(\.[a-z_][a-z0-9_$]*)?\s+add\s+(column|constraint)\b/i.test(q))throw new Error("ALTER TABLE is limited to ADD COLUMN or ADD CONSTRAINT.");
  return s;
}
export function validatePhoneNumber(v:string):string {if(!/^\+?[1-9]\d{7,14}$/.test(v))throw new Error("Recipient must be E.164.");return v.replace(/^\+/,"");}
export function redactValue(v:unknown,secret:string):unknown {
  if(typeof v==="string")return secret?v.split(secret).join("[REDACTED]"):v;
  if(Array.isArray(v))return v.map(x=>redactValue(x,secret));
  if(v&&typeof v==="object")return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,/token|secret|authorization|password|credential/i.test(k)?"[REDACTED]":redactValue(x,secret)]));
  return v;
}