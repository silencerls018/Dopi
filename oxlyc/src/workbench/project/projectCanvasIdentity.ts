import type { ProjectGenerationCanvasEntry } from './projectRecordSchema'

export type ActiveProjectCanvasIdentity = { id: string; name: string }

export function sceneCanvasTitle(scene: Pick<ProjectGenerationCanvasEntry, 'name' | 'sceneSummary'>) {
  return scene.sceneSummary ? scene.name + ' · ' + scene.sceneSummary : scene.name
}

let activeIdentity: ActiveProjectCanvasIdentity | null = null

export function setActiveProjectCanvasIdentity(identity: ActiveProjectCanvasIdentity | null): void {
  activeIdentity = identity
}

export function getActiveProjectCanvasIdentity(): ActiveProjectCanvasIdentity | null {
  return activeIdentity
}
