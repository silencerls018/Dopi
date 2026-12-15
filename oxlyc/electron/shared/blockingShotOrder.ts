import { videoScene } from './drama/sceneCanvasLinks'

export function blockingShotNumberKey(number: number | string): string {
  const text = String(number).trim().normalize('NFKC')
  const value = Number(text)
  return /^\d+$/u.test(text) && Number.isSafeInteger(value) && value > 0 ? 'shot-number:' + value : ''
}

export function parseBlockingShotNumberKey(key: string): number | undefined {
  const match = /^shot-number:([1-9]\d*)$/u.exec(key)
  return match && blockingShotNumberKey(match[1]) === key ? Number(match[1]) : undefined
}

export type ShotNode = {
  id: string; kind?: string; title?: string; shotIndex?: unknown; regeneratedFrom?: unknown; derivedFrom?: unknown
  meta?: Record<string, unknown>
}

export function numberedShot(node: ShotNode): string {
  const title = (node.title || '').normalize('NFKC')
  const pattern = /(?:镜头(?:组)?|镜段|(?:^|[\s·|:、(])镜|节点|第(?=\s*\d+\s*镜)|\bSHOT|\bNODE|\bN)\s*[#._-]?\s*(\d+)(?!\d|\.\d|\s*(?:秒|分钟|帧|(?:s|secs?|seconds?|mins?|minutes?|fps)\b))/giu
  const matches = [...title.matchAll(pattern)]
  if (matches.length) {
    const numbers = new Set(matches.map(m => blockingShotNumberKey(m[1])))
    if (numbers.size !== 1 || /^\s*[-–—~～至到/]\s*\d/u.test(title.slice(matches[0].index! + matches[0][0].length))) return ''
    return [...numbers][0]
  }
  return typeof node.shotIndex === 'number' ? blockingShotNumberKey(node.shotIndex) : ''
}

export function compatibleScenes(sceneId: string | undefined, declared: unknown) {
  if (!sceneId || typeof declared !== 'string' || !declared.trim()) return true
  const canonical = (id: string) => id.trim().normalize('NFKC').replace(/^SC(?:ENE)?[ .:_-]*/iu, '').replace(/[－–—]/gu, '-').replace(/\b0+(?=\d)/gu, '')
  const expected = canonical(sceneId)
  const actual = canonical(declared)
  if (actual === expected) return true
  // Historic projects can store "17" while a script identifies it as "1-17".
  return (/^\d+$/u.test(expected) && actual.endsWith('-' + expected)) || (/^\d+$/u.test(actual) && expected.endsWith('-' + actual))
}

function declaredScenes(node: Pick<ShotNode, 'title' | 'meta'>) {
  return [node.meta?.crewSceneId, node.meta?.sceneBlockingSceneId, videoScene({ kind: 'video', title: node.title })]
    .filter((id): id is string => typeof id === 'string' && !!id.trim())
}

export function sameScene(node: Pick<ShotNode, 'title' | 'meta'>, sceneId?: string) {
  return !sceneId || declaredScenes(node).every(value => compatibleScenes(sceneId, value))
}

export type BlockingSequenceRow<T> = { shot: T; previous?: T; next?: T }

/** The screenplay's shot numbers take precedence over canvas creation order.
 * Keep ambiguous takes visible, but never connect a cut by array position or canvas coordinates. */
export function blockingShotSequence<T extends ShotNode>(nodes: readonly T[], sceneId?: string | null): BlockingSequenceRow<T>[] {
  const counts = new Map<number, number>()
  const numbered = nodes.filter(node => (!node.kind || node.kind === 'video') &&
    !node.meta?.projectReferenceProxy && !node.meta?.classificationMirrorOf && sameScene(node, sceneId ?? undefined))
    .map(shot => {
      const number = parseBlockingShotNumberKey(numberedShot(shot))
      if (number !== undefined) counts.set(number, (counts.get(number) ?? 0) + 1)
      return { shot, number, scenes: declaredScenes(shot) }
    }).sort((a, b) => (a.number ?? Infinity) - (b.number ?? Infinity))
  const rows: BlockingSequenceRow<T>[] = numbered.map(({ shot }) => ({ shot }))
  for (let i = 1; i < numbered.length; i++) {
    const a = numbered[i - 1], b = numbered[i]
    if (a.number === undefined || b.number !== a.number + 1 || counts.get(a.number) !== 1 || counts.get(b.number) !== 1) continue
    if (!a.scenes.every(id => b.scenes.every(other => compatibleScenes(id, other)))) continue
    rows[i - 1].next = b.shot
    rows[i].previous = a.shot
  }
  return rows
}

