import { AiError } from './types'

const messages: Record<string, string> = {
  invalid_key: 'The provider rejected the API key. Check or replace the key.',
  permission_denied: 'This key or project does not have permission to generate with the selected model.',
  unsupported_model: 'The selected model is unavailable for this project or does not support text generation.',
  rate_limited: 'The provider quota or rate limit was reached. Check quota and retry later.',
  timeout: 'The provider request timed out. Try again.',
  network_error: 'The CRM could not reach the provider. Try again.',
  empty_response: 'The provider returned no usable text. Check the model and try again.',
  provider_unavailable: 'The provider is temporarily unavailable. Try again later.',
  provider_error: 'The provider rejected the request. Check the API key, project and selected model.',
}

export function safeConnectionError(error: unknown): { code: string; error: string } {
  const code = error instanceof AiError && Object.hasOwn(messages, error.code) ? error.code : 'provider_error'
  return { code, error: messages[code] }
}
