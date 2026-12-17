import React from 'react'
import { OxlycColorSchemeContext } from '../../../theme/colorScheme'
import { paintEmblem, themeColors, type DecoratedStyle } from './connectionBrush'

// A stamp is shared by all endpoints of a theme. Nothing to repaint while
// panning or zooming, and no canvas at all for a crowded or distant selection.
const stamps = new Map<string, HTMLCanvasElement>()
const Stamp = React.memo(function Stamp({ art }: { art: DecoratedStyle }) {
  const ref = React.useRef<HTMLCanvasElement>(null)
  const dark = React.useContext(OxlycColorSchemeContext)?.isDark
  React.useEffect(() => {
    const canvas = ref.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const night = dark ?? getComputedStyle(canvas).colorScheme === 'dark'
    const key = art + (night ? '-dark' : '-light')
    let stamp = stamps.get(key)
    if (!stamp) {
      stamp = document.createElement('canvas')
      stamp.width = stamp.height = 64
      const ink = stamp.getContext('2d')
      if (!ink) return
      ink.translate(32, 32)
      ink.scale(2, 2)
      paintEmblem(ink, art, night)
      stamps.set(key, stamp)
    }
    ctx.clearRect(0, 0, 64, 64)
    ctx.drawImage(stamp, 0, 0)
  }, [art, dark])
  return <canvas ref={ref} width={64} height={64} />
})

export function ConnectionThemeFrame({ art, style, preview, compact, still }: {
  art: DecoratedStyle
  style?: React.CSSProperties
  preview?: boolean
  compact?: boolean
  still?: boolean
}) {
  const day = themeColors(art, false), night = themeColors(art, true)
  const dye = (i: number) => `light-dark(${day[i]}, ${night[i]})`
  return <span className="generation-canvas-v2__theme-frame" data-theme-frame={art}
    aria-hidden="true" data-preview={preview || undefined} data-still={still || compact || art === 'plasmaFilm' || undefined}
    style={{ ...style, '--frame-base': dye(0), '--frame-peak': dye(2), '--frame-end': dye(4) } as React.CSSProperties}>
    {!compact && art !== 'plasmaFilm' && <Stamp art={art} />}
  </span>
}
