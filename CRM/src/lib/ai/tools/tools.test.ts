import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { generateReplyWithTools, validateToolArguments } from '../generate'
import { executeSearchCatalog } from './search-catalog'
import { createCatalogSearchSession } from '@/lib/catalog/search'
import { executeLookupOrder } from './lookup-order'
import { executeCreateOrder } from './create-order'
import { executeRequestHandoff } from './request-handoff'
import { ELECTRODY_TOOLS } from './index'
import { clearCatalogCache } from '../electrody-bridge'
import type { AiConfig } from '../types'

function makeConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai_compatible',
    model: 'llama-3.3-70b-versatile',
    baseUrl: 'https://8.8.8.8/v1',
    apiKey: 'gsk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    embeddingsApiKey: null,
    targetMarginPct: 0.25,
    minMarginPct: 0.2,
    maxMarkupPct: 0.5,
    ...overrides,
  }
}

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

describe('verified Firebase order creation', () => {
  it('refuses to create an order unless the latest customer message explicitly confirms', async () => {
    const result = await executeCreateOrder({ items: [{ name: 'TTP223 touch module', quantity: 2 }] }, {
      db: {} as SupabaseClient,
      accountId: 'account-1',
      contactId: 'contact-1',
      latestCustomerMessage: 'What is the price?',
    })
    expect(result).toMatchObject({ ok: false })
    expect(result.error).toContain('does not explicitly authorize')
  })

  it('rejects malformed or excessive order lines before any external write', async () => {
    const result = await executeCreateOrder({ items: [{ name: 'Arduino Uno', quantity: 0 }] }, {
      db: {} as SupabaseClient,
      accountId: 'account-1',
      contactId: 'contact-1',
      latestCustomerMessage: 'Please confirm and place the order',
    })
    expect(result).toMatchObject({ ok: false })
    expect(result.error).toContain('whole-number quantity')
  })
})

