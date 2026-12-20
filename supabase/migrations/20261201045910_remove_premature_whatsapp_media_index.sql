-- No media rows or media lookup path exist yet; avoid maintaining a speculative index.
DROP INDEX IF EXISTS public.whatsapp_messages_media_id_idx;