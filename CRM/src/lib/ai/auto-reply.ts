import { supabaseAdmin } from './admin-client'
import { loadAiConfig } from './config'
import { buildConversationContext } from './context'
import { retrieveKnowledge } from './knowledge'
import { generateReply, generateReplyWithTools } from './generate'
import { ELECTRODY_TOOLS, createElectrodyToolExecutor } from './tools'
import {
  applyCustomerTurnToState,
  applyToolTracesToState,
  formatStateForPrompt,
  loadConversationAiState,
  saveConversationAiState,
} from './conversation-state'
import { buildSystemPrompt } from './defaults'
import { buildHandoffSummary } from './handoff'
import { logAiUsage } from './usage'
import { latestUserMessage } from './query'
import {
  engineSendText,
  loadAccountMetaCredentials,
} from '@/lib/flows/meta-send'
import { sendTypingIndicator } from '@/lib/whatsapp/meta-api'
import { checkRateLimit, RATE_LIMITS } from '@/lib/rate-limit'
import { classifyIntent } from './intents'
import { shouldUseConversationModel } from './operating-mode'
import { safeConnectionError } from './connection-errors'
import { followUpReply } from './template-reply'
import { getOwnerPhone, getVendorPhones, normalizePhoneDigits } from './electrody-bridge'
import type { AiUsage, IntentResult } from './types'

// Dedicated owner-controlled WhatsApp test contact. This number bypasses
// per-thread message/reply caps and auto-handoff only; account-wide provider
// throttling and explicit human assignment remain in force.
const ALWAYS_ON_AI_TEST_PHONE = '919150526725'
const UNLIMITED_REPLY_SLOT = 2_147_483_647

interface DispatchArgs {
  /** Tenancy key — drives config, contact, and whatsapp_config lookups. */
  accountId: string
  conversationId: string
  contactId: string
  /** The account's WhatsApp config owner, used for the outbound send's
   *  audit columns (mirrors how the flow runner passes it through). */
  configOwnerUserId: string
  /** Meta's wamid of the customer message we're replying to. When set,
   *  a typing indicator (which also marks it read) is shown while the
   *  reply is generated. Optional so older callers keep working. */
  inboundMessageId?: string
}

/**
 * AI auto-reply for a freshly-arrived inbound message.
 *
 * Invoked from the WhatsApp webhook's `after()` block, only when no
 * deterministic flow consumed the message (flows win). Mirrors the flow
 * runner's contract: it owns its try/catch and NEVER throws — a failing
 * or slow LLM call must not affect the webhook's 200 to Meta.
 *
 * Eligibility gates (any → silent no-op):
 *   - AI off / auto-reply disabled for the account
 *   - a human agent is assigned (they own the thread)
 *   - auto-reply was disabled for this conversation (prior handoff)
 *   - the per-conversation reply cap is reached
 *   - there's nothing to reply to
 *
 * The 24h WhatsApp session window is inherently open here — we're
 * reacting to a customer message that just landed — so no separate
 * window check is needed.
 */
