import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiConfig } from './types'

// Shared, hoisted mock state so the module mocks can close over it.
const h = vi.hoisted(() => ({
  loadAiConfig: vi.fn(),
  buildConversationContext: vi.fn(),
  retrieveKnowledge: vi.fn(),
  generateReply: vi.fn(),
  engineSendText: vi.fn(),
  loadAccountMetaCredentials: vi.fn(),
  sendTypingIndicator: vi.fn(),
  searchCatalogMatches: vi.fn(),
  lookupOrderInElectrody: vi.fn(),
  state: {
    conv: null as Record<string, unknown> | null,
    convSelectError: null as unknown,
    convUpdateError: null as unknown,
    convUpdateRows: [{ id: 'conv-1' }] as { id: string }[],
    autoResponders: [] as { id: string }[],
    claim: true as boolean,
    updatePayload: null as Record<string, unknown> | null,
    updates: [] as { payload: Record<string, unknown>; eqs: [string, unknown][]; isNull: string[] }[],
    rpcCalls: [] as { name: string; args: unknown }[],
    latestInbound: [] as { message_id: string }[],
    contactPhone: '15551234567',
  },
}))

vi.mock('./config', () => ({ loadAiConfig: h.loadAiConfig }))
vi.mock('./context', () => ({ buildConversationContext: h.buildConversationContext }))
vi.mock('./knowledge', () => ({ retrieveKnowledge: h.retrieveKnowledge }))
vi.mock('./generate', () => ({
  generateReply: h.generateReply,
  generateReplyWithTools: async (args: unknown) => {
    const res = await h.generateReply(args)
    return { ...res, toolTraces: [], rounds: 1 }
  },
}))
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: h.engineSendText,
  loadAccountMetaCredentials: h.loadAccountMetaCredentials,
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTypingIndicator: h.sendTypingIndicator,
}))
vi.mock('./electrody-bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./electrody-bridge')>()
  return {
    ...actual,
    getVendorPhones: () => [],
    getOwnerPhone: () => '',
    phonesMatch: () => false,
    parseVendorQuoteLines: () => [],
    searchCatalogMatches: h.searchCatalogMatches,
    lookupOrderInElectrody: h.lookupOrderInElectrody,
    updateOrderInElectrody: vi.fn(),
    makeBillInElectrody: vi.fn(),
  }
})
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'automations') {
        // .select().eq().eq().in().limit() → active auto-responders
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          limit: () =>
            Promise.resolve({ data: h.state.autoResponders, error: null }),
        }
        return chain
      }
      if (table === 'contacts') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          maybeSingle: () => Promise.resolve({ data: { phone: h.state.contactPhone }, error: null }),
        }
        return chain
      }
      if (table === 'messages') {
        const chain = {
          select: () => chain,
          eq: () => chain,
          order: () => chain,
          limit: () =>
            Promise.resolve({ data: h.state.latestInbound, error: null }),
        }
        return chain
      }
      // conversations
      return {
        select: () => {
          const selChain = {
            eq: () => selChain,
            maybeSingle: () =>
              Promise.resolve({ data: h.state.conv, error: h.state.convSelectError }),
          }
          return selChain
        },
        update: (payload: Record<string, unknown>) => {
          h.state.updatePayload = { ...h.state.updatePayload, ...payload }
          const record = {
            payload,
            eqs: [] as [string, unknown][],
            isNull: [] as string[],
          }
          h.state.updates.push(record)
          const resolved = () =>
            Promise.resolve({
              data: h.state.convUpdateError ? null : h.state.convUpdateRows,
              error: h.state.convUpdateError,
            })
          const chain: Record<string, unknown> = {
            eq: (col: string, val: unknown) => {
              record.eqs.push([col, val])
              return chain
            },
            is: (column: string) => {
              record.isNull.push(column)
              return chain
            },
            select: () => resolved(),
            then: (
              onFulfilled?: (v: unknown) => unknown,
              onRejected?: (e: unknown) => unknown,
            ) => resolved().then(onFulfilled, onRejected),
          }
          return chain
        },
      }
    },
    rpc: (name: string, args: unknown) => {
      h.state.rpcCalls.push({ name, args })
      return Promise.resolve({ data: h.state.claim, error: null })
    },
  }),
}))

import { dispatchInboundToAiReply } from './auto-reply'

const ARGS = {
  accountId: 'acct-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
  configOwnerUserId: 'user-1',
  inboundMessageId: 'wamid.inbound-1',
}

function aiConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai',
    model: 'gpt-test',
    baseUrl: null,
    apiKey: 'sk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
    targetMarginPct: 0.25,
    minMarginPct: 0.20,
    maxMarkupPct: 0.50,
    ...overrides,
  }
}

