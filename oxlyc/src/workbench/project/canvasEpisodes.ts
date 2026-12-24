import { normalizeSceneCode, screenplayHeading } from '../../../electron/shared/drama/screenplayScenes'
import type { ProjectGenerationCanvasEntry } from './projectRecordSchema'

export type CanvasEpisode = {
  key: string
  number: number | null
  scenes: ProjectGenerationCanvasEntry[]
}

type CanvasName = Pick<ProjectGenerationCanvasEntry, 'name'>
const episodeMark = /^(?:第\s*(\d+|[零〇一二两三四五六七八九十百千]+)\s*[集话]|EP(?:ISODE)?\.?\s*#?\s*(\d+)(?![\dA-Z]))/iu

// Use the stored name alone. A summary, node or whole-episode canvas may mention many other scenes.
function canvasNumbering({ name }: CanvasName) {
  const title = name.trim().normalize('NFKC').replace(/[–—]/gu, '-').replaceAll('|', '·')
  // Stored numeric codes can be longer than the screenplay reader's four-digit headings.
  const numbered = /^(\d+)\s*-\s*(\d+)([a-zA-Z]?)$/u.exec(title)
  if (numbered) {
    const number = Number(numbered[1])
    const ordinal = Number(numbered[2])
    if (numbered[3] === 's' || !Number.isSafeInteger(number) || !Number.isSafeInteger(ordinal)) return null
    return { number, ordinal, suffix: numbered[3] }
  }
  // A date, episode range or version in a custom title is not a scene.
  if (/^\d+\s*-\s*\d+\s*[-年月号集版]/u.test(title)) return null
  const heading = screenplayHeading(title)
  const prefix = heading?.episode && episodeMark.exec(heading.episode)
  if (prefix && episodeMark.test(title.slice(prefix[0].length).replace(/^[\s、,·-]+/u, ''))) return null
  const episode = prefix ? Number(normalizeSceneCode(prefix[1] || prefix[2])) : null
  const code = heading?.scene?.code
  // A decimal or an unqualified local scene number is not an episode identifier.
  const match = code && !/\d\.\d/u.test(code)
    ? /^(?:(\d+)-)?(\d+)([A-Z]?)$/u.exec(normalizeSceneCode(code)) : null
  const explicit = match?.[1] ? Number(match[1]) : null
  if (episode !== null && explicit !== null && episode !== explicit) return null
  const number = episode ?? explicit
  if (number === null || !Number.isSafeInteger(number)) return null
  const ordinal = match ? Number(match[2]) : null
  return { number, ordinal: Number.isSafeInteger(ordinal) ? ordinal : null, suffix: match?.[3] }
}

export function canvasEpisodeNumber(entry: CanvasName): number | null {
  return canvasNumbering(entry)?.number ?? null
}

export function canvasSceneNumber(entry: CanvasName): number | null {
  const scene = canvasNumbering(entry)
  // Keep the full title for insertions such as 1-2A, distinct from 1-2.
  return scene?.suffix ? null : scene?.ordinal ?? null
}

export function canvasEpisodeLabel(number: number, language: string): string {
  if (!language.toLowerCase().startsWith('zh')) return 'Ep. ' + number
  const label = '一二三四五六七八九十'[number - 1] ?? number
  return '第' + label + '集'
}

export function groupCanvasEpisodes(canvases: readonly ProjectGenerationCanvasEntry[]): CanvasEpisode[] {
  const groups = new Map<number | null, CanvasEpisode>()
  for (const entry of canvases) {
    const number = canvasEpisodeNumber(entry)
    let group = groups.get(number)
    if (!group) {
      group = { key: number === null ? 'other' : 'episode:' + number, number, scenes: [] }
      groups.set(number, group)
    }
    group.scenes.push(entry)
  }
  return [...groups.values()]
}

export function nextCanvasSceneName(canvases: readonly ProjectGenerationCanvasEntry[], episode: CanvasEpisode | null): string {
  // Unnumbered canvases need an explicit name. A null selection requests a new episode.
  if (episode?.number === null) return ''
  let highest = 0
  for (const entry of canvases) {
    const scene = canvasNumbering(entry)
    if (!scene) continue
    if (!episode) highest = Math.max(highest, scene.number)
    else if (episode.number === scene.number) highest = Math.max(highest, scene.ordinal ?? 0)
  }
  return episode ? episode.number + '-' + (highest + 1) : (highest + 1) + '-1'
}