export async function dispatchInboundToAiReply(
  args: DispatchArgs,
): Promise<void> {
  const {
    accountId,
    conversationId,
    contactId,
    configOwnerUserId,
    inboundMessageId,
  } = args

  try {
    const db = supabaseAdmin()

    const config = await loadAiConfig(db, accountId)
    if (!config || !config.autoReplyEnabled || config.operatingMode === 'templates_only') return

    // Deterministic, user-configured responders win over the LLM — the
    // caller already excludes messages a Flow consumed. Message-level
    // automations (`new_message_received` / `keyword_match`) are
    // dispatched independently for this same inbound and may send their
    // own reply, so if the account has any active one we stand down to
    // avoid double-texting the customer. (Relationship triggers like
    // `first_inbound_message` don't count — they're not per-message
    // auto-responders.)
    const { data: autoResponders } = await db
      .from('automations')
      .select('id')
      .eq('account_id', accountId)
      .eq('is_active', true)
      .in('trigger_type', ['new_message_received', 'keyword_match'])
      .limit(1)
    if (autoResponders && autoResponders.length > 0) return

    const { data: conv, error: convErr } = await db
      .from('conversations')
      .select('assigned_agent_id, ai_autoreply_disabled, ai_reply_count')
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .maybeSingle()
    if (convErr || !conv) return

    // Resolve the sender before the pause/cap gates so the explicitly
    // approved test contact can recover automatically from an old pause.
    const { data: contactRow } = await db.from('contacts').select('phone')
      .eq('account_id', accountId).eq('id', contactId).maybeSingle()
    const senderPhone = normalizePhoneDigits(contactRow?.phone)
    const alwaysOnAiContact = senderPhone === ALWAYS_ON_AI_TEST_PHONE

    if (conv.assigned_agent_id) return // an explicitly assigned human owns this thread
    if (conv.ai_autoreply_disabled && !alwaysOnAiContact) return // normal handoff / pause

    const messages = await buildConversationContext(db, conversationId)
    if (messages.length === 0) return

    const latestMsg = latestUserMessage(messages)
    const intentResult = classifyIntent(latestMsg)
    const explicitHumanRequest = isExplicitHumanRequest(latestMsg, intentResult)

    // Cheap early-out for normal replies; explicit human handoff requests
    // must still succeed even if the conversation hit the AI reply cap.
    if (!alwaysOnAiContact && !explicitHumanRequest && conv.ai_reply_count >= config.autoReplyMaxPerConversation) {
      return
    }

    // Account-wide throttle on the shared BYO key. The per-conversation
    // cap bounds one thread; this bounds a burst across many threads (a
    // marketing blast landing 200 replies at once) so we never run the
    // owner's key past the provider's rate limit. Over the limit → skip
    // the auto-reply; the inbound still sits in the inbox for a human.
    const acctLimit = checkRateLimit(
      `ai-autoreply:${accountId}`,
      RATE_LIMITS.aiAutoReplyAccount,
    )
    if (!acctLimit.success) {
      console.warn(
        `[ai auto-reply] account ${accountId} hit the per-account rate limit — skipping this inbound.`,
      )
      return
    }

    // Configured operations contacts stay in the inbox for human review.
    // A WhatsApp sender match gives no authority to change orders or bills.
    if (!alwaysOnAiContact && senderPhone && [getOwnerPhone(), ...getVendorPhones()].includes(senderPhone)) return

    // Hybrid leaves routine operational requests in the Inbox for the
    // deterministic workflow or an agent with verified source records.
    if (!alwaysOnAiContact && !explicitHumanRequest && !shouldUseConversationModel(
      config.operatingMode ?? 'hybrid', intentResult.intent, latestMsg,
    )) return

    if (inboundMessageId) void showTypingIndicator(db, accountId, inboundMessageId)

    let replyText: string | undefined
    let handoff = false
    let Aiusage: AiUsage | null = null

    if (!replyText && explicitHumanRequest) {
      handoff = true
      replyText =
        "I'm connecting you with a human team member now. They'll review your conversation and assist you shortly."
    }

    let AiText: string | undefined
    let toolHandoffPersisted = false
    let usedTemplate = false

    if (!replyText && !handoff) {
      const [knowledge, stateRecord] = await Promise.all([
        retrieveKnowledge(db, accountId, config, latestMsg),
        loadConversationAiState(db, accountId, conversationId),
      ])

      const workingState = applyCustomerTurnToState(
        stateRecord.state,
        latestMsg,
        intentResult,
      )
      const stateBlock = formatStateForPrompt(workingState)

      const groundingRules =
        '[Grounding & Accuracy Rules]\n' +
        '- Use ONLY verified catalog matches, prices, stock statuses, and order records from tools or retrieved context.\n' +
        '- Call `search_catalog` before quoting prices, SKUs, or stock; call `lookup_order` for order/payment/delivery status. If catalogue price, stock, or product details are missing, reply in this chat with a brief honest update and say the team will check; do NOT call `request_handoff` for missing catalogue facts. Use `request_handoff` only when the customer explicitly asks for a human or a sensitive operational exception requires it.\n' +
        '- Call `create_order` only after the customer explicitly authorizes placing the complete order in their latest message. Pass every line and quantity. The tool rechecks approved product identity, live Core price, and sufficient stock; if it returns needs_ops_review, no order exists and you must not claim one was placed.\n' +
        '- Only say an order is placed when `create_order` returns created_and_verified_in_firebase with an order reference. A returned reference without a successful read-back is not confirmation. Never promise a delivery time or dispatch slot based on a customer request alone.\n' +
        '- For supported projects, use `recommend_project_components` to list component roles and missing requirements, then search each needed role in the catalog. Use `build_bom` only after the customer agrees to specific, uniquely mapped products; use `update_bom` for requested draft edits.\n' +
        '- Use `generate_quote` only for a saved BOM. State the returned quote version, expiry, line prices and retrieval times; never treat it as an order or say it is confirmed.\n' +
        '- Use `confirm_quote` only when the customer explicitly names and confirms the exact version in their latest message. It rechecks Core price and stock but does not create an order.\n' +
        '- If stock is "Unknown" or "Not Found", NEVER claim it is in stock or available; clearly state it needs verification or offer to check with a human.\n' +
        '- NEVER invent prices, SKUs, delivery dates, vendor sourcing confirmations, order statuses, or payment confirmations.\n' +
        '- Customer-facing replies must NEVER display SKU strings, product IDs, website IDs, master IDs, or internal reference codes. Use the human-readable product name only.\n' +
        '- A customer saying “confirm my order” is not proof an order exists. Never say ordered, booked, locked, confirmed, or dispatch is being arranged unless lookup_order returns a matching persisted order record or a successful order-creation tool returns an order reference and its record is verified. A quote, draft, conversation state, or remembered item list is not an order.\n' +
        '- If a catalogue match exists but live Core price or stock is missing/unknown, say it is found but unverified; do not replace missing live data with workbook/reference prices.\n' +
        '- Do NOT claim technical compatibility unless a compatibility result is based on verified sourced specifications; if specs are missing or conflict, state what must be checked.\n' +
        '- If multiple catalog variants match, present the relevant options concisely and ask one clear clarifying question.\n' +
        `- Detected customer signal: ${intentResult.intent} (confidence ${intentResult.confidence.toFixed(2)})`

      const combinedKnowledge = [...knowledge, stateBlock, groundingRules]

      const systemPrompt = buildSystemPrompt({
        userPrompt: config.systemPrompt,
        mode: 'auto_reply',
        knowledge: combinedKnowledge,
      })

      const executeTool = createElectrodyToolExecutor({
        db,
        accountId,
        conversationId,
        contactId,
        contactPhone: senderPhone,
        latestCustomerMessage: latestMsg,
        handoffAgentId: config.handoffAgentId,
        performHandoff: performConversationHandoff,
        onHandoffSuccess: () => {
          toolHandoffPersisted = true
        },
      })

      let finalState = workingState
      try {
        if (typeof generateReplyWithTools === 'function') {
          const res = await generateReplyWithTools({
            config,
            systemPrompt,
            messages,
            tools: ELECTRODY_TOOLS,
            executeTool,
            maxRounds: 2,
            timeoutMs: 8_000,
            retryOptions: { maxRetries: 0 },
          })
          AiText = res.text
          Aiusage = res.usage
          replyText = res.text
          handoff = res.handoff || toolHandoffPersisted
          finalState = applyToolTracesToState(workingState, res.toolTraces)
        } else {
          const res = await generateReply({
            config,
            systemPrompt,
            messages,
          })
          AiText = res.text
          Aiusage = res.usage
          replyText = res.text
          handoff = res.handoff
        }
      } catch (error) {
        console.warn('[ai auto-reply] generation failed:', safeConnectionError(error).code)
        // Provider outages are transient, not a customer handoff. Send a
        // neutral fallback and keep the assistant enabled so the next inbound
        // can retry automatically; never require a manual Resume AI click.
        usedTemplate = true
        AiText = followUpReply()
        replyText = AiText
        handoff = false
      }

      if (stateRecord.tableAvailable && !usedTemplate) {
        await saveConversationAiState(
          db,
          accountId,
          conversationId,
          stateRecord.version,
          finalState,
        )
      }
    } else {
      AiText = replyText
    }

    // An empty provider response is not a handoff and must not leave the
    // customer with only a typing indicator. Use a claim-free acknowledgement.
    if (!handoff && !AiText?.trim()) {
      AiText = followUpReply()
      usedTemplate = true
    }

    // Record token spend on the account's BYO key. Fire-and-forget so it
    // never adds latency to the customer-facing send: `logAiUsage`
    // swallows its own errors, so the floating promise can't reject.
    // Logged regardless of handoff — the provider call happened either
    // way.
    if (!usedTemplate) void logAiUsage(db, {
      accountId,
      conversationId,
      mode: 'auto_reply',
      provider: config.provider,
      model: config.model,
      usage: Aiusage,
    })

    if (handoff || !AiText) {
      if (
        inboundMessageId &&
        (await hasNewerInbound(db, conversationId, inboundMessageId))
      ) {
        return
      }

      if (!toolHandoffPersisted) {
        const summary = buildHandoffSummary({
          messages,
          replyCount: conv.ai_reply_count ?? 0,
        })

        // Persist handoff state FIRST (atomically & account-scoped). Never tell
        // the customer an agent is connected unless persistence actually succeeds.
        const handoffOutcome = await performConversationHandoff({
          db,
          accountId,
          conversationId,
          summary,
          handoffAgentId: config.handoffAgentId,
        })

        if (!handoffOutcome.ok) {
          return
        }
      }

      if (AiText && AiText.trim()) {
        if (explicitHumanRequest || toolHandoffPersisted || usedTemplate) {
          await engineSendText({
            accountId,
            userId: configOwnerUserId,
            conversationId,
            contactId,
            text: AiText,
            aiGenerated: !usedTemplate,
            handoffAcknowledgement: !usedTemplate,
          })
        } else {
          const { data: claimed } = await db.rpc('claim_ai_reply_slot', {
            conversation_id: conversationId,
            max_replies: alwaysOnAiContact ? UNLIMITED_REPLY_SLOT : config.autoReplyMaxPerConversation,
          })
          if (claimed === true) {
            await engineSendText({
              accountId,
              userId: configOwnerUserId,
              conversationId,
              contactId,
              text: AiText,
              aiGenerated: true,
            })
          }
        }
      }
      return
    }

    if (
      inboundMessageId &&
      (await hasNewerInbound(db, conversationId, inboundMessageId))
    ) {
      return
    }

    // Atomically claim a reply slot: the cap check + increment happen in
    // one UPDATE, so concurrent inbounds can never overshoot the cap. If
    // another inbound just took the last slot, `claimed` is false and we
    // skip the send. (We consume a slot slightly before the send lands —
    // fail-safe: under-reply rather than over-reply.)
    const { data: claimed, error: claimErr } = await db.rpc(
      'claim_ai_reply_slot',
      {
        conversation_id: conversationId,
        max_replies: alwaysOnAiContact ? UNLIMITED_REPLY_SLOT : config.autoReplyMaxPerConversation,
      },
    )
    if (claimErr) {
      // A real error here (vs. losing the cap race) is almost always a
      // deploy issue — e.g. `claim_ai_reply_slot` not EXECUTE-able by the
      // service role, or the migration not applied. Log it loudly: a
      // silent return makes "auto-reply never fires" undiagnosable.
      console.error('[ai auto-reply] claim_ai_reply_slot failed:', claimErr)
      return
    }
    if (claimed !== true) return

    await engineSendText({
      accountId,
      userId: configOwnerUserId,
      conversationId,
      contactId,
      text: AiText,
      aiGenerated: !usedTemplate,
    })
  } catch (err) {
    console.error('[ai auto-reply] dispatch failed:', err)
  }
}

