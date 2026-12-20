grant select on public.trx_whatsapp_contacts to anon;
grant select on public.trx_whatsapp_messages to anon;

drop policy if exists "public read contacts for local app" on public.trx_whatsapp_contacts;
create policy "public read contacts for local app" on public.trx_whatsapp_contacts for select to anon using (true);

drop policy if exists "public read messages for local app" on public.trx_whatsapp_messages;
create policy "public read messages for local app" on public.trx_whatsapp_messages for select to anon using (true);