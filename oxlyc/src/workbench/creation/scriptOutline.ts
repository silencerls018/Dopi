import type { PlanShot } from '../generationCanvas/agent/storyboardPlan'

export type ScriptScene = {
  id: string
  code: string
  title: string
  heading: string
  startLine: number
  endLine: number
}

export function scriptTextToTiptapContent(text: string): Array<Record<string, unknown>> {
  return String(text || '').replace(/\r\n?/g, '\n').split('\n').map((line) => {
    const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim())
    if (heading) {
      return { type: 'heading', attrs: { level: heading[1].length }, content: [{ type: 'text', text: heading[2] }] }
    }
    // Imported screenplay scene marks (1-1, 第三场, SCENE 4...) are semantic
    // headings too. Keeping the complete original line in one heading block stops
    // its code/punctuation from being laid out like disconnected body text.
    if (sceneHeading(line)) {
      return { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: line.trim() }] }
    }
    return line.length
      ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
      : { type: 'paragraph' }
  })
}

const NUMBERED_SCENE = /^\s*(\d+[-–—.]\d+)\s*(?:[：:]\s*)?(.*)$/
const CHINESE_SCENE = /^\s*((?:第\s*[一二三四五六七八九十百千\d]+\s*场)|(?:场次\s*[一二三四五六七八九十百千\d]+))\s*(?:[：:]\s*)?(.*)$/
const ENGLISH_SCENE = /^\s*(SCENE\s+\d+)\s*(?:[：:]\s*)?(.*)$/i
const PRODUCTION_SCENE = /^\s*(\d+)\s*[、.]\s*((?:内景|外景|内|外)(?:\s|$).*)$/

function sceneHeading(line: string): { code: string; title: string } | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  const match = NUMBERED_SCENE.exec(trimmed) || CHINESE_SCENE.exec(trimmed) || ENGLISH_SCENE.exec(trimmed)
  if (match) return { code: match[1].replace(/\s+/g, ''), title: trimmed }
  const production = PRODUCTION_SCENE.exec(trimmed)
  if (production) return { code: production[1], title: trimmed }
  return null
}

export function parseScriptScenes(text: string): ScriptScene[] {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  const starts = lines.flatMap((line, lineIndex) => {
    const parsed = sceneHeading(line)
    return parsed ? [{ ...parsed, heading: line.trim(), lineIndex }] : []
  })
  return starts.map((scene, index) => ({
    id: `scene-${index + 1}`,
    code: scene.code,
    title: scene.title,
    heading: scene.heading,
    startLine: scene.lineIndex,
    endLine: (starts[index + 1]?.lineIndex ?? lines.length) - 1,
  }))
}

export function replaceScriptSceneText(fullText: string, scene: ScriptScene, nextSceneText: string): string {
  const normalized = String(fullText || '').replace(/\r\n?/g, '\n')
  const currentScene = parseScriptScenes(normalized).find((candidate) => candidate.id === scene.id)
  if (!currentScene) return normalized
  const lines = normalized.split('\n')
  lines.splice(
    currentScene.startLine,
    currentScene.endLine - currentScene.startLine + 1,
    ...String(nextSceneText || '').replace(/\r\n?/g, '\n').split('\n'),
  )
  return lines.join('\n')
}

export function shotBelongsToScene(shot: PlanShot, scene: ScriptScene): boolean {
  if (!shot.sceneId) return false
  const value = shot.sceneId.trim().toLowerCase()
  return value === scene.id.toLowerCase() || value === scene.code.toLowerCase() || value === scene.heading.toLowerCase()
}
