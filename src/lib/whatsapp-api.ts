import { getSupabaseClient } from './supabase'

export type SendMessageRequest =
  | { action: 'send_text'; to: string; text: string; idempotency_key: string }
  | { action: 'send_message'; to: string; type: string; payload: Record<string, unknown>; idempotency_key: string }

export type SendMessageData = {
  message_id: string
  meta_message_id: string | null
  status: 'pending' | 'accepted' | 'sent' | 'delivered' | 'read' | 'failed' | 'unknown'
  created_at?: string
  replayed: boolean
}

export type ApiResponse<T> = {
  success: boolean
  data: T | null
  error: { code: string; message: string } | null
}

export async function sendWhatsAppMessage(request: SendMessageRequest): Promise<ApiResponse<SendMessageData>> {
  const { data, error } = await getSupabaseClient().functions.invoke('whatsapp-messages', { body: request })

  if (data && typeof data === 'object' && 'success' in data) {
    return data as ApiResponse<SendMessageData>
  }

  if (error) {
    const context = (error as { context?: { json?: () => Promise<unknown> } }).context
    if (context?.json) {
      try {
        const body = await context.json()
        if (body && typeof body === 'object' && 'success' in body) return body as ApiResponse<SendMessageData>
      } catch {
        // Keep the normalized fallback below.
      }
    }
    return {
      success: false,
      data: null,
      error: { code: 'FUNCTION_INVOCATION_FAILED', message: error.message },
    }
  }

  return {
    success: false,
    data: null,
    error: { code: 'INVALID_FUNCTION_RESPONSE', message: 'The message function returned an unexpected response.' },
  }
}