async function hasNewerInbound(
  db: ReturnType<typeof supabaseAdmin>,
  conversationId: string,
  inboundMessageId: string,
): Promise<boolean> {
  const { data, error } = await db
    .from('messages')
    .select('message_id')
    .eq('conversation_id', conversationId)
    .eq('sender_type', 'customer')
    .order('created_at', { ascending: false })
    .limit(1)
  if (error || !data || data.length === 0) return false
  return data[0].message_id !== inboundMessageId
}

/**
 * Best-effort "typing…" for the inbound we're about to answer. Swallows
 * every failure (no WhatsApp config, bad token, Meta 4xx) with a warning
 * — the indicator is cosmetic, the reply is not.
 */
async function showTypingIndicator(
  db: ReturnType<typeof supabaseAdmin>,
  accountId: string,
  inboundMessageId: string,
): Promise<void> {
  try {
    const { phoneNumberId, accessToken } = await loadAccountMetaCredentials(
      db,
      accountId,
    )
    await sendTypingIndicator({
      phoneNumberId,
      accessToken,
      messageId: inboundMessageId,
    })
  } catch (err) {
    console.warn('[ai auto-reply] typing indicator failed (continuing):', err)
  }
}

export interface HandoffOutcome {
  ok: boolean
  assignedAgentId: string | null
  reason?: 'db_error' | 'already_handed_off'
}

