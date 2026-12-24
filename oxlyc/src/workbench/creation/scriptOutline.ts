import type { PlanShot } from '../generationCanvas/agent/storyboardPlan'
import {
  normalizeSceneCode, parseScriptScenes, screenplayDialogueLines, screenplayHeading, type SceneBoundaryOptions, type ScriptScene,
} from '../../../electron/shared/drama/screenplayScenes'

export { parseScriptScenes, normalizeSceneCode, type ScriptScene, type SceneBoundaryOptions }

export function scriptTextToTiptapContent(text: string): Array<Record<string, unknown>> {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  const protectedLines = screenplayDialogueLines(lines)
  return lines.map((line, index) => {
    const heading = /^(#{1,6})\s+(.+)$/.exec(line.trim())
    if (heading) {
      return { type: 'heading', attrs: { level: heading[1].length }, content: [{ type: 'text', text: heading[2] }] }
    }
    // Imported screenplay scene marks (1-1, 第三场, SCENE 4...) are semantic
    // headings too. Keeping the complete original line in one heading block stops
    // its code/punctuation from being laid out like disconnected body text.
    if (!protectedLines.has(index) && screenplayHeading(line)) {
      return { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: line.trim() }] }
    }
    return line.length
      ? { type: 'paragraph', content: [{ type: 'text', text: line }] }
      : { type: 'paragraph' }
  })
}

export function replaceScriptSceneText(fullText: string, scene: ScriptScene, nextSceneText: string, options?: SceneBoundaryOptions): string {
  const normalized = String(fullText || '').replace(/\r\n?/g, '\n')
  const currentScene = parseScriptScenes(normalized, options).find(candidate =>
    candidate.id === scene.id && candidate.code === scene.code && candidate.heading === scene.heading)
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
  if (/^scene-\d+$/u.test(value)) return value === scene.id.toLowerCase()
  return value === scene.heading.toLowerCase() ||
    normalizeSceneCode(shot.sceneId) === normalizeSceneCode(scene.code)
}
