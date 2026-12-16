import type { SupabaseClient } from '@supabase/supabase-js'
import { SEARCH_CATALOG_TOOL_DEF, executeSearchCatalog } from './search-catalog'
import { createCatalogSearchSession } from '@/lib/catalog/search'
import { LOOKUP_ORDER_TOOL_DEF, executeLookupOrder } from './lookup-order'
import { CREATE_ORDER_TOOL_DEF, executeCreateOrder } from './create-order'
import { REQUEST_HANDOFF_TOOL_DEF, executeRequestHandoff } from './request-handoff'
import { BUILD_BOM_TOOL_DEF, executeBuildBom } from './build-bom'
import { GENERATE_QUOTE_TOOL_DEF, executeGenerateQuote } from './generate-quote'
import { RECOMMEND_PROJECT_TOOL_DEF, executeProjectRecommendation } from './recommend-project'
import { UPDATE_BOM_TOOL_DEF, executeUpdateBom } from './update-bom'
import { CONFIRM_QUOTE_TOOL_DEF, executeConfirmQuote } from './confirm-quote'
import type { ToolDefinition, ToolExecutor } from './types'

export const ELECTRODY_TOOLS: ToolDefinition[] = [
  SEARCH_CATALOG_TOOL_DEF,
  LOOKUP_ORDER_TOOL_DEF,
  CREATE_ORDER_TOOL_DEF,
  REQUEST_HANDOFF_TOOL_DEF,
  BUILD_BOM_TOOL_DEF,
  GENERATE_QUOTE_TOOL_DEF,
  RECOMMEND_PROJECT_TOOL_DEF,
  UPDATE_BOM_TOOL_DEF,
  CONFIRM_QUOTE_TOOL_DEF,
]

export interface ElectrodyToolContext {
  db: SupabaseClient
  accountId: string
  conversationId: string
  contactId: string
  contactPhone?: string | null
  latestCustomerMessage?: string
  handoffAgentId: string | null
  performHandoff: (params: {
    db: SupabaseClient
    accountId: string
    conversationId: string
    summary: string
    handoffAgentId: string | null
  }) => Promise<{ ok: boolean; assignedAgentId: string | null; reason?: string }>
  onHandoffSuccess?: (assignedAgentId: string | null) => void
}

export function createElectrodyToolExecutor(ctx: ElectrodyToolContext): ToolExecutor {
  const searchSession = createCatalogSearchSession()
  return async (name: string, args: Record<string, unknown>) => {
    switch (name) {
      case 'search_catalog':
        return executeSearchCatalog(args, { db: ctx.db, accountId: ctx.accountId, searchSession })
      case 'lookup_order':
        return executeLookupOrder(
          {
            db: ctx.db,
            accountId: ctx.accountId,
            contactId: ctx.contactId,
            contactPhone: ctx.contactPhone,
          },
          args,
        )
      case 'create_order':
        return executeCreateOrder(args, {
          db: ctx.db,
          accountId: ctx.accountId,
          contactId: ctx.contactId,
          contactPhone: ctx.contactPhone,
          latestCustomerMessage: ctx.latestCustomerMessage || '',
        })
      case 'build_bom':
        return executeBuildBom(args, { db: ctx.db, accountId: ctx.accountId, conversationId: ctx.conversationId })
      case 'generate_quote':
        return executeGenerateQuote(args, { db: ctx.db, accountId: ctx.accountId, conversationId: ctx.conversationId })
      case 'confirm_quote':
        return executeConfirmQuote(args, { db: ctx.db, accountId: ctx.accountId, conversationId: ctx.conversationId, latestCustomerMessage: ctx.latestCustomerMessage || '' })
      case 'recommend_project_components':
        return executeProjectRecommendation(args)
      case 'update_bom':
        return executeUpdateBom(args, { db: ctx.db, accountId: ctx.accountId, conversationId: ctx.conversationId })
      case 'request_handoff': {
        const res = await executeRequestHandoff(
          {
            db: ctx.db,
            accountId: ctx.accountId,
            conversationId: ctx.conversationId,
            handoffAgentId: ctx.handoffAgentId,
            performHandoff: ctx.performHandoff,
          },
          args,
        )
        if (res.ok && res.data?.handedOff === true) {
          ctx.onHandoffSuccess?.((res.data.assignedAgentId as string | null) ?? null)
        }
        return res
      }
      default:
        return { ok: false, error: `Unknown tool: ${name}` }
    }
  }
}
