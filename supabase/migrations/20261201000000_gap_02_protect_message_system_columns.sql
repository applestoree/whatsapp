-- GAP-02: keep public CRUD for local message content while protecting system-managed delivery fields.
-- RLS policies remain unchanged. service_role retains its existing privileges.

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
