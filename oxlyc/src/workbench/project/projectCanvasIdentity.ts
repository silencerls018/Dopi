export type ActiveProjectCanvasIdentity = { id: string; name: string }

let activeIdentity: ActiveProjectCanvasIdentity | null = null

export function setActiveProjectCanvasIdentity(identity: ActiveProjectCanvasIdentity | null): void {
  activeIdentity = identity
}

export function getActiveProjectCanvasIdentity(): ActiveProjectCanvasIdentity | null {
  return activeIdentity
}