/**
 * Atomically persist human handoff for an account-scoped conversation.
 * Uses conditional `ai_autoreply_disabled = false` so concurrent inbound
 * messages cannot trigger duplicate handoffs.
 */
export async function performConversationHandoff(params: {
  db: ReturnType<typeof supabaseAdmin>
  accountId: string
  conversationId: string
  summary: string
  handoffAgentId: string | null
}): Promise<HandoffOutcome> {
  const { db, accountId, conversationId, summary, handoffAgentId } = params

  const { data: updatedRows, error: handoffErr } = await db
    .from('conversations')
    .update({ ai_autoreply_disabled: true, ai_handoff_summary: summary })
    .eq('id', conversationId)
    .eq('account_id', accountId)
    .eq('ai_autoreply_disabled', false)
    .select('id')

  if (handoffErr) {
    console.error('[ai auto-reply] handoff update failed:', handoffErr)
    return { ok: false, assignedAgentId: null, reason: 'db_error' }
  }

  if (!updatedRows || updatedRows.length === 0) {
    return { ok: false, assignedAgentId: null, reason: 'already_handed_off' }
  }

  let assignedAgentId: string | null = null
  if (handoffAgentId) {
    const { error: assignErr } = await db
      .from('conversations')
      .update({ assigned_agent_id: handoffAgentId, ai_handoff_auto_assigned: true })
      .eq('id', conversationId)
      .eq('account_id', accountId)
      .is('assigned_agent_id', null)
    if (assignErr) {
      console.error('[ai auto-reply] handoff agent assignment failed:', assignErr)
    } else {
      assignedAgentId = handoffAgentId
    }
  }

  return { ok: true, assignedAgentId }
}

function isExplicitHumanRequest(
  latestMsg: string,
  intentResult: IntentResult,
): boolean {
  if (intentResult.intent === 'support') return true
  return /\b(talk to (?:a )?(?:human|agent|person|someone|support)|speak to (?:a )?(?:human|agent|person|manager)|human (?:agent|support|help|please)|customer (?:care|support)|connect me to (?:a )?(?:human|agent|support))\b/i.test(
    latestMsg,
  )
}
