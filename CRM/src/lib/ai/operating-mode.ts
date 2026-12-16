export type OperatingMode = 'templates_only' | 'gemini_ai' | 'hybrid'

export function isOperatingMode(value: unknown): value is OperatingMode {
  return value === 'templates_only' || value === 'gemini_ai' || value === 'hybrid'
}

const routineIntents = new Set(['order_status', 'delivery_track', 'payment_enquiry', 'vendor_enquiry'])
const sensitiveRequest = /\b(?:cancel(?:lation)?|refund|paid|payment|dispatch(?:ed)?|track(?:ing)?)\b/i

/** Hybrid routes routine requests to template/human handling, without generation. */
export function shouldUseConversationModel(mode: OperatingMode, intent: string, message: string): boolean {
  return mode !== 'templates_only' && (mode !== 'hybrid' ||
    (!routineIntents.has(intent) && !sensitiveRequest.test(message)))
}
