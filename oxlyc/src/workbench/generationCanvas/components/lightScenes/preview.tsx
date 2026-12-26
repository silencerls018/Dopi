import { createRoot } from 'react-dom/client'
import { LIGHT_SCENES } from './preferences'
import type { Playback } from './render'
import { SceneSurface } from './SceneSurface'

/** Standalone Dopi canvas preview. The desktop uses its own saved preferences. */
export function mountPreview(container: HTMLElement, index: number, settings: Playback & {
  posters: string[]
  onStatus: (value: 'static' | 'loading' | 'ready' | 'fallback') => void
}) {
  const mode = LIGHT_SCENES[index - 1]
  if (!mode) throw new Error('Unknown canvas background')
  const root = createRoot(container)
  const playback = { follow: settings.follow, paused: settings.paused }
  function update(next: Partial<Playback>) {
    Object.assign(playback, next)
    root.render(<SceneSurface mode={mode} poster={settings.posters[index]} brightness={100}
      animated {...playback} onStatus={settings.onStatus} />)
  }
  update(playback)
  return { update, destroy: () => root.unmount() }
}
