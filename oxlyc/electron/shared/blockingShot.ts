import { numberedShot, sameScene, compatibleScenes, parseBlockingShotNumberKey, blockingShotSequence, type ShotNode } from './blockingShotOrder'
export { blockingShotNumberKey, parseBlockingShotNumberKey } from './blockingShotOrder'

import { videoAssetReferenceRange, videoAssetSectionHeader } from './assetReferenceName'
import { isBoundShotBlockingImage } from './shotBlockingLinks'
import { isOrdinaryImageEdge, shotDiagramSources, type ShotDiagramEdge, type ShotDiagramNode } from './shotBlockingAssetEdges'
import { explicitShotDiagramReferences } from './shotBlockingMentions'
import { conditionalDiagramInstruction, shotDiagramBan, shotDiagramMarkerInstruction } from './shotDiagramInstruction'
import { createPromptMediaIndex, promptMediaEdgeInputs } from './promptMediaEdges'
import { blockingNodeActionText, readBlockingNodeExcerpt } from './blockingNodeExcerpt'
import { blockingExcerptPositions } from './blockingExcerptPositions'
import { blockingTimedEnding } from './blockingTimedEnding'
import { videoScene } from './drama/sceneCanvasLinks'
import type { BlockingEndChoice, BlockingFrame, BlockingPhase, BlockingShotEndpoints, BlockingStartChoice, SceneBlockingSnapshot } from './sceneBlocking'

export const sceneBlockingCueKey = 'scene-default'

const shotAlias = {
  number: numberedShot,
  title: (shot: ShotNode) => shot.title?.trim(),
  draft: (shot: ShotNode) => shot.meta?.sceneDraftKey,
}

/** Only compare shots sharing an alias. Keep each alias type separate and exclude
 * the whole take family, including older cyclic or partially linked drafts. */
function createShotKeyLookup(sceneNodes: readonly ShotNode[], sceneId?: string, single = false) {
  const byId = new Map(sceneNodes.map(n => [n.id, n]))
  const same = new Map<ShotNode, boolean>()
  function matches(shot: ShotNode) {
    if (single) return sameScene(shot, sceneId)
    const cached = same.get(shot)
    if (cached !== undefined) return cached
    const value = sameScene(shot, sceneId)
    same.set(shot, value)
    return value
  }
  const families = new Map<ShotNode, { family: ShotNode[]; ids: Set<string> }>()
  const chain = (shot: ShotNode) => {
    const cached = families.get(shot)
    if (cached) return cached
    const family = [shot]
    const seen = new Set([shot.id])
    let current = shot
    for (;;) {
      const id = current.regeneratedFrom || current.derivedFrom || current.meta?.sceneBlockingShotKey
      const parent = typeof id === 'string' ? byId.get(id) : undefined
      if (!parent || seen.has(parent.id) || (parent.kind && shot.kind && parent.kind !== shot.kind) || !matches(parent)) break
      family.push(parent); seen.add(parent.id); current = parent
    }
    const result = { family, ids: seen }
    if (!single) families.set(shot, result)
    return result
  }
  const numbers = new Map<ShotNode, string>()
  const aliases = new Map<string, ShotNode[]>()
  function claim(field: keyof typeof shotAlias, value: unknown, shot: ShotNode) {
    if (!value || typeof value !== 'string') return
    const key = field + value
    const list = aliases.get(key)
    if (list) list.push(shot)
    else aliases.set(key, [shot])
  }
  const eligible = (n: ShotNode) => !n.meta?.projectReferenceProxy && !n.meta?.classificationMirrorOf && matches(n)
  if (!single) for (const shot of sceneNodes) {
    if (!eligible(shot)) continue
    const number = numberedShot(shot)
    numbers.set(shot, number)
    claim('number', number, shot)
    claim('title', shotAlias.title(shot), shot)
    claim('draft', shotAlias.draft(shot), shot)
  }
  // A long chain of retries can all claim the same title and number. Check the
  // competing claims once for that family, not once for each of its ancestors.
  const owners = new Map<ShotNode[], { ancestor: string; kind?: string }>()
  return (node: ShotNode): string[] => {
    if (!eligible(node)) return []
    const { family, ids } = chain(node)
    const ancestor = family[family.length - 1].id
    const sameKind = (other: ShotNode) => !other.kind || !node.kind || other.kind === node.kind
    // Isolated submissions and legacy callers only need one shot. Don't build
    // alias indexes for the entire canvas each time they ask for a single key.
    const peers = single ? sceneNodes.filter(other => sameKind(other) && eligible(other) && !chain(other).ids.has(ancestor)) : undefined
    const unique = (field: keyof typeof shotAlias, value: string) => {
      if (peers) return !peers.some(other => shotAlias[field](other) === value)
      const others = aliases.get(field + value)
      if (!others) return true
      const owner = owners.get(others)
      if (owner && owner.ancestor === ancestor && owner.kind === node.kind) return true
      if (others.some(other => sameKind(other) && !chain(other).ids.has(ancestor))) return false
      if (others.length > 1) owners.set(others, { ancestor, kind: node.kind })
      return true
    }
    const keys = new Set(ids)
    for (const shot of family) {
      const draft = shot.meta?.sceneDraftKey
      if (typeof draft === 'string' && draft && unique('draft', draft)) keys.add(draft)
      const link = shot.meta?.sceneBlockingShotKey
      if (typeof link === 'string' && link && (!byId.has(link) || ids.has(link))) keys.add(link)
      const number = numbers.get(shot) ?? numberedShot(shot)
      if (number && unique('number', number)) keys.add(number)
      const title = shot.title?.trim()
      if (title && title !== sceneBlockingCueKey && !parseBlockingShotNumberKey(title) && unique('title', title)) keys.add(title)
    }
    return [...keys]
  }
}

