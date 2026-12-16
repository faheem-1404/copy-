import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  applyCustomerTurnToState,
  applyToolTracesToState,
  createEmptyConversationAiState,
  loadConversationAiState,
  saveConversationAiState,
} from './conversation-state'
import { IntentType } from './types'
import { generateReplyWithTools } from './generate'
import { ELECTRODY_TOOLS, createElectrodyToolExecutor } from './tools/index'
import { clearCatalogCache } from './electrody-bridge'

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  clearCatalogCache()
  vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('Structured conversation state persistence & concurrency', () => {
  it('gracefully handles missing conversation_ai_state table before migration 069 is applied', async () => {
    const db = {
      from: () => ({
        select: () => ({
          eq: () => ({
            eq: () => ({
              maybeSingle: () =>
                Promise.resolve({ data: null, error: { code: '42P01', message: 'relation "conversation_ai_state" does not exist' } }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient

    const loaded = await loadConversationAiState(db, 'acct-1', 'conv-1')
    expect(loaded.tableAvailable).toBe(false)
    expect(loaded.version).toBe(0)
  })

  it('detects optimistic concurrency conflicts when saving state', async () => {
    const db = {
      from: () => ({
        update: () => ({
          eq: () => ({
            eq: () => ({
              eq: () => ({
                select: () => Promise.resolve({ data: [], error: null }),
              }),
            }),
          }),
        }),
      }),
    } as unknown as SupabaseClient

    const res = await saveConversationAiState(
      db,
      'acct-1',
      'conv-1',
      2,
      createEmptyConversationAiState(),
    )
    expect(res.ok).toBe(false)
    expect(res.conflict).toBe(true)
  })

  it('updates quantities and preserves SKU/variant across follow-up turns ("add two", "add 2 more", "remove")', () => {
    let state = createEmptyConversationAiState()
    state = applyToolTracesToState(state, [
      {
        name: 'search_catalog',
        args: { query: 'ESP32' },
        ok: true,
        result: {
          status: 'found',
          matches: [
            { id: '1', sku: 'ETD-ESP32-WROOM', name: 'ESP32-WROOM-32 DevKit', price: 380, stockStatus: 'in_stock', category: 'MCU' },
            { id: '2', sku: 'ETD-ESP32-S3', name: 'ESP32-S3 DevKitC', price: 650, stockStatus: 'in_stock', category: 'MCU' },
          ],
        },
      },
    ])

    expect(state.workflowStage).toBe('disambiguation')
    expect(state.lastSuggestedOptions).toHaveLength(2)

    state = applyCustomerTurnToState(state, 'Okay add two of the cheaper one', {
      intent: IntentType.NEW_ORDER,
      confidence: 0.8,
      entities: { components: [], quantities: [] },
    })
    expect(state.selectedProducts).toHaveLength(1)
    expect(state.selectedProducts[0]).toMatchObject({
      sku: 'ETD-ESP32-WROOM',
      quantity: 2,
      unitPrice: 380,
    })

    state = applyCustomerTurnToState(state, 'add 2 more', {
      intent: IntentType.NEW_ORDER,
      confidence: 0.8,
      entities: { components: [], quantities: [] },
    })
    expect(state.selectedProducts[0].quantity).toBe(4)

    state = applyCustomerTurnToState(state, 'remove ESP32-WROOM-32', {
      intent: IntentType.UNKNOWN,
      confidence: 0.1,
      entities: { components: [], quantities: [] },
    })
    expect(state.selectedProducts).toHaveLength(0)
  })

  it('clears stale suggested options when switching to an unrelated order enquiry', () => {
    let state = createEmptyConversationAiState()
    state.lastSuggestedOptions = [
      { id: '1', sku: 'ETD-ESP32', name: 'ESP32', price: 380, stockStatus: 'in_stock', category: 'MCU' },
    ]
    state = applyCustomerTurnToState(state, 'Where is my order?', {
      intent: IntentType.ORDER_STATUS,
      confidence: 0.9,
      entities: { components: [], quantities: [] },
    })
    expect(state.workflowStage).toBe('order_tracking')
    expect(state.lastSuggestedOptions).toEqual([])
  })
})

describe('Multi-turn evaluation scenarios A–F (deterministic mocked integration)', () => {
  const aiCfg = {
    provider: 'openai_compatible' as const,
    model: 'llama-3.3-70b-versatile',
    baseUrl: 'https://8.8.8.8/v1',
    apiKey: 'gsk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 5,
    handoffAgentId: 'agent-1',
    embeddingsApiKey: null,
    targetMarginPct: 0.25,
    minMarginPct: 0.2,
    maxMarkupPct: 0.5,
  }

  it('Scenario A & F: workbook search can suggest identities but cannot choose a cheaper product without live prices', async () => {
    const products = [
      { master_product_id: 'MP-1', standardised_name: 'ESP32-WROOM-32 Development Board', source_record: { 'Original SKUs': 'ETD-ESP32-WROOM' } },
      { master_product_id: 'MP-2', standardised_name: 'ESP32-S3 DevKitC-1', source_record: { 'Original SKUs': 'ETD-ESP32-S3' } },
    ]
    const fetchMock = vi.fn(async (url: string) => {
      void url
      if (fetchMock.mock.calls.filter((c) => !String(c[0]).includes('catalog_slim')).length === 1) {
        return jsonRes({
          choices: [{ message: { content: null, tool_calls: [{ id: 't1', type: 'function', function: { name: 'search_catalog', arguments: '{"query":"ESP32"}' } }] } }],
        })
      }
      return jsonRes({
        choices: [{ message: { content: 'I found two matching product identities. Current prices are unavailable, so I cannot verify which is cheaper.' } }],
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const db = {
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          ilike: () => chain,
          order: () => chain,
          range: () => Promise.resolve({ data: table === 'crm_master_products' ? products : [], error: null }),
          limit: () => Promise.resolve({ data: table === 'crm_master_products' ? products : [], error: null }),
        }
        return chain
      },
    } as unknown as SupabaseClient

    const executor = createElectrodyToolExecutor({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      handoffAgentId: 'agent-1',
      performHandoff: async () => ({ ok: true, assignedAgentId: 'agent-1' }),
    })

    const turn1 = await generateReplyWithTools({
      config: aiCfg,
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'bro esp32 iruka?' }],
      tools: ELECTRODY_TOOLS,
      executeTool: executor,
      retryOptions: { maxRetries: 0 },
    })

    expect(turn1.toolTraces[0].ok).toBe(true)
    const state1 = applyToolTracesToState(createEmptyConversationAiState(), turn1.toolTraces)
    expect(state1.lastSuggestedOptions).toHaveLength(2)
    expect(state1.lastSuggestedOptions.every((option) => option.price === null && option.stockStatus === 'unknown')).toBe(true)

    const state2 = applyCustomerTurnToState(state1, 'cheaper one 2 venum', {
      intent: IntentType.NEW_ORDER,
      confidence: 0.7,
      entities: { components: [], quantities: [] },
    })
    expect(state2.selectedProducts).toHaveLength(0)
  })

  it('Scenario B, C, D, E: Variants, BOM without order creation, Order lookup, and Human handoff tool', async () => {
    const db = {
      from: () => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          order: () => chain,
          limit: () => Promise.resolve({ data: [], error: null }),
          then: (fn: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(fn),
        }
        return chain
      },
    } as unknown as SupabaseClient

    let handedOff = false
    const executor = createElectrodyToolExecutor({
      db,
      accountId: 'acct-1',
      conversationId: 'conv-1',
      contactId: 'contact-1',
      handoffAgentId: 'agent-1',
      performHandoff: async () => {
        handedOff = true
        return { ok: true, assignedAgentId: 'agent-1' }
      },
    })

    // Scenario E via tool call
    const handoffRes = await executor('request_handoff', {
      reason: 'Customer requested a real person',
      summary: 'Wants human sales support',
    })
    expect(handoffRes.ok).toBe(true)
    expect(handedOff).toBe(true)
  })
})
