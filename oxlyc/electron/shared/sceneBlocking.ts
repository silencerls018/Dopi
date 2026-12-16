export const blockingPhases = ['A', 'B', 'transition', 'reverse', 'A-script', 'B-script'] as const
export type BlockingPhase = typeof blockingPhases[number]
export type BlockingShotPosition = { start: string; end?: string }
export type BlockingStartChoice = 'A' | 'B' | 'script' | 'none' | { fromShotId: string }
export type BlockingEndChoice = 'A' | 'B' | 'script' | 'start' | 'none'
export type BlockingShotEndpoints = { start?: BlockingStartChoice; end?: BlockingEndChoice }
export type BlockingEndpointPatch = { start?: BlockingStartChoice | null; end?: BlockingEndChoice | null }
export type BlockingActor = { id: string; name: string; x: number; y: number; facing: number }
export type BlockingAnchor = { label: string; x: number; y: number }
export type BlockingImage = { mediaKey: string; name: string; url: string; syncToCanvas?: boolean; referenceImageKey?: string }
export type BlockingScriptSource = { revision: string; sourceKey?: string; sourceCanvasId?: string; sourceNodeId?: string }
export type BlockingFrame = {
  prompt: string
  promptOrigin?: 'local'
  description: string
  actors: BlockingActor[]
  anchors: BlockingAnchor[]
  image?: BlockingImage
}
export type SceneBlockingRecord = {
  sceneId: string
  canvasId?: string
  revision: number
  source?: BlockingScriptSource
  movement: string
  A: BlockingFrame
  B: BlockingFrame
  bindings: Record<string, BlockingPhase>
  shotPositions?: Record<string, BlockingShotPosition>
  shotEndpoints?: Record<string, BlockingShotEndpoints>
}
export type SceneBlockingLookup = { projectId: string; sceneId?: string; canvasId?: string }
/** Identifies generated scene templates archived by earlier versions, excluding authored prompts. */
export function isLocalBlockingTemplate(frame?: BlockingFrame) {
  return frame?.promptOrigin === 'local' && /^单幅场次站位图[，,]/u.test(frame.prompt) &&
    /带朝向的(?:人形)?色块|角色色表（只画该时刻在场者）|仅标出本场实际入画的人物/u.test(frame.prompt)
}
/** Earliest writer saved one revision for preparation and one for the adopted image. */
export function mayHaveMissedLocalMovement(record?: SceneBlockingRecord | null): boolean {
  if (!record?.source || record.movement || record.revision !== (record.A.image ? 2 : 1)) return false
  const { A, B } = record
  return isLocalBlockingTemplate(A) && !A.actors.length && !A.anchors.length && !B.promptOrigin && !B.image &&
    !B.prompt && !B.description && !B.actors.length && !B.anchors.length && !Object.keys(record.bindings).length && !record.shotPositions && !record.shotEndpoints &&
    A.prompt.includes('简化地面轮廓与真实场景地标，以带朝向的人形色块和姓名标注人物。画外声音留在画外。') &&
    A.prompt.endsWith('\n开场关系：' + A.description + '\n只画动作发生前的一个瞬间。剧本没有指定的方位作为建议站位，保持人物与地标易于辨认。')
}
export type SceneBlockingSnapshot = {
  sceneId: string | null; record: SceneBlockingRecord | null; readyA: boolean; readyB: boolean
  canvasId?: string; canvasUnlinked?: boolean
  sourceIssue?: string; currentSourceRevision?: string; colors?: Record<string, string>
}
export const SHOT_REFERENCE_BATCH_SIZE = 24
export type ShotReferenceBatch = {
  projectId: string
  canvases: { canvasId: string; knownVersion?: string }[]
}
/** Only omit the snapshot when its complete projection matches the caller's copy. */
export type ShotReferenceResult = { canvasId: string } & (
  | { version: string; snapshot?: SceneBlockingSnapshot }
  | { error: string }
)
export type BlockingFramePatch = Partial<Omit<BlockingFrame, 'image'>>
export type SceneBlockingPatch = {
  canvasId?: string
  source?: BlockingScriptSource | null
  movement?: string
  A?: BlockingFramePatch
  B?: BlockingFramePatch
  /** Merge by stable shot key. null removes one binding. */
  bindings?: Record<string, BlockingPhase | null>
  shotPositions?: Record<string, BlockingShotPosition | null>
  /** Merge per shot and per endpoint in a single revision. null clears one endpoint or the entire shot. */
  shotEndpoints?: Record<string, BlockingEndpointPatch | null>
}
export type SceneBlockingSave = {
  projectId: string
  sceneId: string
  expectedRevision: number
  patch: SceneBlockingPatch
  images?: { A?: string; B?: string }
  syncToCanvas?: boolean
  referenceImageKey?: string
  expectedColors?: Record<string, string>
}
export type SceneBlockingAdopt = {
  projectId: string; canvasId: string; sceneId: string; slot: 'A' | 'B'; expectedRevision: number; url: string
  renderedLocalPrompt?: string
}
export type SceneBlockingBridge = {
  diagramUrls?(request: { projectId: string }): Promise<string[]>
  list(request: { projectId: string }): Promise<SceneBlockingSnapshot[]>
  inspect(request: SceneBlockingLookup): Promise<SceneBlockingSnapshot>
  inspectForShot?(request: SceneBlockingLookup): Promise<SceneBlockingSnapshot>
  /** null means there is no board in this project, even beyond this batch. */
  inspectForShots?(request: ShotReferenceBatch): Promise<ShotReferenceResult[] | null>
  inspectForEditor?(request: SceneBlockingLookup): Promise<SceneBlockingSnapshot>
  save(request: SceneBlockingSave): Promise<SceneBlockingSnapshot>
  adoptImage(request: SceneBlockingAdopt): Promise<SceneBlockingSnapshot>
  onChanged(listener: (change: SceneBlockingChange) => void): () => void
}
export type SceneBlockingChange = { projectId: string; sceneId: string; canvasId?: string; revision: number }