/** Prefer an addressed node. A number or title can stand in only when unique among the scene's shots. */
export function blockingShotKeys(node: ShotNode, sceneNodes: readonly ShotNode[], sceneId?: string): string[] {
  return createShotKeyLookup(sceneNodes, sceneId, true)(node)
}

const statedLocation = /^(?:(?:仍然|依旧|还|正|仍|则|也|都)\s*)?(?:位于|身处|(?:站|坐|蹲|跪|躺|趴|倚|靠|立|停|留|贴|守)(?:在|于)|在(?!看|望|注视|说|听|找|做)(?=.*(?:[侧边旁端内外前后上下间区处]|中央|门口|入口|出口))|(?:(?:is|stands?|sits?|lies|kneels?|rests?)\s+)?(?:at|on|in|near|beside|behind|by|inside|outside|opposite)\b)/u
const statedFacing = /面向|面朝|面对|朝向|背对|背朝|正面相对|\b(?:faces?|facing)\b/u
const layoutClauseBreak = new RegExp(String.raw`[:;。!?\r\n]|\.(?=\s|$)|,(?!\s*(?:${statedFacing.source}))`, 'u')

export function describeFrame(frame: BlockingFrame): string {
  const description = frame.description.trim()
  const clauses = description.normalize('NFKC').toLowerCase().split(layoutClauseBreak).map(clause => clause.trim())
  function statementsFor(label: string) {
    const name = label.trim().normalize('NFKC').toLowerCase()
    if (!name) return []
    const needsWordBoundary = /[\p{Script=Latin}\p{N}]$/u.test(name)
    return clauses.flatMap(clause => {
      if (!clause.startsWith(name)) return []
      const rest = clause.slice(name.length)
      return needsWordBoundary && /^[\p{Script=Latin}\p{N}]/u.test(rest) ? [] : [rest.trimStart()]
    })
  }
  const position = (x: number, y: number) =>
    (x < 35 ? '左侧' : x > 65 ? '右侧' : '中部') + (y < 35 ? '远区' : y > 65 ? '近区' : '中区')
  const directions = ['后方', '右后方', '右方', '右前方', '前方', '左前方', '左方', '左后方']
  const anchors = frame.anchors.filter(a => !statementsFor(a.label).some(text => statedLocation.test(text)))
  const actors = frame.actors.flatMap(a => {
    const statements = statementsFor(a.name)
    // Keep the author's physical relationships and supply only the details the board adds.
    const location = statements.some(text => statedLocation.test(text)) ? '' : '位于' + position(a.x, a.y)
    const describedFacing = statements.some(text => {
      const direction = statedFacing.exec(text)
      return direction && (direction.index === 0 || statedLocation.test(text))
    })
    const facing = describedFacing ? '' : '面向' + directions[Math.round(a.facing / 45) % 8]
    const details = [location, facing].filter(Boolean).join('，')
    return details ? [a.name + details] : []
  })
  return [description.replace(/[。；;]+$/u, ''), ...anchors.map(a => a.label + '位于' + position(a.x, a.y)), ...actors].filter(Boolean).join('；')
}