beforeEach(() => {
  h.state.conv = {
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_reply_count: 0,
  }
  h.state.convSelectError = null
  h.state.convUpdateError = null
  h.state.convUpdateRows = [{ id: 'conv-1' }]
  h.state.autoResponders = []
  h.state.claim = true
  h.state.updatePayload = null
  h.state.updates = []
  h.state.rpcCalls = []
  h.state.latestInbound = [{ message_id: 'wamid.inbound-1' }]
  h.state.contactPhone = '15551234567'
  h.loadAiConfig.mockResolvedValue(aiConfig())
  h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'hi' }])
  h.retrieveKnowledge.mockResolvedValue([])
  h.generateReply.mockResolvedValue({ text: 'Hello!', handoff: false })
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'm1' })
  h.loadAccountMetaCredentials.mockResolvedValue({
    phoneNumberId: 'pn-1',
    accessToken: 'tok',
  })
  h.sendTypingIndicator.mockResolvedValue(undefined)
})

describe('dispatchInboundToAiReply — eligibility gates', () => {
  it('claims a slot and sends on the happy path', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toEqual([
      {
        name: 'claim_ai_reply_slot',
        args: { conversation_id: 'conv-1', max_replies: 3 },
      },
    ])
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
  })

  it('grounds the reply in retrieved knowledge', async () => {
    h.retrieveKnowledge.mockResolvedValue(['Returns accepted within 30 days.'])
    await dispatchInboundToAiReply(ARGS)
    expect(h.retrieveKnowledge).toHaveBeenCalled()
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(systemPrompt).toContain('Returns accepted within 30 days.')
  })

  it('stands down when an active message-level automation exists', async () => {
    h.state.autoResponders = [{ id: 'auto-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })

  it('does not send when the atomic slot claim loses the race', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    // It still attempts the claim, but the send is skipped.
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when the slot claim is refused after a human takeover', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('leaves the reply to the newer run when another inbound arrived', async () => {
    h.state.latestInbound = [{ message_id: 'wamid.inbound-2' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toHaveLength(0)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('replies when the triggering inbound is still the latest', async () => {
    h.state.latestInbound = [{ message_id: 'wamid.inbound-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('skips when AI is off / not configured', async () => {
    h.loadAiConfig.mockResolvedValue(null)
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when auto-reply is disabled for the account', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when a human agent is assigned', async () => {
    h.state.conv = {
      assigned_agent_id: 'agent-9',
      ai_autoreply_disabled: false,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })

  it('skips when auto-reply was disabled on this conversation', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: true,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when the per-conversation cap is reached', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 3,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when there is nothing to reply to', async () => {
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — typing indicator (#527)', () => {
  it('shows "typing…" on the inbound wamid before calling the LLM', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.loadAccountMetaCredentials).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
    )
    expect(h.sendTypingIndicator).toHaveBeenCalledTimes(1)
    expect(h.sendTypingIndicator).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'tok',
      messageId: 'wamid.inbound-1',
    })
    // Ordering: the indicator goes out while the customer waits on the
    // model, not after the reply is already generated.
    const typingOrder = h.sendTypingIndicator.mock.invocationCallOrder[0]
    const llmOrder = h.generateReply.mock.invocationCallOrder[0]
    expect(typingOrder).toBeLessThan(llmOrder)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('still sends the reply when the indicator request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.sendTypingIndicator.mockRejectedValue(new Error('Meta API error: 400'))
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('typing indicator failed'),
      expect.any(Error),
    )
    warn.mockRestore()
  })

  it('still sends the reply when the WhatsApp credentials cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.loadAccountMetaCredentials.mockRejectedValue(
      new Error('WhatsApp not configured for this account'),
    )
    await dispatchInboundToAiReply(ARGS)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('skips the indicator when no inbound wamid is supplied', async () => {
    const { inboundMessageId: _omit, ...legacyArgs } = ARGS
    void _omit
    await dispatchInboundToAiReply(legacyArgs)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('does not fire when a gate short-circuits before the LLM', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — handoff', () => {
  it('disables auto-reply, writes a summary, and does not send on handoff', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.rpcCalls).toHaveLength(0)
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain(
      'AI agent handed off',
    )
    // No handoff target configured → conversation left unassigned.
    expect(h.state.updatePayload).not.toHaveProperty('assigned_agent_id')
  })

  it('routes to the configured handoff agent on handoff', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updatePayload).toMatchObject({
      ai_autoreply_disabled: true,
      assigned_agent_id: 'agent-7',
    })
  })

  it('assigns the handoff agent only while the thread is still unassigned', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    const pause = h.state.updates.find((u) => 'ai_autoreply_disabled' in u.payload)
    const assign = h.state.updates.find((u) => 'assigned_agent_id' in u.payload)
    expect(pause?.payload).not.toHaveProperty('assigned_agent_id')
    expect(pause?.isNull).toEqual([])
    expect(assign?.payload).toEqual({ assigned_agent_id: 'agent-7', ai_handoff_auto_assigned: true })
    expect(assign?.isNull).toEqual(['assigned_agent_id'])
  })

  it('triggers real handoff on explicit support request and suppresses subsequent AI replies', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-9' }))
    h.buildConversationContext.mockResolvedValue([
      { role: 'user', content: 'Can I talk to human support please?' },
    ])

    await dispatchInboundToAiReply(ARGS)

    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    expect(h.state.updatePayload).toMatchObject({
      ai_autoreply_disabled: true,
      assigned_agent_id: 'agent-9',
    })

    // Subsequent inbound after handoff must be suppressed
    h.engineSendText.mockClear()
    h.state.conv = {
      assigned_agent_id: 'agent-9',
      ai_autoreply_disabled: true,
      ai_reply_count: 1,
    }
    h.buildConversationContext.mockResolvedValue([
      { role: 'user', content: 'Are you there?' },
    ])
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.generateReply).not.toHaveBeenCalled()
  })

  it('does not falsely send handoff confirmation if DB update fails', async () => {
    h.state.convUpdateError = { message: 'db down' }
    h.buildConversationContext.mockResolvedValue([
      { role: 'user', content: 'I want to talk to a human agent' },
    ])

    await dispatchInboundToAiReply(ARGS)

    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('scopes handoff updates by account_id and prevents duplicate handoff on concurrent inbound', async () => {
    h.state.convUpdateRows = [] // simulates another concurrent worker already disabled auto-reply
    h.buildConversationContext.mockResolvedValue([
      { role: 'user', content: 'talk to human please' },
    ])

    await dispatchInboundToAiReply(ARGS)

    expect(h.state.updates[0].eqs).toContainEqual(['account_id', 'acct-1'])
    expect(h.state.updates[0].eqs).toContainEqual(['id', 'conv-1'])
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('still allows explicit human handoff after reaching autoReplyMaxPerConversation', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 3, // already at cap
    }
    h.buildConversationContext.mockResolvedValue([
      { role: 'user', content: 'Can I talk to human support?' },
    ])

    await dispatchInboundToAiReply(ARGS)

    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })
})

describe('dispatchInboundToAiReply — Sprint 1 grounding & no template hijacking', () => {
  it('does not inject stale Core catalog snapshots when workbook and live Core data are unavailable', async () => {
    h.buildConversationContext.mockResolvedValue([
      { role: 'user', content: 'bro esp32 iruka?' },
    ])
    h.generateReply.mockResolvedValue({
      text: 'I can check the product identity, but current price and stock are unavailable right now.',
      handoff: false,
    })

    await dispatchInboundToAiReply(ARGS)

    expect(h.generateReply).toHaveBeenCalledTimes(1)
    const callArg = h.generateReply.mock.calls[0][0]
    expect(callArg.systemPrompt).not.toContain('ESP32-WROOM-32 Development Board')
    expect(callArg.systemPrompt).not.toContain('₹380')
    expect(callArg.systemPrompt).toContain('NEVER invent prices')
    expect(callArg.messages).toEqual([{ role: 'user', content: 'bro esp32 iruka?' }])
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('preserves full conversation history for follow-up messages like "what about the cheaper one?"', async () => {
    h.searchCatalogMatches.mockResolvedValue({
      query: 'LM35',
      status: 'not_found',
      matches: [],
    })
    const history = [
      { role: 'user' as const, content: 'I need a temperature sensor' },
      { role: 'assistant' as const, content: 'We have DS18B20 (₹120) and LM35 (₹75).' },
      { role: 'user' as const, content: 'what about the cheaper one?' },
    ]
    h.buildConversationContext.mockResolvedValue(history)
    h.generateReply.mockResolvedValue({
      text: 'The LM35 Precision Temperature Sensor is ₹75.',
      handoff: false,
    })

    await dispatchInboundToAiReply(ARGS)

    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.generateReply.mock.calls[0][0].messages).toEqual(history)
  })
})

describe('account operating mode and provider fallback', () => {
  it('leaves Hybrid tracking requests in the Inbox without contacting a provider', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ operatingMode: 'hybrid' }))
    h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'Can you track my order?' }])
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('lets the approved always-on test contact use AI for Hybrid-mode operational intents', async () => {
    h.state.contactPhone = '+91 9150526725'
    h.loadAiConfig.mockResolvedValue(aiConfig({ operatingMode: 'hybrid' }))
    h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'Can you track my order?' }])
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('sends a neutral fallback without pausing AI when the provider is temporarily unavailable', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ operatingMode: 'gemini_ai', provider: 'gemini' }))
    h.generateReply.mockRejectedValue(new Error('provider failure'))
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updates.some((update) => update.payload.ai_autoreply_disabled === true)).toBe(false)
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining('follow up'), aiGenerated: false,
    }))
  })

  it('sends a safe non-empty acknowledgement when generation returns empty text', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: false })
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updates.some((update) => update.payload.ai_autoreply_disabled === true)).toBe(false)
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({
      text: expect.stringContaining('follow up'),
    }))
  })

  it('keeps the AI enabled after a transient provider failure', async () => {
    h.generateReply.mockRejectedValue(new Error('provider failure'))
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updates).toHaveLength(0)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('lets the approved test contact resume a paused thread and bypass per-thread caps', async () => {
    h.state.contactPhone = '+91 9150526725'
    h.state.conv = { assigned_agent_id: null, ai_autoreply_disabled: true, ai_reply_count: 999 }
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toContainEqual({
      name: 'claim_ai_reply_slot',
      args: { conversation_id: 'conv-1', max_replies: 2147483647 },
    })
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })
})
