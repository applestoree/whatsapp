alter table public.whatsapp_interactive_presets
  drop constraint if exists whatsapp_interactive_presets_interactive_type_check;

alter table public.whatsapp_interactive_presets
  add constraint whatsapp_interactive_presets_interactive_type_check
  check (
    interactive_type = any (
      array['button'::text, 'list'::text, 'product'::text, 'product_list'::text, 'flow'::text, 'cta_url'::text]
    )
  );