function positionCue(start: string, end = '', move = '', openEnded = false): string {
  const clean = (text: string) => text.trim().replace(/@\[(?:asset|node):[^\]\r\n]*\][ \t]*/gu, '')
    .replace(/@(?=[\p{L}\p{N}])/gu, '').replace(/\s*[\r\n]+\s*/gu, '；').replace(/[；;。.]+$/u, '')
  const first = clean(start)
  const last = clean(end)
  if (!first && !last) return ''
  const same = !last || first === last
  const position = !first ? '结束站位：' + last : openEnded && !last ? '开始站位：' + first : same ? '起止站位相同：' + first :
    '开始站位：' + first + (move.trim() ? '；走位：' + clean(move) : '') + '；结束站位：' + last
  return position + '。方位以场地为准，按本镜机位和出场时点拍摄，造型、服装和道具沿用本镜素材。'
}

/** A saved description or board is enough to describe the shot. Drawing the diagram is optional. */
function phaseLayout(snapshot: SceneBlockingSnapshot, phase: BlockingPhase) {
  const record = snapshot.record
  if (!snapshot.sceneId || !record || record.sceneId !== snapshot.sceneId || snapshot.sourceIssue) return
  if (phase === 'A' || phase === 'B') {
    const start = describeFrame(record[phase])
    return start ? { start, end: start } : undefined
  }
  if (phase === 'A-script' || phase === 'B-script') {
    const start = describeFrame(record[phase === 'A-script' ? 'A' : 'B'])
    return start ? { start, end: '' } : undefined
  }
  const a = describeFrame(record.A), b = describeFrame(record.B)
  if (!a || !b) return
  return phase === 'reverse' ? { start: b, end: a } : { start: a, end: b, move: record.movement }
}

export function blockingPhaseCue(snapshot: SceneBlockingSnapshot, phase: BlockingPhase): string {
  const layout = phaseLayout(snapshot, phase)
  return layout ? positionCue(layout.start, layout.end, layout.move, !layout.end) : ''
}

function phaseForUnboundShot(record: NonNullable<SceneBlockingSnapshot['record']>, node: {title?: string; prompt?: string}): BlockingPhase | undefined {
  const action = blockingNodeActionText(applyBlockingReference(node.prompt || '', ''))
  const cue = (node.title || '') + '\n' + action
  const phases = [...cue.matchAll(/(?:站位|调度)\s*[:：]?\s*([AB])\s*(?:→|->|到|至)\s*([AB])/giu)].map(([, from, to]): BlockingPhase => {
    const start = from.toUpperCase(), end = to.toUpperCase()
    return start === end ? (start === 'A' ? 'A' : 'B') : start === 'A' ? 'transition' : 'reverse'
  })
  const hints = [...cue.matchAll(/开场站位|起始站位|走位后站位|调度后站位|走位过程|调度过程|走位后回到开场站位/gu)]
    .map(([s]) => s.startsWith('走位后回到') ? 'reverse' : s.endsWith('过程') ? 'transition' : s.startsWith('走位后') || s.startsWith('调度后') ? 'B' : 'A')
  const explicit = new Set<BlockingPhase>([...phases, ...hints])
  if (explicit.size) return explicit.size === 1 ? [...explicit][0] : undefined
  const normalized = (s: string) => s.replace(/[\p{P}\s]/gu, '').toLowerCase()
  const text = normalized(cue)
  const found = (s: string) => normalized(s).length >= 6 && text.includes(normalized(s))
  if (found(record.movement)) return 'transition'
  const hasPosition = (s: string) => s.split(/建议站位：/u)[0].split(/[。；!！?\n]/u)
    .some(line => /站|坐|蹲|跪|门口|背靠|旁边|身边|左侧|右侧|面前|对面|抵达|走到|滑到|位于|在.{1,16}(?:前|后|旁|边|端|内|外|侧|中)|stands?|sits?|beside|behind|opposite|reaches?/iu.test(line) && found(line))
  const start = hasPosition(record.A.description)
  const end = hasPosition(record.B.description)
  return start === end ? undefined : start ? 'A' : 'B'
}

