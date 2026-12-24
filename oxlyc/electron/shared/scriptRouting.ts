import { z } from 'zod'
import { videoScene } from './drama/sceneCanvasLinks'

/** The renderer reserves exact destinations for the current user turn. This
 * can restrict a reviewed write, never grant one. No screenplay or prompt text. */
export const scriptRoutingSchema = z.object({
  kind: z.enum(['video', 'image']),
  targets: z.array(z.object({
    code: z.string().regex(/^\d{1,5}-\d{1,5}[A-Z]?$/u),
    id: z.string().trim().min(1).max(200),
  }).strict()).min(1),
}).strict()
export type ScriptRouting = z.infer<typeof scriptRoutingSchema>

type Item = { kind?: string; title?: string; key?: string; blockingForVideoNodeId?: string; blocking?: unknown }

/** All agents use the same destination check. Skill output is opaque to it. */
export function routeScriptDrafts(route: ScriptRouting, method: string, params: Record<string, unknown>) {
  if (method === 'canvas.addNodes' && Array.isArray(params.nodes) &&
    params.nodes.some(node => node?.kind === route.kind)) {
    throw new Error('本次剧本已分场，请用 oxlyc_scene_canvas 的 place 将草稿分别放进对应场次。')
  }
  if (method !== 'canvas.scene') return
  const request = params.request as { action?: string; scene?: string; drafts?: Item[] } | undefined
  if (request?.action !== 'place') return
  const match = route.targets.find(row => row.id === request.scene || row.code === request.scene)
  if (!match) throw new Error('该画布不在本次剧本的场次内，请使用已分配的场号或画布 ID。')
  for (const draft of Array.isArray(request.drafts) ? request.drafts : []) {
    if (draft?.blockingForVideoNodeId || draft?.blocking) continue
    if ((draft?.kind ?? 'video') !== route.kind) throw new Error('本次剧本请按已分配的节点类型提交草稿。')
    const code = videoScene({ kind: 'video', title: draft?.title })
    const keyScene = typeof draft?.key === 'string' && /^(?:script|storyboard):(\d+-\d+[A-Z]?):/u.exec(draft.key)?.[1]
    if (code && code.includes('-') && code !== match.code || keyScene && keyScene !== match.code)
      throw new Error('镜头场号与本次剧本的目标场次不一致，请按场号分开提交。')
  }
  // Resolve using the reserved ID even if the user renames the scene during writing.
  params.request = { ...request, scene: match.id }
}
