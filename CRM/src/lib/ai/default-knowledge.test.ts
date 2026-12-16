import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const mocks = vi.hoisted(() => ({
  ingestDocument: vi.fn(),
}))

vi.mock('./knowledge', () => ({
  ingestDocument: mocks.ingestDocument,
}))

import {
  ELECTRODY_DEFAULT_KNOWLEDGE_DOCS,
  seedDefaultKnowledgeForAccount,
} from './default-knowledge'

const ACCOUNT_A = '11111111-1111-4111-8111-111111111111'
const ACCOUNT_B = '22222222-2222-4222-8222-222222222222'
const USER_A = '33333333-3333-4333-8333-333333333333'

interface StoredDoc {
  id: string
  account_id: string
  created_by: string | null
  title: string
  content: string
}

function makeKnowledgeDb(options: {
  initialDocs?: StoredDoc[]
  failInsertTitles?: Set<string>
} = {}) {
  const docs: StoredDoc[] = [...(options.initialDocs ?? [])]
  let seq = 1

  const client = {
    from: (table: string) => {
      if (table !== 'ai_knowledge_documents') {
        throw new Error(`Unexpected table: ${table}`)
      }
      return {
        select: () => ({
          eq: (_col: string, accountId: string) =>
            Promise.resolve({
              data: docs
                .filter((d) => d.account_id === accountId)
                .map((d) => ({ id: d.id, title: d.title })),
              error: null,
            }),
        }),
        insert: (row: {
          account_id: string
          created_by: string | null
          title: string
          content: string
        }) => ({
          select: () => ({
            single: async () => {
              if (options.failInsertTitles?.has(row.title)) {
                return {
                  data: null,
                  error: { message: 'simulated insert failure' },
                }
              }
              const id = `doc-${seq++}`
              docs.push({ id, ...row })
              return { data: { id }, error: null }
            },
          }),
        }),
      }
    },
  }

  return {
    client: client as unknown as SupabaseClient,
    docs,
  }
}

describe('seedDefaultKnowledgeForAccount', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.ingestDocument.mockResolvedValue({ keywordOnly: true, embedError: null })
  })

  it('seeds all 3 default ELECTRODY documents and ingests chunks', async () => {
    const { client, docs } = makeKnowledgeDb()

    const result = await seedDefaultKnowledgeForAccount(client, {
      accountId: ACCOUNT_A,
      userId: USER_A,
    })

    expect(result.seeded).toBe(3)
    expect(result.skipped).toBe(0)
    expect(result.errors).toEqual([])
    expect(result.documentIds).toHaveLength(3)
    expect(docs.map((d) => d.title)).toEqual(
      ELECTRODY_DEFAULT_KNOWLEDGE_DOCS.map((d) => d.title),
    )
    expect(mocks.ingestDocument).toHaveBeenCalledTimes(3)
    expect(mocks.ingestDocument).toHaveBeenCalledWith(
      client,
      ACCOUNT_A,
      { embeddingsApiKey: null },
      'doc-1',
      ELECTRODY_DEFAULT_KNOWLEDGE_DOCS[0].content,
    )
  })

  it('is idempotent on re-run and prevents duplicate documents or chunks', async () => {
    const { client, docs } = makeKnowledgeDb()

    const first = await seedDefaultKnowledgeForAccount(client, {
      accountId: ACCOUNT_A,
      userId: USER_A,
    })
    expect(first.seeded).toBe(3)

    mocks.ingestDocument.mockClear()

    const second = await seedDefaultKnowledgeForAccount(client, {
      accountId: ACCOUNT_A,
      userId: USER_A,
    })
    expect(second.seeded).toBe(0)
    expect(second.skipped).toBe(3)
    expect(second.documentIds).toEqual([])
    expect(docs).toHaveLength(3)
    expect(mocks.ingestDocument).not.toHaveBeenCalled()
  })

  it('enforces account isolation and rejects nil/invalid account IDs', async () => {
    const { client, docs } = makeKnowledgeDb()

    await expect(
      seedDefaultKnowledgeForAccount(client, {
        accountId: '00000000-0000-0000-0000-000000000000',
      }),
    ).rejects.toThrow(/non-nil accountId/i)

    await expect(
      seedDefaultKnowledgeForAccount(client, { accountId: 'not-a-uuid' }),
    ).rejects.toThrow(/non-nil accountId/i)

    await seedDefaultKnowledgeForAccount(client, { accountId: ACCOUNT_A })
    const resB = await seedDefaultKnowledgeForAccount(client, {
      accountId: ACCOUNT_B,
    })

    expect(resB.seeded).toBe(3)
    expect(docs.filter((d) => d.account_id === ACCOUNT_A)).toHaveLength(3)
    expect(docs.filter((d) => d.account_id === ACCOUNT_B)).toHaveLength(3)
  })

  it('recovers cleanly when insert or ingestDocument fails for one document', async () => {
    const { client, docs } = makeKnowledgeDb({
      failInsertTitles: new Set(['Payment & UPI Instructions']),
    })
    mocks.ingestDocument
      .mockRejectedValueOnce(new Error('chunking failed'))
      .mockResolvedValueOnce({ keywordOnly: true, embedError: null })

    const result = await seedDefaultKnowledgeForAccount(client, {
      accountId: ACCOUNT_A,
      userId: USER_A,
    })

    // Doc 1 inserted (ingest failed), Doc 2 insert failed, Doc 3 inserted + ingested
    expect(result.seeded).toBe(2)
    expect(result.errors).toHaveLength(2)
    expect(docs.map((d) => d.title)).toEqual([
      'Delivery Fees by Chennai PIN',
      'Hardware Alternatives',
    ])

    // Re-running recovers the missing doc without duplicating the 2 already saved
    mocks.ingestDocument.mockResolvedValue({ keywordOnly: true, embedError: null })
    const retryDb = makeKnowledgeDb({ initialDocs: docs })
    const retryRes = await seedDefaultKnowledgeForAccount(retryDb.client, {
      accountId: ACCOUNT_A,
      userId: USER_A,
    })
    expect(retryRes.seeded).toBe(1)
    expect(retryRes.skipped).toBe(2)
    expect(retryRes.errors).toEqual([])
  })
})
