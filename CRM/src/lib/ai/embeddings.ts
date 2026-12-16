import { AiError } from './types'
import { aiRequestTimeoutMs } from './defaults'
import { providerHttpError, toNetworkError } from './providers/shared'
import { getT } from '@/lib/i18n/translate'
import { embedGeminiTexts } from './providers/gemini-provider'

const t = getT('LibErrors')

// ============================================================
// Embeddings: OpenAI-compatible or Gemini.
// Used for the knowledge base's optional semantic-search path: embed
// each chunk at ingest, and embed the query at retrieval. Anthropic has
// no embeddings endpoint. The account supplies either an OpenAI-compatible
// key or a Gemini key. 1536-dim matches the `vector(1536)` column in
// migration 030.
// ============================================================

const OPENAI_EMBEDDINGS_URL = 'https://api.openai.com/v1/embeddings'
export const EMBEDDING_MODEL = 'text-embedding-3-small'
export const EMBEDDING_DIMENSIONS = 1536

// OpenAI accepts an array input; keep batches modest so a big re-index
// stays under request-size limits and partial failures are cheap.
const BATCH_SIZE = 96

/** Format a vector for a pgvector column / RPC param: `[0.1,0.2,...]`.
 *  PostgREST casts this text literal to `vector`; a raw JS array does
 *  not cast reliably. */
export function toVectorLiteral(embedding: number[]): string {
  return `[${embedding.join(',')}]`
}

/**
 * Embed a list of strings, preserving input order. Batched; throws
 * `AiError` on provider/network failure so callers can decide whether
 * to degrade (retrieval) or surface (ingest).
 *
 * If the account has an OpenAI-compatible embeddings key (starts with `sk-`),
 * use OpenAI embeddings. Otherwise, if a Gemini API key is configured
 * (starts with `AIza` or `AQ.`), use Gemini embeddings. This maintains backward
 * compatibility with existing configs while adding Gemini support
 * without requiring separate key management.
 */
export async function embedTexts(
  apiKey: string | null,
  inputs: string[],
): Promise<number[][]> {
  if (inputs.length === 0) return []

  const timeoutMs = aiRequestTimeoutMs()

  // Recognize both Gemini API key formats.
  const isGeminiKey = apiKey && (apiKey.startsWith('AIza') || apiKey.startsWith('AQ.'))
  const isOpenAIKey = apiKey && apiKey.startsWith('sk-')

  if (isOpenAIKey) {
    // Use OpenAI embeddings (existing behavior)
    const out: number[][] = []

    for (let start = 0; start < inputs.length; start += BATCH_SIZE) {
      const batch = inputs.slice(start, start + BATCH_SIZE)

      let res: Response
      try {
        res = await fetch(OPENAI_EMBEDDINGS_URL, {
          method: 'POST',
        redirect: 'error',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ model: EMBEDDING_MODEL, input: batch }),
          signal: AbortSignal.timeout(timeoutMs),
        })
      } catch (err) {
        throw toNetworkError(err)
      }

      if (!res.ok) {
        throw await providerHttpError('OpenAI embeddings', res)
      }

      const data = (await res.json().catch(() => null)) as
        | { data?: { embedding?: number[] }[] }
        | null
      const rows = data?.data
      if (!rows || rows.length !== batch.length) {
        throw new AiError(t('ai.embeddingsMalformed'), {
          code: 'embeddings_malformed',
        })
      }

      // Sort by index so order matches the input batch regardless of how
      // the provider returns them. Require a real numeric index — defaulting
      // a missing one to 0 would silently misalign chunks with their
      // vectors (chunk N gets chunk M's embedding), so fail loud instead.
      // Check that all rows have valid indices before sorting
      const allHaveIndex = rows.every(
        (r) => r != null && 'index' in r && typeof (r as { index: unknown }).index === 'number'
      )
      if (!allHaveIndex) {
        throw new AiError(t('ai.embeddingsMissingIndices'), {
          code: 'embeddings_malformed',
        })
      }
      // Use a simple insertion sort since rows is small (max 100)
      const ordered: typeof rows = [...rows]
      for (let i = 1; i < ordered.length; i++) {
        const key = ordered[i] as { index: number; embedding: number[] }
        let j = i - 1
        while (j >= 0 && (ordered[j] as { index: number }).index > key.index) {
          ordered[j + 1] = ordered[j]
          j--
        }
        ordered[j + 1] = key
      }
      for (const r of ordered) {
        if (!Array.isArray(r.embedding)) {
          throw new AiError(t('ai.embeddingsMissingVector'), {
            code: 'embeddings_malformed',
          })
        }
        out.push(r.embedding)
      }
    }

    return out
  }

  if (isGeminiKey) {
    // Use Gemini embeddings (new support)
    return await embedGeminiTexts(apiKey, inputs)
  }

  // No recognized embeddings key configured — return empty (lexical-only mode)
  return []
}
