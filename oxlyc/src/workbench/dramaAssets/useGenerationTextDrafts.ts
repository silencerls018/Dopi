import { useLayoutEffect, useRef, useState } from 'react'
import type { LibraryDocument, LibrarySession } from './librarySession'
import type { DramaGenerationPreviewContext } from './generationPreviewSession'
import type { DramaReferenceOverrides } from './generationReferences'
import type { ImagePromptText, VersionPrompt } from './generationWriting'
import { cardTextSource, initialGenerationText, projectTextDrafts, versionTextSource, type GenerationTextDraft } from './generationTextDrafts'
import type { SavedGenerationPromptDrafts } from './savedGenerationPromptDraft'
import { initialPromptSource } from './assetPromptSources'

export const noSavedPromptDrafts: SavedGenerationPromptDrafts = {}

function changeText(values: Record<string, string>, id: string, value?: string) {
  const next = { ...values }
  if (value === undefined) delete next[id]
  else next[id] = value
  return next
}

/** A pending preview owns its exact inputs. Never merge later drafts into an approved batch. */
export function useGenerationTextDrafts(
  session: LibrarySession, doc: LibraryDocument, ids: string[], enabled: boolean,
  version: VersionPrompt | undefined, restored: DramaGenerationPreviewContext | undefined,
  defaultSelection: string, directSelection: string, imageSelection: string, references: DramaReferenceOverrides,
  studio?: import('./studio/recipe').StudioGenerationSeed,
) {
  const [seed] = useState(() => {
    if (restored) return restored
    const draft = initialGenerationText(session, doc, enabled ? ids : [], version)
    if (enabled && studio?.prompt && ids.length === 1 && ids[0] === studio.id) {
      draft.selection = directSelection
      draft.assetPromptDrafts[studio.id] = studio.prompt
    }
    return draft
  })
  const [outfitNotes, setNotes] = useState<Record<string, string>>(seed.outfitNotes ?? {})
  const [outfitPhotoNotes, setPhotoNotes] = useState(() => seed.outfitPhotoNotes ?? {})
  const [assetPromptDrafts, setPrompts] = useState<Record<string, string>>(seed.assetPromptDrafts ?? {})
  const [savedPromptDrafts, setSavedPromptDrafts] = useState(seed.savedPromptDrafts ?? noSavedPromptDrafts)
  const [versionDraft, setVersionDraft] = useState<ImagePromptText | undefined>(seed.versionDraft)
  const [selection, setSelection] = useState(() => {
    const asset = enabled && !version && !restored && ids.length === 1 && doc.library.assets.find(a => a.id === ids[0])
    return asset ? initialPromptSource(doc, asset, seed, defaultSelection) : seed.selection ?? defaultSelection
  })
  const [editBaseId, setEditBaseId] = useState<string | undefined>('editBaseId' in seed ? seed.editBaseId : undefined)
  const previous = useRef({ outfitNotes, outfitPhotoNotes, assetPromptDrafts, savedPromptDrafts, versionDraft, selection })
  const buffer = projectTextDrafts(session)

  useLayoutEffect(() => {
    if (!enabled) return
    window.addEventListener('pagehide', buffer.flush)
    return () => {
      window.removeEventListener('pagehide', buffer.flush)
      buffer.flush()
    }
  }, [buffer, enabled])

  // Observe committed edits, not initial values. Remember switching back to
  // the image prompt without discarding the user's separate change request.
  useLayoutEffect(() => {
    const last = previous.current
    previous.current = { outfitNotes, outfitPhotoNotes, assetPromptDrafts, savedPromptDrafts, versionDraft, selection }
    const backToImage = selection === imageSelection && last.selection !== selection
    if (!enabled || (!backToImage && last.outfitNotes === outfitNotes && last.outfitPhotoNotes === outfitPhotoNotes && last.assetPromptDrafts === assetPromptDrafts &&
        last.savedPromptDrafts === savedPromptDrafts && last.versionDraft === versionDraft)) return
    const included = new Set(ids)
    for (const asset of doc.library.assets) {
      const id = asset.id
      if (!included.has(id)) continue
      const change: Partial<GenerationTextDraft> = {}
      if (last.outfitPhotoNotes[id] !== outfitPhotoNotes[id]) {
        const notes = outfitPhotoNotes[id]
        change.outfitPhotoNotes = notes && Object.keys(notes).length ? notes : undefined
      }
      if (backToImage && version?.assetId === id && buffer.read(doc, asset)?.selection !== undefined) change.selection = undefined
      if (last.outfitNotes[id] !== outfitNotes[id]) {
        change.direction = outfitNotes[id]
        change.directionNeedsBase = change.direction === undefined ? undefined
          : !!change.direction.trim() && (!!references[id] || !!asset.dependencies.length || editBaseId === id)
        change.selection = selection === imageSelection ? undefined : selection
      }
      if (last.assetPromptDrafts[id] !== assetPromptDrafts[id]) {
        const text = assetPromptDrafts[id]
        change.assetPrompt = text === undefined ? undefined : { text, source: cardTextSource(asset, doc) }
        change.selection = text === undefined ? undefined : directSelection
      }
      if (last.savedPromptDrafts !== savedPromptDrafts) {
        const prefix = '[' + JSON.stringify(id) + ','
        const keys = new Set([...Object.keys(last.savedPromptDrafts), ...Object.keys(savedPromptDrafts)])
        if ([...keys].some(key => key.startsWith(prefix) && last.savedPromptDrafts[key] !== savedPromptDrafts[key])) {
          const entries = Object.entries(savedPromptDrafts).filter(([key]) => key.startsWith(prefix))
          change.savedPrompts = entries.length ? Object.fromEntries(entries) : undefined
          change.selection = entries.length ? selection : undefined
        }
      }
      if (version?.assetId === id && last.versionDraft !== versionDraft) {
        const versions = { ...buffer.read(doc, asset)?.versions }
        if (versionDraft) versions[version.mediaKey] = { ...versionDraft, source: versionTextSource(version) }
        else delete versions[version.mediaKey]
        change.versions = Object.keys(versions).length ? versions : undefined
        change.selection = undefined
      }
      if (Object.keys(change).length) buffer.stage(doc, asset, change)
    }
  }, [enabled, session, buffer, doc, ids, version, directSelection, imageSelection, selection, references, editBaseId,
    outfitNotes, outfitPhotoNotes, assetPromptDrafts, savedPromptDrafts, versionDraft])

  return { outfitNotes, outfitPhotoNotes, assetPromptDrafts, savedPromptDrafts, setSavedPromptDrafts, versionDraft, setVersionDraft,
    selection, setSelection, editBaseId, flushDrafts: buffer.flush,
    changeAssetPrompt: (id: string, value?: string) => setPrompts(old => changeText(old, id, value)),
    changeOutfitNote: (id: string, value?: string, photoKey?: string) => {
      if (photoKey) {
        setPhotoNotes(old => ({ ...old, [id]: changeText(old[id] ?? {}, photoKey, value) }))
        return
      }
      // A restored edit stays guarded until the user selects an image or
      // supplies new text. Pasting over the old note need not clear it first.
      if (ids.length === 1) setEditBaseId(value?.trim() && references[id] ? id : undefined)
      setNotes(old => changeText(old, id, value))
    },
  }
}
