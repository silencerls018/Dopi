import { create } from 'zustand'
import { upsertDirectorPromptArchive, type DirectorPromptArchiveEntry, type DirectorPromptVariant } from './directorPromptArchive'

type DirectorPromptArchiveState = {
  entries: DirectorPromptArchiveEntry[]
  persistRevision: number
  archive: (entry: DirectorPromptArchiveEntry) => boolean
  editPrompt: (entryId: string, variant: DirectorPromptVariant, unitId: string, value?: string) => void
  hydrate: (entries: DirectorPromptArchiveEntry[]) => void
}

export const useDirectorPromptArchiveStore = create<DirectorPromptArchiveState>((set, get) => ({
  entries: [],
  persistRevision: 0,
  archive: (entry) => {
    const entries = upsertDirectorPromptArchive(get().entries, entry)
    if (entries === get().entries) return false
    set((state) => ({ entries, persistRevision: state.persistRevision + 1 }))
    return true
  },
  editPrompt: (entryId, variant, unitId, value) => set((state) => ({
    entries: state.entries.map((entry) => entry.id !== entryId ? entry : {
      ...entry,
      variants: {
        ...entry.variants,
        [variant]: (entry.variants[variant] ?? []).map((unit) => unit.unitId !== unitId ? unit : {
          ...unit,
          ...(value === undefined ? { editedPrompt: undefined } : { editedPrompt: value }),
        }),
      },
    }),
    persistRevision: state.persistRevision + 1,
  })),
  hydrate: (entries) => set({ entries }),
}))
