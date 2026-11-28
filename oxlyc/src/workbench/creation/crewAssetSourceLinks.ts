import { isJsonRecord, parseEmbeddedJson } from './embeddedJson'

export type CrewAssetSourceScope = { rootTaskId: string; contextCuts: Record<string, string[]> }

/** Use the declared root and its formal cut mapping, never names or scene similarity. */
export function crewAssetSourceScope(
  taskBody: string | undefined,
  activity: readonly { id: string; fromRoleId: string; content: string }[],
): CrewAssetSourceScope {
  const rootTaskId = taskBody?.match(/^root_task_id:\s*(\S+)\s*$/m)?.[1] ?? ''
  const contextCuts: Record<string, string[]> = {}
  if (!rootTaskId) return { rootTaskId, contextCuts }
  const roots = activity.filter(event => event.id.split(':', 1)[0] === rootTaskId && event.fromRoleId === 'film-director')
  for (const plan of roots.flatMap(event => parseEmbeddedJson(event.content))) {
    if (!isJsonRecord(plan) || plan.schema !== 'director-plan/v1' || !isJsonRecord(plan.brief)) continue
    const template = plan.brief.prompt_template
    if (!isJsonRecord(template) || !Array.isArray(template.contexts)) continue
    for (const context of template.contexts) {
      if (!isJsonRecord(context) || typeof context.context_id !== 'string' || !Array.isArray(context.cut_ids)) continue
      if (context.cut_ids.every((id): id is string => typeof id === 'string' && !!id.trim())) {
        contextCuts[context.context_id] = [...new Set(context.cut_ids)]
      }
    }
  }
  return { rootTaskId, contextCuts }
}
