import React from 'react'
import {
  AUDIO_SAVED_EVENT, acknowledgeSplitUrls, pendingSplitUrls,
  type AudioRevealTarget, type SavedAudio,
} from '../../../assets/audioSaveFeedback'
import type { SavedAudioRequest } from './useSavedAudioView'

type Marker = 'split' | 'upload' | 'saved'

/** Keep the request above the keyed filter pane. Switching filters remounts its viewport. */
export function useAudioLibraryArrivals(projectId: string | null, explicit?: AudioRevealTarget) {
  const [request, setRequest] = React.useState<SavedAudioRequest>()
  const [markers, setMarkers] = React.useState<ReadonlyMap<string, Marker>>(() => new Map())

  const reveal = React.useCallback((target: AudioRevealTarget, automatic = false) => {
    if (!projectId || target.projectId !== projectId) return
    const urls = target.action === 'split' ? pendingSplitUrls(projectId) : target.urls ?? []
    const next: SavedAudioRequest = {
      ...target, urls, automatic,
      finish(asset) {
        setRequest(current => current === next ? undefined : current)
        const batch = new Set([target.url, ...urls])
        if (target.action === 'split') acknowledgeSplitUrls(projectId, batch)
        if (!asset) return
        batch.add(asset.renderUrl)
        const marker = target.action === 'split' || target.action === 'upload' ? target.action : 'saved'
        // Always identify the latest batch, even when two imports have identical names.
        setMarkers(new Map(Array.from(batch, url => [url, marker])))
      },
    }
    setRequest(next)
  }, [projectId])

  React.useLayoutEffect(() => {
    if (!projectId) return
    if (explicit) reveal(explicit)
    else {
      const [url] = pendingSplitUrls(projectId)
      if (url) reveal({ projectId, url, action: 'split' }, true)
    }
    const saved = (event: Event) => {
      const audio = (event as CustomEvent<SavedAudio>).detail
      if (audio.action === 'split') reveal(audio, true)
    }
    window.addEventListener(AUDIO_SAVED_EVENT, saved)
    return () => window.removeEventListener(AUDIO_SAVED_EVENT, saved)
  }, [projectId, explicit, reveal])

  React.useEffect(() => {
    if (!markers.size) return
    const timeout = setTimeout(() => setMarkers(new Map()), 60_000)
    return () => clearTimeout(timeout)
  }, [markers])

  return { request, markers, onImported: reveal }
}
