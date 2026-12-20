
-- DB-02: strengthen non-empty and media metadata constraints without changing existing identifiers.
ALTER TABLE public.whatsapp_messages
  ADD COLUMN IF NOT EXISTS media_mime_type text,
  ADD COLUMN IF NOT EXISTS media_sha256 text,
  ADD COLUMN IF NOT EXISTS media_filename text,
  ADD COLUMN IF NOT EXISTS media_caption text,
  ADD COLUMN IF NOT EXISTS media_size_bytes bigint,
  ADD COLUMN IF NOT EXISTS media_storage_path text,
  ADD COLUMN IF NOT EXISTS media_download_status text NOT NULL DEFAULT 'not_applicable';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_messages_meta_message_id_nonempty') THEN
    ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_meta_message_id_nonempty
      CHECK (meta_message_id IS NULL OR length(btrim(meta_message_id)) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_messages_from_number_nonempty') THEN
    ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_from_number_nonempty
      CHECK (from_number IS NULL OR length(btrim(from_number)) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_messages_to_number_nonempty') THEN
    ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_to_number_nonempty
      CHECK (to_number IS NULL OR length(btrim(to_number)) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_messages_message_type_nonempty') THEN
    ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_message_type_nonempty
      CHECK (message_type IS NULL OR length(btrim(message_type)) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_messages_idempotency_key_nonempty') THEN
    ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_idempotency_key_nonempty
      CHECK (idempotency_key IS NULL OR length(btrim(idempotency_key)) > 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_messages_media_size_nonnegative') THEN
    ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_media_size_nonnegative
      CHECK (media_size_bytes IS NULL OR media_size_bytes >= 0) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_messages_media_sha256_format') THEN
    ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_media_sha256_format
      CHECK (media_sha256 IS NULL OR media_sha256 ~ '^[0-9A-Fa-f]{64}$') NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_messages_media_download_status_check') THEN
    ALTER TABLE public.whatsapp_messages ADD CONSTRAINT whatsapp_messages_media_download_status_check
      CHECK (media_download_status = ANY (ARRAY['not_applicable','pending','downloaded','failed','expired'])) NOT VALID;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'whatsapp_message_status_events_meta_message_id_nonempty') THEN
    ALTER TABLE public.whatsapp_message_status_events ADD CONSTRAINT whatsapp_message_status_events_meta_message_id_nonempty
      CHECK (length(btrim(meta_message_id)) > 0) NOT VALID;
  END IF;
END $$;

ALTER TABLE public.whatsapp_messages
  VALIDATE CONSTRAINT whatsapp_messages_meta_message_id_nonempty,
  VALIDATE CONSTRAINT whatsapp_messages_from_number_nonempty,
  VALIDATE CONSTRAINT whatsapp_messages_to_number_nonempty,
  VALIDATE CONSTRAINT whatsapp_messages_message_type_nonempty,
  VALIDATE CONSTRAINT whatsapp_messages_idempotency_key_nonempty,
  VALIDATE CONSTRAINT whatsapp_messages_media_size_nonnegative,
  VALIDATE CONSTRAINT whatsapp_messages_media_sha256_format,
  VALIDATE CONSTRAINT whatsapp_messages_media_download_status_check;

ALTER TABLE public.whatsapp_message_status_events
  VALIDATE CONSTRAINT whatsapp_message_status_events_meta_message_id_nonempty;

-- DB-03: atomically apply all pending status events for one Meta message ID.
CREATE OR REPLACE FUNCTION public.whatsapp_apply_pending_statuses(p_meta_message_id text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_message record;
  v_event record;
  v_current_status text;
  v_current_ts timestamptz;
  v_event_ts timestamptz;
  v_current_rank integer;
  v_event_rank integer;
  v_payload jsonb;
  v_processed integer := 0;
BEGIN
  IF p_meta_message_id IS NULL OR length(btrim(p_meta_message_id)) = 0 THEN
    RAISE EXCEPTION 'p_meta_message_id is required';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended(p_meta_message_id, 0));

  SELECT id, status, status_timestamp, meta_payload
    INTO v_message
    FROM public.whatsapp_messages
    WHERE meta_message_id = p_meta_message_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RETURN 0;
  END IF;

  v_current_status := COALESCE(v_message.status, 'received');
  v_current_ts := COALESCE(v_message.status_timestamp, '-infinity'::timestamptz);
  v_payload := COALESCE(v_message.meta_payload, '{}'::jsonb);

  FOR v_event IN
    SELECT id, status, status_timestamp, payload, errors
    FROM public.whatsapp_message_status_events
    WHERE meta_message_id = p_meta_message_id
      AND processed_at IS NULL
    ORDER BY status_timestamp ASC NULLS FIRST, created_at ASC, id ASC
    FOR UPDATE
  LOOP
    v_event_ts := COALESCE(v_event.status_timestamp, '-infinity'::timestamptz);

    v_current_rank := CASE v_current_status
      WHEN 'received' THEN 0 WHEN 'accepted' THEN 1 WHEN 'sent' THEN 2
      WHEN 'failed' THEN 3 WHEN 'delivered' THEN 4 WHEN 'read' THEN 5
      ELSE -1 END;
    v_event_rank := CASE v_event.status
      WHEN 'sent' THEN 2 WHEN 'failed' THEN 3
      WHEN 'delivered' THEN 4 WHEN 'read' THEN 5
      ELSE -1 END;

    IF v_event_rank >= v_current_rank
       AND (v_event_ts > v_current_ts OR (v_event_ts = v_current_ts AND v_event_rank > v_current_rank)) THEN
      v_current_status := v_event.status;
      v_current_ts := v_event_ts;
      v_payload := v_payload || pg_catalog.jsonb_build_object(
        'latest_status_event', v_event.payload,
        'status_errors', COALESCE(v_event.errors, '[]'::jsonb)
      );

      UPDATE public.whatsapp_messages
      SET status = v_current_status,
          status_timestamp = CASE WHEN v_event.status_timestamp IS NOT NULL THEN v_event.status_timestamp ELSE status_timestamp END,
          meta_payload = v_payload,
          updated_at = pg_catalog.now()
      WHERE id = v_message.id;
    END IF;

    UPDATE public.whatsapp_message_status_events
    SET processed_at = pg_catalog.now()
    WHERE id = v_event.id AND processed_at IS NULL;

    v_processed := v_processed + 1;
  END LOOP;

  RETURN v_processed;
END;
$function$;

REVOKE ALL ON FUNCTION public.whatsapp_apply_pending_statuses(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.whatsapp_apply_pending_statuses(text) TO service_role;
COMMENT ON FUNCTION public.whatsapp_apply_pending_statuses(text)
  IS 'Atomically applies pending Meta WhatsApp status events for one message; executable only by service_role.';

-- DB-04: private media bucket; server-side service role performs media operations.
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('whatsapp-media', 'whatsapp-media', false, 104857600, NULL)
ON CONFLICT (id) DO NOTHING;

-- DB-05: index media lookups without removing indexes that are currently useful or have low sample counts.
CREATE INDEX IF NOT EXISTS whatsapp_messages_media_id_idx
  ON public.whatsapp_messages (media_id)
  WHERE media_id IS NOT NULL;
