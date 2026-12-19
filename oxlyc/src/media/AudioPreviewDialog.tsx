import React from 'react'
import { createPortal } from 'react-dom'
import { IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { AudioWaveformPlayer } from './AudioWaveformPlayer'
import { audioTidePalette } from './audioTidePalette'
import './audioPreviewDialog.css'

type Props = { url: string; title: string; paletteKey?: string; onClose: () => void }

function SoundMark({ paletteKey }: { paletteKey?: string }) {
  const id = React.useId()
  const ink = paletteKey ? audioTidePalette(paletteKey).dark : undefined
  return <div className="audio-preview-mark" aria-hidden>
    <svg viewBox="0 0 48 32" fill="none" stroke={`url(#${id})`} strokeWidth={1.7} strokeLinecap="round">
      <defs>
        <linearGradient id={id}>
          <stop stopColor={ink?.[0] || '#75f3fa'} /><stop offset=".52" stopColor={ink?.[2] || '#b194ff'} /><stop offset="1" stopColor={ink?.[4] || '#ffb6be'} />
        </linearGradient>
      </defs>
      <path d="M1 16C13 16 13 4 21 4S30 27 36 27S42 16 47 16M1 16C13 16 14 9 20 9S28 25 34 25S41 16 47 16" />
      <path d="M1 16C13 16 14 27 20 27S30 6 35 6S41 16 47 16M1 16C13 16 14 22 20 22S27 10 34 10S41 16 47 16" />
      <path d="M1 16C13 16 14 15 20 15S30 18 35 18S41 16 47 16" />
    </svg>Dopi
  </div>
}

function SkipIcon({ forward }: { forward: boolean }) {
  return <svg viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path transform={forward ? 'translate(28 0) scale(-1 1)' : undefined} d="M6.8 8.4h-5v-5m.25 4.7A12 12 0 1 1 2.3 20" />
    <path d="M17.1 9.7h-5.3l-.4 4.25q.92-.7 2.5-.7c4.4 0 4.4 6 0 6q-2.05 0-3-1.45" />
  </svg>
}

export function AudioPreviewDialog(props: Props) {
  return createPortal(<AudioPreviewSession key={props.url} {...props} />, document.body)
}

function AudioPreviewSession({ url, title, paletteKey, onClose }: Props) {
  const { t } = useTranslation()
  const root = React.useRef<HTMLDialogElement>(null)
  const audio = React.useRef<HTMLAudioElement>(null)
  const [level, setLevel] = React.useState(100)
  const [loop, setLoop] = React.useState(false)

  React.useLayoutEffect(() => {
    const dialog = root.current!
    const media = audio.current!
    const volume = () => setLevel(media.muted ? 0 : Math.round(media.volume * 100))
    media.addEventListener('volumechange', volume)
    dialog.showModal()
    return () => {
      media.removeEventListener('volumechange', volume)
      dialog.close()
    }
  }, [])

  React.useEffect(() => {
    // Consume Escape before the underlying library and canvas see it.
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      onClose()
    }
    window.addEventListener('keydown', escape, true)
    return () => window.removeEventListener('keydown', escape, true)
  }, [onClose])

  const skip = (delta: number) => {
    const media = audio.current!
    if (Number.isFinite(media.duration)) media.currentTime = Math.max(0, Math.min(media.duration, media.currentTime + delta))
  }
  const onKey = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.nativeEvent.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.target instanceof HTMLInputElement) return
    if (event.code === 'Space' || event.key === ' ') {
      event.preventDefault()
      if (!event.repeat) root.current?.querySelector<HTMLButtonElement>('.audio-waveform-toggle')?.click()
    } else if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') &&
        !(event.target as Element).closest('[role=slider]')) {
      event.preventDefault()
      skip(event.key === 'ArrowLeft' ? -5 : 5)
    }
  }
  return <dialog ref={root} className="audio-preview-dialog" role="dialog" aria-modal="true"
    aria-label={t('assetLibrary.previewAria', { name: title })} data-canvas-pointer-lock="true" data-canvas-keyboard-lock="true"
    onCancel={event => { event.preventDefault(); onClose() }}
    onPointerDown={event => {
      event.stopPropagation()
      if (event.button === 0 && event.target === event.currentTarget) { event.preventDefault(); onClose() }
    }}
    onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
    onKeyDownCapture={onKey} onKeyDown={event => event.stopPropagation()} onWheel={event => event.stopPropagation()}>
    <SoundMark paletteKey={paletteKey} />
    <AudioWaveformPlayer url={url} title={title} paletteKey={paletteKey} variant="immersive" autoPlay mediaRef={audio} />
    {([-5, 5] as const).map(delta => {
      const label = delta > 0 ? t('assetLibrary.previewForward') : t('assetLibrary.previewBack')
      return <button key={delta} type="button" className="audio-preview-skip" data-direction={delta}
        onClick={() => skip(delta)} title={label} aria-label={label}>
        <SkipIcon forward={delta > 0} />
      </button>
    })}
    <button type="button" className="audio-preview-loop" aria-label={t('assetLibrary.previewLoop')}
      title={t('assetLibrary.previewLoop')} aria-pressed={loop}
      onClick={() => { audio.current!.loop = !loop; setLoop(!loop) }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="m14.5 2 3.2 3.2-3.2 3.2M3 12V9.8a4.6 4.6 0 0 1 4.6-4.6h9.7M9.5 22l-3.2-3.2 3.2-3.2M21 12v2.2a4.6 4.6 0 0 1-4.6 4.6H6.7" />
      </svg>
    </button>
    <input type="range" className="audio-preview-volume" min="0" max="100" value={level}
      aria-label={t('timelinePreview.volume')} style={{ '--level': level + '%' } as React.CSSProperties}
      onChange={event => {
        const value = event.currentTarget.valueAsNumber
        const media = audio.current!
        if (value) media.volume = value / 100
        media.muted = !value
        setLevel(value)
      }} />
    <button type="button" className="audio-preview-close" aria-label={t('assetLibrary.previewClose')}
      title={t('assetLibrary.previewClose')} onClick={onClose}><IconX size={23} stroke={1.65} aria-hidden /></button>
  </dialog>
}
