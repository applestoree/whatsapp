
revoke all privileges on table
  public.whatsapp_interactive_presets,
  public.whatsapp_message_interactions
from anon, authenticated;

grant select, insert, update, delete
  on table public.whatsapp_interactive_presets,
  public.whatsapp_message_interactions
to anon, authenticated;
