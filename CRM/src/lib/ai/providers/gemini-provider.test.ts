import { afterEach, describe, expect, it, vi } from 'vitest'
import { validateAiCredentials } from '../validate'
import { formatGeminiContents, stepGeminiWithTools } from './gemini-provider'
import type { AiConfig } from '../types'

const config: AiConfig = {
  provider: 'gemini', model: 'models/gemini-test', apiKey: 'private-key', baseUrl: null,
  systemPrompt: null, isActive: true, autoReplyEnabled: false, autoReplyMaxPerConversation: 3,
  handoffAgentId: null, embeddingsApiKey: null, targetMarginPct: 0.25, minMarginPct: 0.20, maxMarkupPct: 0.50,
}

afterEach(() => vi.unstubAllGlobals())

describe('Gemini generation', () => {
  it('tests actual generation on the specified model and sends the key only in the header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(validateAiCredentials(config)).resolves.toBeUndefined()
    const [[url, request]] = fetchMock.mock.calls
    expect(url).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent')
    expect(request).toMatchObject({ method: 'POST', redirect: 'error', headers: { 'x-goog-api-key': 'private-key' } })
    expect(JSON.parse(request.body).contents).toEqual([{ role: 'user', parts: [{ text: 'ping' }] }])
  })

  it.each([
    [400, 'API_KEY_INVALID', 'invalid_key'], [403, 'SERVICE_DISABLED', 'permission_denied'],
    [404, '', 'unsupported_model'], [429, '', 'rate_limited'], [503, '', 'provider_unavailable'],
  ])('classifies HTTP %i without revealing the upstream body', async (status, reason, code) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(
      { error: { message: 'private-key', details: [{ reason }] } }, { status },
    )))
    await expect(validateAiCredentials(config)).rejects.toMatchObject({ code, message: 'Gemini generation failed.' })
  })

  it('replays the original tool parts, omits thought text from replies and matches response IDs', async () => {
    const parts = [
      { text: 'reasoning', thought: true },
      { functionCall: { id: 'provider-id', name: 'lookup_order', args: {} }, thoughtSignature: 'opaque' },
    ]
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ candidates: [{ content: { parts } }] })))
    const step = await stepGeminiWithTools({ ...config, systemPrompt: 'Check', messages: [], tools: [], timeoutMs: 1000 })
    expect(step.text).toBeNull()
    expect(formatGeminiContents([
      { role: 'assistant_tool_calls', content: step.text, toolCalls: step.toolCalls, geminiParts: step.geminiParts },
      { role: 'tool', toolCallId: step.toolCalls[0].id, name: 'lookup_order', content: '{"ok":true}' },
    ])).toEqual([
      { role: 'model', parts },
      { role: 'user', parts: [{ functionResponse: { id: 'provider-id', name: 'lookup_order', response: { ok: true } } }] },
    ])
  })
})
