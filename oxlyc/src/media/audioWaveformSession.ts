type WaveformAudio = Pick<HTMLAudioElement, 'src' | 'getAttribute' | 'pause' | 'removeAttribute' | 'load'>
  & Partial<Pick<HTMLAudioElement, 'ownerDocument' | 'paused'>>
const players = new Set<WaveformAudio>()
const canvasPlayback = new WeakMap<Document, HTMLAudioElement>()
const pendingUnload = new Set<WaveformAudio>()
let unloadScheduled = false

// Chromium's load() resets the native player synchronously. Keep those resets
// out of the frame that unmounts a selection, even on a background board.
function unloadBatch() {
  const deadline = performance.now() + 4
  for (const media of pendingUnload) {
    pendingUnload.delete(media)
    if (media.getAttribute('src') === null) media.load()
    if (performance.now() >= deadline) break
  }
  unloadScheduled = pendingUnload.size > 0
  if (unloadScheduled) setTimeout(unloadBatch, 0)
}

export function attachWaveformAudio(media: WaveformAudio, url: string, canvasPlayer = false) {
  pendingUnload.delete(media)
  if (media.getAttribute('src') !== url) media.src = url
  players.add(media)
  return () => {
    players.delete(media)
    const doc = media.ownerDocument
    if (doc && canvasPlayback.get(doc) === media) canvasPlayback.delete(doc)
    media.pause()
    media.removeAttribute('src')
    if (!canvasPlayer) {
      media.load()
      return
    }
    pendingUnload.add(media)
    if (!unloadScheduled) {
      unloadScheduled = true
      setTimeout(unloadBatch, 0)
    }
  }
}

export function pauseOtherWaveformPlayers(active: WaveformAudio) {
  // Pausing an untouched media element can start its resource selection.
  for (const player of players) if (player !== active && !player.paused) player.pause()
}

/** Register the play request synchronously, including while the first bytes are loading. */
export function playWaveformAudio(media: HTMLAudioElement, canvasPlayer: boolean) {
  if (canvasPlayer) canvasPlayback.set(media.ownerDocument, media)
  return media.play()
}

export function playingCanvasAudio(doc: Document) {
  const media = canvasPlayback.get(doc)
  return media && !media.paused ? media : undefined
}
