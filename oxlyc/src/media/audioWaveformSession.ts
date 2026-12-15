type WaveformAudio = Pick<HTMLAudioElement, 'src' | 'getAttribute' | 'pause' | 'removeAttribute' | 'load'>
const players = new Set<WaveformAudio>()

export function attachWaveformAudio(media: WaveformAudio, url: string) {
  if (media.getAttribute('src') !== url) media.src = url
  players.add(media)
  return () => {
    players.delete(media)
    media.pause()
    media.removeAttribute('src')
    media.load()
  }
}

export function pauseOtherWaveformPlayers(active: WaveformAudio) {
  for (const player of players) if (player !== active) player.pause()
}
