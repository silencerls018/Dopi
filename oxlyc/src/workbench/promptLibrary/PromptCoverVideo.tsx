import React from 'react'

/** Only the hovered card plays; previews opt in with playing=true. Always silent. */
export function PromptCoverVideo({ src, playing, className, onError }: {
  src: string
  playing: boolean
  className?: string
  onError?: () => void
}) {
  const ref = React.useRef<HTMLVideoElement>(null)
  React.useEffect(() => {
    const video = ref.current
    if (!video) return
    let active = playing
    video.muted = true
    if (playing) void video.play().then(() => { if (!active) video.pause() }).catch(() => {})
    else video.pause()
    return () => { active = false; video.pause() }
  }, [src, playing])
  return <video ref={ref} src={src} muted loop playsInline preload="metadata" className={className} onError={onError} />
}
