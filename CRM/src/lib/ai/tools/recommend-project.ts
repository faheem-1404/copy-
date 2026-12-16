import { getProjectPlan } from '../project-engine'
import type { ToolDefinition, ToolExecutionResult } from './types'

export const RECOMMEND_PROJECT_TOOL_DEF: ToolDefinition = {
  name: 'recommend_project_components',
  description: 'Return an evidence-conscious electronics project bill-of-functions. Then search the catalog for each required role before recommending products. Ask for missing specs and never invent compatibility.',
  parameters: {
    type: 'object',
    properties: {
      project: { type: 'string', enum: ['smart_irrigation', 'obstacle_robot', 'weather_station', 'home_automation', 'smart_dustbin', 'raspberry_pi_vision', 'wireless_sensor_network', 'plant_monitoring'] },
    },
    required: ['project'],
    additionalProperties: false,
  },
}

export function executeProjectRecommendation(args: Record<string, unknown>): ToolExecutionResult {
  const plan = getProjectPlan(String(args.project || ''))
  if (!plan) return { ok: false, error: 'Choose a supported project type or ask a human for a custom design.' }
  return {
    ok: true,
    data: {
      status: 'requirements_plan',
      ...plan,
      instruction: 'Search the live identity catalog for each required role. Report only catalog matches, label review-required identities, and run compatibility checks only when verified device specifications are available. No price or stock is asserted by this planning result.',
    },
  }
}