type PromptNode = Partial<ShotNode> & { prompt?: string }

const excerpts = new WeakMap<PromptNode, { prompt: string; text: string; signature: string }>()
function nodeScript(node: PromptNode) {
  const prompt = node.prompt ?? ''
  const cached = excerpts.get(node)
  if (cached && cached.prompt === prompt) return cached
  const text = readBlockingNodeExcerpt(prompt)
  const entry = { prompt, text, signature: text.normalize('NFKC').replace(/\s+/gu, '') }
  excerpts.set(node, entry)
  return entry
}

/** A shared full-scene excerpt cannot place one cut. Its own timed storyboard can still specify that cut. */
function nodePositions(node: PromptNode, matchingScripts: (signature: string) => readonly PromptNode[], sceneId?: string | null) {
  if (node.kind && node.kind !== 'video') return
  const script = nodeScript(node)
  const headings = script.text.split(/\r?\n/u).map(line => videoScene({ kind: 'video',
    title: line.replace(/^\s*#{1,6}\s*|[*_]/gu, '').normalize('NFKC') })).filter((v): v is string => !!v)
  const namedScene = videoScene({ kind: 'video', title: node.title })
  const expected = sceneId && /^(?:SC(?:ENE)?[ .:_-]*)?\d+(?:[-－]\d+)*$/iu.test(sceneId) ? sceneId : namedScene ?? headings[0]
  if (headings.some(id => !compatibleScenes(expected, id))) return
  const takeIds = [node.id, node.regeneratedFrom, node.meta?.sceneBlockingShotKey].filter((v): v is string => typeof v === 'string' && !!v)
  const duplicated = !!script.text && matchingScripts(script.signature).some(other => other !== node && (!node.id || other.id !== node.id) &&
    ![other.id, other.regeneratedFrom, other.meta?.sceneBlockingShotKey].some(id => typeof id === 'string' && takeIds.includes(id)))
  const spatial = script.text && !duplicated ? blockingExcerptPositions(script.text) : undefined
  const timed = blockingTimedEnding(blockingNodeActionText(node.prompt || ''), node.title)
  if (timed) return { start: spatial?.start, end: timed, endSource: 'timing' as const }
  return spatial ? { ...spatial, endSource: 'script' as const } : undefined
}

/** A pass owns one immutable set of peers. Parse excerpts and build continuity
 * order only if a binding actually requests a script or the previous cut. */
function createShotContext(peers: readonly PromptNode[], sceneId: string | null) {
  let scripts: Map<string, PromptNode[]> | undefined
  const matchingScripts = (signature: string) => {
    if (!scripts) {
      scripts = new Map()
      for (const other of peers) {
        if ((other.kind && other.kind !== 'video') || other.meta?.projectReferenceProxy ||
            other.meta?.classificationMirrorOf || !sameScene(other, sceneId || undefined)) continue
        const key = nodeScript(other).signature
        const list = scripts.get(key)
        if (list) list.push(other)
        else scripts.set(key, [other])
      }
    }
    return scripts.get(signature) ?? []
  }
  type NamedShot = ShotNode & PromptNode
  let shots: NamedShot[] | undefined
  const namedShots = () => shots ??= peers.filter((shot): shot is NamedShot => !!shot.id)
  let keys: ReturnType<typeof createShotKeyLookup> | undefined
  let order: Map<string, NamedShot | undefined> | undefined
  return {
    positions: (node: PromptNode) => nodePositions(node, matchingScripts, sceneId),
    keys(shot: ShotNode) {
      keys ??= createShotKeyLookup(namedShots(), sceneId ?? undefined)
      return keys(shot)
    },
    previous: (id: string) => {
      order ??= new Map(blockingShotSequence(namedShots(), sceneId).map(row => [row.shot.id, row.previous]))
      return order.get(id)
    },
  }
}
type ShotContext = ReturnType<typeof createShotContext>

type BaseShotUsage = {
  cue: string; source: 'shot' | 'script' | 'timing' | 'scene' | 'none'; phase?: BlockingPhase
  start?: string; end?: string; endSource?: 'script' | 'timing'; endPending?: boolean
}

function baseShotUsage(snapshot: SceneBlockingSnapshot, keys: readonly (string | undefined)[], node: PromptNode | undefined, context: ShotContext, mode: 'suggestions' | 'assigned' = 'suggestions'): BaseShotUsage {
  const none: BaseShotUsage = { source: 'none', cue: '' }
  const record = snapshot.record
  const local = () => node && context.positions(node)
  function fromPhase(phase: BlockingPhase, source: 'shot' | 'scene'): BaseShotUsage {
    const layout = phaseLayout(snapshot, phase)
    if (!layout) return { ...none, phase }
    const { start } = layout
    if (phase === 'A-script' || phase === 'B-script') {
      const inferred = local()
      return { source, phase, start, end: inferred?.end, endSource: inferred?.endSource, endPending: !inferred,
        cue: positionCue(start, inferred?.end, '', true) }
    }
    return { source, phase, start, end: layout.end, cue: positionCue(start, layout.end, layout.move) }
  }
  function assignment(key: string): BaseShotUsage | undefined {
    if (!record) return undefined
    const source = key === sceneBlockingCueKey ? 'scene' : 'shot'
    if (record.shotPositions && Object.prototype.hasOwnProperty.call(record.shotPositions, key)) {
      const { start, end } = record.shotPositions[key]
      return { source, start, end: end || start, cue: positionCue(start, end) }
    }
    return Object.prototype.hasOwnProperty.call(record.bindings, key) ? fromPhase(record.bindings[key], source) : undefined
  }
  for (const key of keys) {
    if (!key) continue
    const saved = assignment(key)
    if (saved !== undefined) return saved
  }
  if (mode === 'assigned') return assignment(sceneBlockingCueKey) ?? none
  const defaultPhase = record?.bindings[sceneBlockingCueKey]
  if (!record?.shotPositions?.[sceneBlockingCueKey] && (defaultPhase === 'A-script' || defaultPhase === 'B-script')) return fromPhase(defaultPhase, 'scene')
  const inferred = local()
  if (inferred) return { ...inferred, source: inferred.endSource, cue: positionCue(inferred.start ?? '', inferred.end) }
  if (!record) return none
  const sceneDefault = assignment(sceneBlockingCueKey)
  if (sceneDefault !== undefined) return sceneDefault
  if (keys[0] === sceneBlockingCueKey) return fromPhase(phaseLayout(snapshot, 'transition') ? 'transition' : 'A', 'scene')
  if (!record.movement.trim() && (!describeFrame(record.B) || describeFrame(record.A) === describeFrame(record.B))) return fromPhase('A', 'scene')
  const phase = node && phaseForUnboundShot(record, node)
  return phase ? fromPhase(phase, 'scene') : none
}

export type BlockingEndpointUsage = {
  text: string
  source: 'board' | 'previous' | 'start' | 'shot' | 'scene' | 'script' | 'timing' | 'none' | 'omitted'
  omitted?: boolean
  slot?: 'A' | 'B'
  fromShotId?: string
  unavailable?: boolean
  reason?: 'not-adjacent' | 'no-position'
}
export type BlockingShotUsage = BaseShotUsage & { endpoints: { start: BlockingEndpointUsage; end: BlockingEndpointUsage } }
const noEndpoint: BlockingEndpointUsage = { source: 'none', text: '' }

function baseEndpoint(base: BaseShotUsage, side: 'start' | 'end'): BlockingEndpointUsage {
  const text = base[side] ?? ''
  if (!text) return noEndpoint
  const phase = base.phase
  if (side === 'end' && base.endSource) return { text, source: base.endSource }
  if (phase) {
    const startsAtA = phase === 'A' || phase === 'A-script' || phase === 'transition'
    const endsAtA = phase === 'A' || phase === 'reverse'
    return { text, source: 'board', slot: (side === 'start' ? startsAtA : endsAtA) ? 'A' : 'B' }
  }
  return { text, source: side === 'start' && base.source === 'timing' ? 'script' : base.source }
}

function endpointChoices(snapshot: SceneBlockingSnapshot, keys: readonly (string | undefined)[]): BlockingShotEndpoints {
  const record = snapshot.record
  const pairs = record?.shotEndpoints
  const choices: BlockingShotEndpoints = {}
  if (pairs) for (const key of keys) {
    if (!key) continue
    if (Object.prototype.hasOwnProperty.call(pairs, key)) {
      choices.start ??= pairs[key].start
      choices.end ??= pairs[key].end
    }
    // An authored whole-shot choice on the real ID outranks an older reserved number or title.
    if (choices.start && choices.end || Object.prototype.hasOwnProperty.call(record.bindings, key) ||
      Object.prototype.hasOwnProperty.call(record.shotPositions ?? {}, key)) break
  }
  return choices
}

export function resolveBlockingShotUsage(snapshot: SceneBlockingSnapshot, keys: readonly (string | undefined)[], node?: PromptNode, peers: readonly PromptNode[] = [], mode: 'suggestions' | 'assigned' = 'suggestions'): BlockingShotUsage {
  return shotUsage(snapshot, keys, node, createShotContext(peers, snapshot.sceneId), mode)
}

function shotUsage(snapshot: SceneBlockingSnapshot, keys: readonly (string | undefined)[], node: PromptNode | undefined, context: ShotContext, mode: 'suggestions' | 'assigned'): BlockingShotUsage {
  const record = snapshot.record
  if (!keys.some(Boolean) || snapshot.sourceIssue || snapshot.canvasUnlinked || (record && record.sceneId !== snapshot.sceneId) ||
    (node && (node.meta?.projectReferenceProxy || node.meta?.classificationMirrorOf || !sameScene(node, snapshot.sceneId || undefined)))) {
    return { cue: '', source: 'none', endpoints: { start: noEndpoint, end: noEndpoint } }
  }
  const base = baseShotUsage(snapshot, keys, node, context, mode)
  const choices = endpointChoices(snapshot, keys)
  if (!choices.start && !choices.end) return { ...base, endpoints: { start: baseEndpoint(base, 'start'), end: baseEndpoint(base, 'end') } }

  function direct(choice: BlockingStartChoice | BlockingEndChoice | undefined, side: 'start' | 'end', shot: PromptNode | undefined, fallback: () => BaseShotUsage): BlockingEndpointUsage {
    if (choice === 'none') return { source: 'omitted', text: '', omitted: true }
    if (choice === 'A' || choice === 'B') {
      const text = record && (choice === 'A' || record.movement.trim()) ? describeFrame(record[choice]) : ''
      return { source: 'board', slot: choice, text, ...(!text && { unavailable: true, reason: 'no-position' as const }) }
    }
    if (choice === 'script') {
      const pos = shot && context.positions(shot)
      const text = pos?.[side] ?? ''
      return { source: side === 'end' && pos ? pos.endSource : 'script', text, ...(!text && { unavailable: true, reason: 'no-position' as const }) }
    }
    return baseEndpoint(fallback(), side)
  }

  function previousEnd(fromShotId: string): BlockingEndpointUsage {
    let current = node?.id
    let requested = fromShotId
    const seen = new Set<string>()
    // A held position can pass through any number of cuts. Follow only the explicitly requested, still-adjacent IDs.
    while (current && !seen.has(current)) {
      seen.add(current)
      const previous = context.previous(current)
      if (!previous || previous.id !== requested) break
      let keysForPrevious: string[] | undefined
      const previousKeys = () => keysForPrevious ??= context.keys(previous)
      const own = record?.shotEndpoints?.[previous.id]
      const pair = own?.end && (own.end !== 'start' || own.start) ? own : endpointChoices(snapshot, previousKeys())
      if (pair.end === 'start' && typeof pair.start === 'object') {
        current = previous.id
        requested = pair.start.fromShotId
        continue
      }
      const side = pair.end === 'start' ? 'start' : 'end'
      const position = direct(pair[side], side, previous, () => baseShotUsage(snapshot, previousKeys(), previous, context))
      return { ...position, source: 'previous', fromShotId, ...(!position.text && !position.omitted && { unavailable: true, reason: 'no-position' as const }) }
    }
    return { source: 'previous', fromShotId, text: '', unavailable: true, reason: 'not-adjacent' }
  }

  const start = typeof choices.start === 'object' ? previousEnd(choices.start.fromShotId) : direct(choices.start, 'start', node, () => base)
  const end: BlockingEndpointUsage = choices.end === 'start'
    ? { ...start, source: 'start', ...(!start.text && !start.omitted && { unavailable: true, reason: start.reason ?? 'no-position' }) }
    : direct(choices.end, 'end', node, () => base)
  return { start: start.text || undefined, end: end.text || undefined, endPending: !end.text && !end.omitted, source: 'shot', endpoints: { start, end },
    ...(end.source === 'script' || end.source === 'timing' ? { endSource: end.source } : {}),
    cue: positionCue(start.text, end.text, '', !end.text) }
}

export function resolveBlockingShot(snapshot: SceneBlockingSnapshot, keys: readonly (string | undefined)[], node?: PromptNode, peers: readonly PromptNode[] = []): string {
  return resolveBlockingShotUsage(snapshot, keys, node, peers).cue
}

/** Canvas nodes use explicitly assigned staging. Only a dedicated blocking drawing uses staging suggestions by default. */
export function canvasShotUsage(node: ShotDiagramNode, nodes: readonly ShotDiagramNode[], snapshot: SceneBlockingSnapshot) {
  const keys = snapshot.record ? blockingShotKeys(node, nodes, snapshot.sceneId ?? undefined) : [node.id]
  return resolveBlockingShotUsage(snapshot, keys, node, nodes, isBoundShotBlockingImage(node) ? 'suggestions' : 'assigned')
}

/** Reuse only within this snapshot. The next pass must see edits, retries and removals. */
export function createCanvasShotLookup(nodes: readonly ShotDiagramNode[], edges: readonly ShotDiagramEdge[], snapshot: SceneBlockingSnapshot) {
  const context = createShotContext(nodes, snapshot.sceneId)
  let hasReadyDiagram: ReturnType<typeof createDiagramLookup> | undefined
  return {
    usage(node: ShotDiagramNode) {
      const keys = snapshot.record ? context.keys(node) : [node.id]
      return shotUsage(snapshot, keys, node, context, isBoundShotBlockingImage(node) ? 'suggestions' : 'assigned')
    },
    hasReadyDiagram(node: ShotDiagramNode) {
      hasReadyDiagram ??= createDiagramLookup(nodes, edges)
      return hasReadyDiagram(node)
    },
  }
}

const referenceLabel = '本镜站位（自动同步）：'
const standaloneReferenceLabel = '本镜站位（场次引用）：'
const managedLine = /\r?\n[ \t]*本镜站位（(?:自动同步|场次引用)）：[^\r\n]*/gu

/** Use the per-shot drawing when this video's prompt pins its file or an incoming edge supplies it. */
export function hasReadyShotDiagramReference(video: ShotDiagramNode, nodes: readonly ShotDiagramNode[], edges: readonly ShotDiagramEdge[]) {
  return video.kind === 'video' && createDiagramLookup(nodes, edges)(video)
}

function createDiagramLookup(nodes: readonly ShotDiagramNode[], edges: readonly ShotDiagramEdge[]) {
  const drawings = nodes.filter(isBoundShotBlockingImage)
  if (!drawings.length) return () => false
  const sources = new Set(drawings.map(image => image.id))
  const incoming = new Map<string, ShotDiagramEdge[]>()
  for (const edge of edges) {
    if (!isOrdinaryImageEdge(edge) || !sources.has(edge.source)) continue
    const list = incoming.get(edge.target)
    if (list) list.push(edge)
    else incoming.set(edge.target, [edge])
  }
  let urls: Set<string> | undefined
  let media: ReturnType<typeof createPromptMediaIndex> | undefined
  return (video: ShotDiagramNode) => {
    if (video.kind !== 'video') return false
    if (video.prompt?.includes('@[asset:')) {
      urls ??= new Set(shotDiagramSources(drawings).sourcesByUrl.keys())
      if (explicitShotDiagramReferences(video.prompt, urls).length) return true
    }
    const connected = incoming.get(video.id)
    if (!connected) return false
    media ??= createPromptMediaIndex(nodes)
    return promptMediaEdgeInputs(video, nodes, connected, media).connectedDiagramUrls.length > 0
  }
}

/** The video editor and the submitted prompt must show the same instructions. */
export function blockingVideoCue(cue: string, assetText = '') {
  const text = cue.trim().replace(/\s*[\r\n]+\s*/gu, ' ')
  if (!text) return text
  const has = (note: string) => text.includes(note) || assetText.includes(note)
  const instruction = (has(shotDiagramBan) ? '' : conditionalDiagramInstruction) +
    (has(shotDiagramMarkerInstruction) ? '' : shotDiagramMarkerInstruction)
  return instruction ? text + (/[。！？.!?]$/u.test(text) ? '' : '。') + instruction : text
}

/** Replace only the app-owned line at the end of the asset section. Preserve all authored sections and mentions. */
export function applyBlockingReference(prompt: string, cue: string): string {
  if (!prompt.trim()) return prompt
  const eol = prompt.includes('\r\n') ? '\r\n' : '\n'
  const text = cue.trim().replace(/\s*[\r\n]+\s*/gu, ' ')
  const range = videoAssetReferenceRange(prompt)
  if (!range) return text ? prompt + eol + eol + '[素材引用]' + eol + standaloneReferenceLabel + blockingVideoCue(text) : prompt
  const start = prompt[range.start - 1] === '\r' ? range.start - 1 : range.start
  const original = prompt.slice(start, range.end)
  const clean = original.replace(managedLine, '')
  const header = videoAssetSectionHeader.exec(prompt)!
  if (!text && clean === original) return prompt
  const createdHere = original.includes(eol + standaloneReferenceLabel)
  if (!text && createdHere && !clean.trim() && range.end === prompt.length && header[0] === '[素材引用]' + (eol === '\r\n' ? '\r' : '')) {
    const prefix = prompt.slice(0, header.index)
    if (prefix.endsWith(eol + eol)) return prefix.slice(0, -2 * eol.length) + clean
  }
  const base = prompt.slice(0, start) + clean + prompt.slice(range.end)
  if (!text || !base.replace(videoAssetSectionHeader, '').trim()) return base
  // A Skill or a user can paste the tool's exact, standalone cue before a matching node exists.
  const withNote = blockingVideoCue(text)
  const previous = withNote.replace(conditionalDiagramInstruction, '如引用站位图，该图只用于说明人物站位。')
  const generated = new Set([text, withNote, previous])
  const authored = clean.replace(/\r?\n[^\r\n]*/gu, line => generated.has(line.trim()) ? '' : line)
  const body = authored.trimEnd()
  const reference = blockingVideoCue(text, body)
  return prompt.slice(0, start) + body + eol + (createdHere ? standaloneReferenceLabel : referenceLabel) + reference + authored.slice(body.length) + prompt.slice(range.end)
}