export function emptyBlockingFrame(): BlockingFrame {
  return { prompt: '', description: '', actors: [], anchors: [] }
}

/** A drawing made from a prompt alone can be captioned later without changing its layout. */
export function isFirstBlockingDescription(previous: BlockingFrame, next: BlockingFrame): boolean {
  return !!previous.image && previous.image.mediaKey === next.image?.mediaKey &&
    !previous.description.trim() && !!next.description.trim() &&
    !previous.actors.length && !next.actors.length && !previous.anchors.length && !next.anchors.length &&
    previous.prompt === next.prompt && previous.promptOrigin === next.promptOrigin
}

/** Stable across scenes, entry points and launches; names/wardrobe are not identity keys. */
export function blockingActorColor(id: string): string {
  let hash = 0x811c9dc5
  for (const char of id) hash = Math.imul(hash ^ char.codePointAt(0)!, 0x01000193)
  // Mix common adjacent numeric IDs before selecting a hue.
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  const hue = ((hash ^ (hash >>> 16)) >>> 0) % 3600 / 10
  return `hsl(${hue}, 70%, 46%)`
}

type Tone = { hue: number; light: number }
function asTone(color: string): Tone {
  const parts = color.match(/[\d.]+/g)!
  return { hue: Number(parts[0]), light: Number(parts[2]) }
}

function toneDistance(a: Tone, b: Tone): number {
  const gap = Math.abs(a.hue - b.hue)
  return Math.hypot(Math.min(gap, 360 - gap), (a.light - b.light) * 2)
}

/** Previously assigned colours always win. New identities use their preferred hue if there
 * is room, otherwise the most distinct available hue/lightness around it. Keep names visible
 * as a second identifier for crowded ensemble scenes. */
export function resolveBlockingColors(existing: Record<string, string>, ids: Iterable<string>): Record<string, string> {
  const colors = { ...existing }
  const tones = Object.values(colors).map(asTone)
  for (const id of [...new Set(ids)].sort()) {
    if (Object.prototype.hasOwnProperty.call(colors, id) || id in Object.prototype) continue
    const preferred = asTone(blockingActorColor(id))
    const distance = (tone: Tone) => tones.reduce((min, used) => Math.min(min, toneDistance(tone, used)), Infinity)
    let best = preferred
    let gap = distance(best)
    if (gap < 27) {
      for (const light of [46, 59, 34]) {
        for (let i = 0; i < 36; i++) {
          const candidate = { hue: Math.round(((preferred.hue + i * 10) % 360) * 10) / 10, light }
          const score = distance(candidate)
          if (score > gap) { gap = score; best = candidate }
        }
      }
    }
    tones.push(best)
    colors[id] = `hsl(${best.hue}, 70%, ${best.light}%)`
  }
  return colors
}
