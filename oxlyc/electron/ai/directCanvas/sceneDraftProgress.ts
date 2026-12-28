import type { CoreMessage } from 'ai'
import { SCENE_CANVAS_TOOL } from '../../shared/sceneCanvasTool'
import type { ScriptRouting } from '../../shared/scriptRouting'

type Row = Record<string, unknown>
const nonempty = (value: unknown): value is string => typeof value === 'string' && !!value.trim()
const contextTools = new Set(['oxlyc_canvas_directory', 'oxlyc_read_canvas', 'oxlyc_find_canvas_nodes',
  'oxlyc_read_chat_attachment', 'oxlyc_load_canvas_skill', 'oxlyc_video_asset_catalog',
  'oxlyc_count_prompt_characters', 'oxlyc_resolve_canvas_request', 'oxlyc_ask_user'])

/** Only a real draft added to a distinct project canvas counts. The model's
 * own scene count, a list page or a replay of a draft key grant no extra work. */
export class SceneDraftProgress {
  private readonly targets = new Map<string, ScriptRouting['targets'][number]>()
  private readonly scenes = new Map<string, string>()
  private readonly drafts = new Map<string, string>()
  private lastProgress = 0
  private preamble?: number
  private previousEnd?: number

  constructor(private readonly route?: ScriptRouting) {
    for (const target of route?.targets ?? []) {
      this.targets.set(target.code, target)
      this.targets.set(target.id, target)
    }
  }

  allowsStep(step: number, limit: number) {
    // A real scene restarts the ordinary no-progress window. Headroom does
    // not accumulate when the model places several scenes in a single batch.
    return this.active && step - this.lastProgress < limit
  }

  private isDraft(params: Row) {
    return params.action === 'place' && nonempty(params.scene) && (!this.route || this.targets.has(params.scene)) &&
      (!params.nodeIds || Array.isArray(params.nodeIds) && !params.nodeIds.length) &&
      Array.isArray(params.drafts) && params.drafts.length > 0 && params.drafts.every(draft =>
        draft && (draft.kind ?? 'video') === (this.route?.kind ?? 'video') && !draft.blocking && !draft.blockingForVideoNodeId)
  }

  get active() { return this.scenes.size > 0 }

  isRelated(name: string, params?: Row) {
    if (contextTools.has(name)) return true
    if (!params) return false
    if (name === SCENE_CANVAS_TOOL) return params.action === 'list' || this.isDraft(params)
    const own = (id: unknown) => {
      const canvas = nonempty(id) && this.drafts.get(id)
      return !!canvas && (params.targetCanvasId === undefined || params.targetCanvasId === canvas)
    }
    if (name === 'oxlyc_set_node_prompt') return own(params.nodeId)
    if (name === 'oxlyc_connect_nodes') return Array.isArray(params.connections) && params.connections.length > 0 &&
      params.connections.every(link => own(link?.target))
    if (name === 'oxlyc_edit_canvas') return Array.isArray(params.operations) && params.operations.length > 0 &&
      params.operations.every(op => op?.type === 'update' ? own(op.nodeId)
        : op?.type === 'layout' && Array.isArray(op.nodeIds) && op.nodeIds.length > 0 && op.nodeIds.every(own))
    return false
  }

  observe(params: Row, result: Row, step: number) {
    const { scene, canvasId, createdNodeIds, placed } = result
    if (!this.isDraft(params) || !nonempty(params.scene) || !nonempty(canvasId) || !nonempty(scene) ||
        result.changed !== true || result.performed === false || result.error ||
        (result.status !== undefined && result.status !== 'applied') ||
        (result.verification !== undefined && result.verification !== 'matched') ||
        !Array.isArray(placed) || !Array.isArray(createdNodeIds) || !createdNodeIds.length ||
        !createdNodeIds.every(id => nonempty(id) && placed.includes(id))) return false
    // A reserved board may have been renamed. Without a reservation only
    // pre-existing boards count, so inventing more boards cannot fund a loop.
    const target = this.targets.get(params.scene)
    if (this.route ? target?.id !== canvasId
      : result.created !== false || params.scene !== scene && params.scene !== canvasId) return false
    for (const id of createdNodeIds) this.drafts.set(id, canvasId)
    if (this.scenes.has(canvasId)) return false
    this.scenes.set(canvasId, target?.code ?? scene)
    this.lastProgress = step + 1
    return true
  }

  preserveBatch() {
    this.preamble = undefined
    this.previousEnd = undefined
  }

  /** Preserve all shared instructions and unrelated calls, the previous
   * scene's complete exchanges, and the latest batch (appended by caller). */
  compact(messages: CoreMessage[]) {
    this.preamble ??= messages.length
    if (this.previousEnd !== undefined) messages.splice(this.preamble, this.previousEnd - this.preamble)
    this.previousEnd = messages.length
    return { scenesWithNewDrafts: [...this.scenes.values()], count: this.scenes.size }
  }
}
