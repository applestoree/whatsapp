-- GAP-02: allow pending and protect system-managed delivery fields from public CRUD.
-- Public SELECT/DELETE remain available. Local content INSERT/UPDATE remain available.
-- service_role keeps its existing table-level privileges.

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

CREATE OR REPLACE FUNCTION public.whatsapp_guard_public_message_system_fields()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.status := CASE WHEN NEW.direction = 'inbound' THEN 'received' ELSE 'unknown' END;
      NEW.meta_message_id := NULL;
      NEW.status_timestamp := NULL;
      NEW.meta_payload := '{}'::jsonb;
      NEW.idempotency_key := NULL;
    ELSIF TG_OP = 'UPDATE' THEN
      NEW.status := OLD.status;
      NEW.meta_message_id := OLD.meta_message_id;
      NEW.status_timestamp := OLD.status_timestamp;
      NEW.meta_payload := OLD.meta_payload;
      NEW.idempotency_key := OLD.idempotency_key;
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS whatsapp_guard_public_message_system_fields
  ON public.whatsapp_messages;

CREATE TRIGGER whatsapp_guard_public_message_system_fields
BEFORE INSERT OR UPDATE ON public.whatsapp_messages
FOR EACH ROW
EXECUTE FUNCTION public.whatsapp_guard_public_message_system_fields();

REVOKE INSERT, UPDATE ON TABLE public.whatsapp_messages FROM anon, authenticated;

GRANT INSERT (
  contact_id,
  from_number,
  to_number,
  direction,
  message_type,
  text_body,
  message_timestamp,
  media_id
) ON TABLE public.whatsapp_messages TO anon, authenticated;

GRANT UPDATE (
  contact_id,
  from_number,
  to_number,
  message_type,
  text_body,
  message_timestamp,
  media_id,
  updated_at
) ON TABLE public.whatsapp_messages TO anon, authenticated;
