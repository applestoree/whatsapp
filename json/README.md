# WhatsApp Cloud API — Complete Data Contract v1.0

Status: Approved requirement; generated contract package  
Repository: `applestoree/whatsapp`  
Location: `/json`  
Scope: Single WhatsApp account, MVP Text Only  
Schema dialect: JSON Schema Draft 2020-12

## Files

- `index.schema.json` — self-contained modular schema bundle. Reusable modules are organized in `$defs` and selected by the root `oneOf`.
- This package covers common types, normalized entities, Meta webhook contracts, Meta send-text API contracts, errors, and Supabase Postgres Changes event shapes.

## Contract decisions

- Contact, conversation, message, and message status are normalized application entities.
- Meta webhook payloads retain the native `object / entry / changes / value` envelope. The generic envelope allows unknown upstream properties for forward compatibility.
- The normalized inbound webhook schema is limited to text messages for MVP. Preserve raw payloads even when an event is outside the normalized MVP scope.
- `processing_status` and `delivery_status` are separate state fields. Do not conflate internal processing with Meta delivery lifecycle.
- Meta webhook timestamps are Unix seconds represented as strings. Application timestamps use ISO 8601 UTC strings ending in `Z`.
- Idempotency is required. The webhook processor must derive and persist a stable deduplication key.
- Realtime uses Supabase Postgres Changes. The schema describes an application-facing row-change envelope; verify exact SDK transport details against the installed Supabase client version.

## Validation

Use a JSON Schema Draft 2020-12 validator. Validate representative inbound webhook, status webhook, send request, and send response examples. Syntax validation does not establish Meta business-rule compatibility or deployed Supabase Realtime compatibility; those require integration tests.

## Boundaries

This folder contains data contracts only. It does not create or modify Supabase tables, migrations, Edge Functions, policies, Realtime publication settings, or frontend code.

Schema contract version: 1.0. Structural changes require a new approved requirement version.
