import { create } from 'zustand'

export const CANVAS_COMPOSER_PIN_KEY = 'oxlyc:canvas:composer-pinned'
const AUTOMATIC_REFERENCES_KEY = 'oxlyc:canvas:automatic-references'

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key)
    if (value === 'true') return true
    if (value === 'false') return false
    return fallback
  } catch { return fallback }
}

function writeFlag(key: string, value: boolean): void {
  try { localStorage.setItem(key, String(value)) } catch { /* Still apply the preference for this session. */ }
}

type CanvasComposerPreference = {
  pinned: boolean
  setPinned: (pinned: boolean) => void
  automaticReferences: boolean
  setAutomaticReferences: (enabled: boolean) => void
}
/** Composer preferences belong to the application, across projects and undo histories. */
export const useCanvasComposerPreference = create<CanvasComposerPreference>(set => ({
  pinned: readFlag(CANVAS_COMPOSER_PIN_KEY, true),
  setPinned: pinned => {
    writeFlag(CANVAS_COMPOSER_PIN_KEY, pinned)
    set({ pinned })
  },
  automaticReferences: readFlag(AUTOMATIC_REFERENCES_KEY, false),
  setAutomaticReferences: enabled => {
    writeFlag(AUTOMATIC_REFERENCES_KEY, enabled)
    set({ automaticReferences: enabled })
  },
}))

function syncAutomaticReferences(event: StorageEvent): void {
  if (event.key !== AUTOMATIC_REFERENCES_KEY && event.key !== null) return
  const enabled = readFlag(AUTOMATIC_REFERENCES_KEY, false)
  if (enabled !== useCanvasComposerPreference.getState().automaticReferences) {
    useCanvasComposerPreference.setState({ automaticReferences: enabled })
  }
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', syncAutomaticReferences)
  if (import.meta.hot) import.meta.hot.dispose(() => window.removeEventListener('storage', syncAutomaticReferences))
}