describe('Provider tool-calling adapters & bounded loop', () => {
  it('runs native Gemini function calls and returns the function result to the model', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonRes({
        candidates: [{ content: { parts: [{ functionCall: { name: 'search_catalog', args: { query: 'ESP32' } } }] } }],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 4, totalTokenCount: 16 },
      }))
      .mockResolvedValueOnce(jsonRes({
        candidates: [{ content: { parts: [{ text: 'I found the matching ESP32 listing.' }] } }],
        usageMetadata: { promptTokenCount: 18, candidatesTokenCount: 7, totalTokenCount: 25 },
      }))
    vi.stubGlobal('fetch', fetchMock)
    const executeTool = vi.fn().mockResolvedValue({ ok: true, data: { status: 'found', matches: [{ sku: 'ESP32', price: 100 }] } })

    const result = await generateReplyWithTools({
      config: makeConfig({ provider: 'gemini', model: 'gemini-3.8-flash' }),
      systemPrompt: 'Use tools for facts.',
      messages: [{ role: 'user', content: 'Do you have ESP32?' }],
      tools: ELECTRODY_TOOLS,
      executeTool,
    })

    expect(result.text).toBe('I found the matching ESP32 listing.')
    expect(result.rounds).toBe(2)
    expect(executeTool).toHaveBeenCalledWith('search_catalog', { query: 'ESP32' })
    expect(JSON.stringify(JSON.parse(fetchMock.mock.calls[1][1].body).contents)).toContain('functionResponse')
  })

  it('parses and executes Groq (openai_compatible) tool calls', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_groq_1',
                    type: 'function',
                    function: {
                      name: 'search_catalog',
                      arguments: JSON.stringify({ query: 'ESP32' }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        }),
      )
      .mockResolvedValueOnce(
        jsonRes({
          choices: [{ message: { content: 'We have ESP32-WROOM-32 for ₹380.' } }],
          usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const executeTool = vi.fn().mockResolvedValue({
      ok: true,
      data: { status: 'found', matches: [{ sku: 'ETD-ESP32', name: 'ESP32-WROOM-32', price: 380 }] },
    })

    const res = await generateReplyWithTools({
      config: makeConfig({ provider: 'openai_compatible' }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Do you have ESP32?' }],
      tools: ELECTRODY_TOOLS,
      executeTool,
      retryOptions: { maxRetries: 0 },
    })

    expect(res.text).toBe('We have ESP32-WROOM-32 for ₹380.')
    expect(res.rounds).toBe(2)
    expect(res.usage?.totalTokens).toBe(72)
    expect(executeTool).toHaveBeenCalledWith('search_catalog', { query: 'ESP32' })
  })

  it('parses and executes OpenAI tool calls', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  {
                    id: 'call_oai_1',
                    type: 'function',
                    function: { name: 'lookup_order', arguments: '{"reference":"ETD-2026-0001"}' },
                  },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonRes({ choices: [{ message: { content: 'Order ETD-2026-0001 is packed.' } }] }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const executeTool = vi.fn().mockResolvedValue({ ok: true, data: { orders: [] } })
    const res = await generateReplyWithTools({
      config: makeConfig({ provider: 'openai', model: 'gpt-4o-mini', baseUrl: null }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'Where is my order?' }],
      tools: ELECTRODY_TOOLS,
      executeTool,
      retryOptions: { maxRetries: 0 },
    })

    expect(res.text).toBe('Order ETD-2026-0001 is packed.')
    expect(executeTool).toHaveBeenCalledWith('lookup_order', { reference: 'ETD-2026-0001' })
  })

  it('parses and executes Anthropic tool_use and sends tool_result blocks', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes({
          content: [
            {
              type: 'tool_use',
              id: 'toolu_1',
              name: 'search_catalog',
              input: { query: 'HC-SR04' },
            },
          ],
          usage: { input_tokens: 15, output_tokens: 10 },
        }),
      )
      .mockResolvedValueOnce(
        jsonRes({
          content: [{ type: 'text', text: 'HC-SR04 is ₹65.' }],
          usage: { input_tokens: 25, output_tokens: 8 },
        }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const executeTool = vi.fn().mockResolvedValue({ ok: true, data: { status: 'found' } })
    const res = await generateReplyWithTools({
      config: makeConfig({ provider: 'anthropic', model: 'claude-haiku-4-5-20251001', baseUrl: null }),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'HC-SR04 price?' }],
      tools: ELECTRODY_TOOLS,
      executeTool,
      retryOptions: { maxRetries: 0 },
    })

    expect(res.text).toBe('HC-SR04 is ₹65.')
    const secondCallBody = JSON.parse(fetchMock.mock.calls[1][1].body as string)
    expect(secondCallBody.messages[2].role).toBe('user')
    expect(secondCallBody.messages[2].content[0].type).toBe('tool_result')
  })

  it('rejects unknown tools and malformed arguments without executing them', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonRes({
          choices: [
            {
              message: {
                content: null,
                tool_calls: [
                  { id: 'c1', type: 'function', function: { name: 'run_sql', arguments: '{"sql":"DROP"}' } },
                  { id: 'c2', type: 'function', function: { name: 'search_catalog', arguments: '{bad-json' } },
                ],
              },
            },
          ],
        }),
      )
      .mockResolvedValueOnce(
        jsonRes({ choices: [{ message: { content: 'Sorry, I could not look that up.' } }] }),
      )
    vi.stubGlobal('fetch', fetchMock)

    const executeTool = vi.fn()
    const res = await generateReplyWithTools({
      config: makeConfig(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: ELECTRODY_TOOLS,
      executeTool,
      retryOptions: { maxRetries: 0 },
    })

    expect(executeTool).not.toHaveBeenCalled()
    expect(res.toolTraces).toHaveLength(2)
    expect(res.toolTraces[0]).toMatchObject({ name: 'run_sql', ok: false })
    expect(res.toolTraces[1]).toMatchObject({ name: 'search_catalog', ok: false })
  })

  it('enforces maximum 4 tool-calling rounds and finishes with synthesis', async () => {
    const toolStep = jsonRes({
      choices: [
        {
          message: {
            content: null,
            tool_calls: [{ id: 'c1', type: 'function', function: { name: 'search_catalog', arguments: '{"query":"ESP32"}' } }],
          },
        },
      ],
    })
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(toolStep.clone())
      .mockResolvedValueOnce(toolStep.clone())
      .mockResolvedValueOnce(toolStep.clone())
      .mockResolvedValueOnce(toolStep.clone())
      .mockResolvedValueOnce(jsonRes({ choices: [{ message: { content: 'Final summary.' } }] }))
    vi.stubGlobal('fetch', fetchMock)

    const executeTool = vi.fn().mockResolvedValue({ ok: true, data: { status: 'not_found' } })
    const res = await generateReplyWithTools({
      config: makeConfig(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: ELECTRODY_TOOLS,
      executeTool,
      retryOptions: { maxRetries: 0 },
    })

    expect(res.rounds).toBe(4)
    expect(executeTool).toHaveBeenCalledTimes(4)
    expect(res.text).toBe('Final summary.')
  })

  it('retries transient HTTP 429 and 503 errors with bounded backoff', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ error: { message: 'rate limit' } }, 429))
      .mockResolvedValueOnce(jsonRes({ error: { message: 'unavailable' } }, 503))
      .mockResolvedValueOnce(jsonRes({ choices: [{ message: { content: 'Recovered reply' } }] }))
    vi.stubGlobal('fetch', fetchMock)

    const res = await generateReplyWithTools({
      config: makeConfig(),
      systemPrompt: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: ELECTRODY_TOOLS,
      executeTool: vi.fn(),
      retryOptions: { maxRetries: 2, baseDelayMs: 1 },
    })

    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(res.text).toBe('Recovered reply')
  })

  it('maps provider TimeoutError to timeout AiError without retrying indefinitely', async () => {
    const timeoutErr = new DOMException('Timed out', 'TimeoutError')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeoutErr))

    await expect(
      generateReplyWithTools({
        config: makeConfig(),
        systemPrompt: 'sys',
        messages: [{ role: 'user', content: 'hi' }],
        tools: ELECTRODY_TOOLS,
        executeTool: vi.fn(),
        retryOptions: { maxRetries: 2, baseDelayMs: 1 },
      }),
    ).rejects.toMatchObject({ code: 'timeout', status: 504 })
  })

  it('validates tool argument types and required properties', () => {
    const schema = ELECTRODY_TOOLS[0].parameters
    expect(validateToolArguments(schema, '{"query":"ESP32","quantity":"two"}').ok).toBe(false)
    expect(validateToolArguments(schema, '{"query":"ESP32","extra":1}').ok).toBe(false)
    expect(validateToolArguments(schema, '{"query":"ESP32","quantity":2}').ok).toBe(true)
  })
})

