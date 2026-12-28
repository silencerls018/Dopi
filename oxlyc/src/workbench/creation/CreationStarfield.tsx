import React from 'react'
import { cn } from '../../utils/cn'
import { OxlycColorSchemeContext } from '../../theme/colorScheme'

type StarPoint = {
  x: number
  y: number
  phase: number
  speed: number
}

const GRID_SIZE = 16
const STAR_SIZE = 1.5
const FRAME_INTERVAL_MS = 1000 / 30
const SIXTY_FPS_FRAME_MS = 1000 / 60

export const CreationStarfield = React.memo(function CreationStarfield({
  fullscreen = false,
}: {
  fullscreen?: boolean
}): React.JSX.Element {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null)
  const theme = React.useContext(OxlycColorSchemeContext)
  const light = theme?.colorScheme === 'light'

  React.useEffect(() => {
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context) return undefined

    let animationFrame = 0
    let lastDrawAt = Number.NEGATIVE_INFINITY
    let points: StarPoint[] = []

    const resize = (): void => {
      const width = canvas.offsetWidth
      const height = canvas.offsetHeight
      const pixelRatio = window.devicePixelRatio || 1
      canvas.width = Math.max(1, Math.round(width * pixelRatio))
      canvas.height = Math.max(1, Math.round(height * pixelRatio))
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)

      points = []
      for (let x = GRID_SIZE; x < width; x += GRID_SIZE) {
        for (let y = GRID_SIZE; y < height; y += GRID_SIZE) {
          if (Math.random() > 0.75) continue
          points.push({
            x,
            y,
            phase: Math.random() * Math.PI * 2,
            speed: 0.018 + Math.random() * 0.025,
          })
        }
      }
    }

    const draw = (timestamp: number): void => {
      context.clearRect(0, 0, canvas.offsetWidth, canvas.offsetHeight)
      const tick = timestamp / SIXTY_FPS_FRAME_MS
      for (const point of points) {
        const alpha = (light ? 0.18 : 0.35) * ((Math.sin(point.phase + tick * point.speed) + 1) / 2)
        if (alpha < 0.01) continue
        context.fillStyle = `rgba(${light ? '22, 138, 122' : '45, 212, 191'}, ${alpha})`
        context.fillRect(point.x, point.y, STAR_SIZE, STAR_SIZE)
      }
    }

    const animate = (timestamp: number): void => {
      if (timestamp - lastDrawAt >= FRAME_INTERVAL_MS) {
        lastDrawAt = timestamp
        draw(timestamp)
      }
      animationFrame = window.requestAnimationFrame(animate)
    }

    resize()
    draw(window.performance.now())
    animationFrame = window.requestAnimationFrame(animate)
    const resizeObserver = new ResizeObserver(() => {
      resize()
      draw(window.performance.now())
    })
    resizeObserver.observe(canvas)

    return () => {
      window.cancelAnimationFrame(animationFrame)
      resizeObserver.disconnect()
    }
  }, [light])

  return (
    <div className={cn('creation-starfield', fullscreen && 'creation-starfield--fullscreen')} aria-hidden="true">
      <canvas ref={canvasRef} className="creation-starfield__canvas" />
    </div>
  )
})
