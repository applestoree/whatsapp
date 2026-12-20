
-- Enable RLS on the existing WhatsApp tables.
ALTER TABLE public.whatsapp_contact ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_message_status_events ENABLE ROW LEVEL SECURITY;

-- Grant public API roles CRUD access (not TRUNCATE/REFERENCES/TRIGGER).
GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLE
  public.whatsapp_contact,
  public.whatsapp_messages,
  public.whatsapp_message_status_events
TO anon, authenticated;

-- Allow all CRUD operations through RLS for both public API roles.
CREATE POLICY "public_all_access_whatsapp_contact"
ON public.whatsapp_contact
FOR ALL
TO anon, authenticated
USING (true)
WITH CHECK (true);

CREATE POLICY "public_all_access_whatsapp_messages"
ON public.whatsapp_messages
FOR ALL
TO anon, authenticated
USING (true)
WITH CHECK (true);

CREATE POLICY "public_all_access_whatsapp_message_status_events"
ON public.whatsapp_message_status_events
FOR ALL
TO anon, authenticated
USING (true)
WITH CHECK (true);