describe('Business tools: search_catalog, lookup_order, request_handoff', () => {
  it('returns an honest unverified result when the catalogue reply budget expires', async () => {
    const searchSession = createCatalogSearchSession()
    searchSession.deadlineAt = Date.now() - 1
    const result = await executeSearchCatalog({ query: 'ESP32 DevKit V1' }, {
      db: {} as never, accountId: 'acct-1', searchSession,
    })
    expect(result).toMatchObject({ ok: true, data: { status: 'unverified', matches: [] } })
    expect(JSON.stringify(result)).not.toMatch(/₹|in stock|available now/i)
  })
  it('search_catalog distinguishes waterproof sensors and never substitutes HC-SR04 as waterproof', async () => {
    const db = {
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          ilike: () => chain,
          order: () => chain,
          range: () => Promise.resolve({
            data: table === 'crm_master_products' ? [
              { master_product_id: 'MP-1', standardised_name: 'HC-SR04 Ultrasonic Sensor', source_record: { 'Original SKUs': 'ETD-HCSR04', Category: 'Sensors' } },
              { master_product_id: 'MP-2', standardised_name: 'JSN-SR04T Waterproof Ultrasonic Sensor', source_record: { 'Original SKUs': 'ETD-JSNSR04T', Category: 'Sensors' } },
            ] : table === 'crm_website_product_mappings' ? [
              { website_product_id: '1', approved_master_product_id: 'MP-1', is_approved: true, is_enabled: true },
              { website_product_id: '2', approved_master_product_id: 'MP-2', is_approved: true, is_enabled: true },
            ] : [],
            error: null,
          }),
          limit: () => Promise.resolve({
            data: table === 'crm_master_products' ? [
              { master_product_id: 'MP-1', standardised_name: 'HC-SR04 Ultrasonic Sensor', source_record: { 'Original SKUs': 'ETD-HCSR04', Category: 'Sensors' } },
              { master_product_id: 'MP-2', standardised_name: 'JSN-SR04T Waterproof Ultrasonic Sensor', source_record: { 'Original SKUs': 'ETD-JSNSR04T', Category: 'Sensors' } },
            ] : table === 'crm_website_product_mappings' ? [
              { website_product_id: '1', approved_master_product_id: 'MP-1', is_approved: true, is_enabled: true },
              { website_product_id: '2', approved_master_product_id: 'MP-2', is_approved: true, is_enabled: true },
            ] : [],
            error: null,
          }),
        }
        return chain
      },
    } as unknown as SupabaseClient

    const res = await executeSearchCatalog({ query: 'ultrasonic sensor', requirements: 'waterproof' }, { db, accountId: 'acct-1' })
    expect(res.ok).toBe(true)
    const matches = res.data?.matches as Array<{ name: string; sku?: string; id?: string; websiteProductId?: string }>
    expect(matches).toHaveLength(1)
    expect(matches[0].name).toContain('JSN-SR04T')
    // Internal identifiers must not be exposed to the model/customer transcript.
    expect(matches[0].sku).toBeUndefined()
    expect(matches[0].id).toBeUndefined()
    expect(matches[0].websiteProductId).toBeUndefined()
    expect(JSON.stringify(matches)).not.toContain('ETD-JSNSR04T')
    expect(JSON.stringify(matches)).not.toContain('HC-SR04 Ultrasonic Sensor')
  })

  it('lookup_order enforces account & contact isolation and uses external_orders first', async () => {
    const eqCalls: Array<[string, unknown]> = []
    const db = {
      from: (table: string) => {
        const chain = {
          select: () => chain,
          eq: (c: string, v: unknown) => {
            eqCalls.push([`${table}.${c}`, v])
            return chain
          },
          in: () => chain,
          order: () => chain,
          limit: () =>
            Promise.resolve({
              data:
                table === 'external_orders'
                  ? [
                      {
                        id: 'eo-1',
                        account_id: 'acct-1',
                        source_provider: 'firebase',
                        source_project_id: 'electrody-prod',
                        source_document_id: 'doc-123',
                        source_reference: 'ETD-2026-9001',
                        contact_id: 'contact-1',
                        sync_status: 'synced',
                        payment_status: 'paid',
                        fulfillment_status: 'packed',
                        grand_total: 760,
                        currency: 'INR',
                      },
                    ]
                  : [{ external_uid: 'fb-uid-1', verification_status: 'verified' }],
              error: null,
            }),
          then: (onFulfilled: (v: unknown) => unknown) =>
            Promise.resolve({
              data: [{ external_uid: 'fb-uid-1', verification_status: 'verified' }],
              error: null,
            }).then(onFulfilled),
        }
        return chain
      },
    } as unknown as SupabaseClient

    const res = await executeLookupOrder(
      { db, accountId: 'acct-1', contactId: 'contact-1' },
      {},
    )

    expect(res.ok).toBe(true)
    expect(res.data?.source).toBe('crm_external_orders')
    expect(eqCalls).toContainEqual(['external_orders.account_id', 'acct-1'])
    expect(eqCalls).toContainEqual(['external_orders.contact_id', 'contact-1'])
  })

  it('lookup_order requires verification when no verified identity or order exists', async () => {
    const db = {
      from: () => {
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          order: () => chain,
          limit: () => Promise.resolve({ data: [], error: null }),
          then: (onFulfilled: (v: unknown) => unknown) =>
            Promise.resolve({ data: [], error: null }).then(onFulfilled),
        }
        return chain
      },
    } as unknown as SupabaseClient

    const res = await executeLookupOrder(
      { db, accountId: 'acct-1', contactId: 'contact-1', contactPhone: null },
      {},
    )
    expect(res.ok).toBe(true)
    expect(res.data?.verificationRequired).toBe(true)
    expect(res.data?.orders).toEqual([])
  })

  it('request_handoff returns failure if DB persistence fails', async () => {
    const res = await executeRequestHandoff(
      {
        db: {} as SupabaseClient,
        accountId: 'acct-1',
        conversationId: 'conv-1',
        handoffAgentId: null,
        performHandoff: async () => ({ ok: false, assignedAgentId: null, reason: 'db_error' }),
      },
      { reason: 'customer request', summary: 'Needs human support' },
    )
    expect(res.ok).toBe(false)
    expect(res.error).toContain('Failed')
  })
})
