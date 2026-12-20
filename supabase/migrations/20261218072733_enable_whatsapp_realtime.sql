do $$ begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
end $$;

do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trx_whatsapp_contacts') then
    alter publication supabase_realtime add table public.trx_whatsapp_contacts;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'trx_whatsapp_messages') then
    alter publication supabase_realtime add table public.trx_whatsapp_messages;
  end if;
end $$;