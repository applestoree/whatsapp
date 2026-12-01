import { getSupabaseClient } from './supabase'

export type WhatsAppContact = {
  id: string
  wa_id: string
  profile_name: string | null
  phone_number: string | null
  last_seen_at: string | null
  created_at: string
  updated_at: string
}

export type WhatsAppMessage = {
  id: string
  contact_id: string | null
  meta_message_id: string | null
  from_number: string | null
  to_number: string | null
  direction: 'inbound' | 'outbound'
  message_type: string | null
  text_body: string | null
  status: string
  message_timestamp: string | null
  status_timestamp: string | null
  media_id: string | null
  meta_payload: Record<string, unknown>
  created_at: string
  updated_at: string
}

export async function listContacts(): Promise<WhatsAppContact[]> {
  const { data, error } = await getSupabaseClient()
    .from('whatsapp_contact')
    .select('*')
    .order('updated_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as WhatsAppContact[]
}

export async function createContact(input: Pick<WhatsAppContact, 'wa_id'> & Partial<Pick<WhatsAppContact, 'profile_name' | 'phone_number'>>): Promise<WhatsAppContact> {
  const { data, error } = await getSupabaseClient()
    .from('whatsapp_contact')
    .insert({ wa_id: input.wa_id, profile_name: input.profile_name ?? null, phone_number: input.phone_number ?? input.wa_id })
    .select('*')
    .single()
  if (error) throw error
  return data as WhatsAppContact
}

export async function updateContact(id: string, patch: Partial<Pick<WhatsAppContact, 'wa_id' | 'profile_name' | 'phone_number'>>): Promise<WhatsAppContact> {
  const { data, error } = await getSupabaseClient()
    .from('whatsapp_contact')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single()
  if (error) throw error
  return data as WhatsAppContact
}

export async function deleteContact(id: string): Promise<void> {
  const { error } = await getSupabaseClient().from('whatsapp_contact').delete().eq('id', id)
  if (error) throw error
}

export async function listMessages(contactId?: string): Promise<WhatsAppMessage[]> {
  let query = getSupabaseClient()
    .from('whatsapp_messages')
    .select('*')
    .order('message_timestamp', { ascending: false, nullsFirst: false })
  if (contactId) query = query.eq('contact_id', contactId)
  const { data, error } = await query
  if (error) throw error
  return (data ?? []) as WhatsAppMessage[]
}

export async function createLocalMessage(input: Pick<WhatsAppMessage, 'direction' | 'message_type'> & Partial<Pick<WhatsAppMessage, 'contact_id' | 'from_number' | 'to_number' | 'text_body' | 'message_timestamp' | 'media_id'>>): Promise<WhatsAppMessage> {
  const { data, error } = await getSupabaseClient()
    .from('whatsapp_messages')
    .insert({
      contact_id: input.contact_id ?? null,
      from_number: input.from_number ?? null,
      to_number: input.to_number ?? null,
      direction: input.direction,
      message_type: input.message_type,
      text_body: input.text_body ?? null,
      message_timestamp: input.message_timestamp ?? new Date().toISOString(),
      media_id: input.media_id ?? null,
    })
    .select('*')
    .single()
  if (error) throw error
  return data as WhatsAppMessage
}

export async function updateLocalMessage(id: string, patch: Partial<Pick<WhatsAppMessage, 'contact_id' | 'from_number' | 'to_number' | 'message_type' | 'text_body' | 'message_timestamp' | 'media_id'>>): Promise<WhatsAppMessage> {
  const { data, error } = await getSupabaseClient()
    .from('whatsapp_messages')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id)
    .select('*')
    .single()
  if (error) throw error
  return data as WhatsAppMessage
}

export async function deleteLocalMessage(id: string): Promise<void> {
  const { error } = await getSupabaseClient().from('whatsapp_messages').delete().eq('id', id)
  if (error) throw error
}
