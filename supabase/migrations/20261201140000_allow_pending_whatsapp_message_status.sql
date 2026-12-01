-- GAP-02: allow the pending state used while an outbound request is in flight.
-- Preserve all existing Public Full Access table and column privileges.
ALTER TABLE public.whatsapp_messages
  DROP CONSTRAINT IF EXISTS whatsapp_messages_status_check;

ALTER TABLE public.whatsapp_messages
  ADD CONSTRAINT whatsapp_messages_status_check
  CHECK (status = ANY (ARRAY[
    'received'::text,
    'pending'::text,
    'accepted'::text,
    'sent'::text,
    'delivered'::text,
    'read'::text,
    'failed'::text,
    'deleted'::text,
    'unknown'::text
  ]));
