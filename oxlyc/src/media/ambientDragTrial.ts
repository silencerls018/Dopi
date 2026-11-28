/** Temporary UI-scoped diagnostic; no settings or project data are changed. */
export function isAmbientDragTrial(): boolean {
  return typeof document !== 'undefined' && document.documentElement?.getAttribute('data-ambient-drag-trial') === 'true'
}
