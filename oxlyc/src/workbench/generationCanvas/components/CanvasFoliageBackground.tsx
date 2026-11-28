import React from 'react'
import { useTranslation } from 'react-i18next'
import type { FoliageGlassScene } from '../../../visuals/foliageGlassScene'
import type { CanvasViewportSource } from './canvasViewportCommitter'
import { useCanvasFoliagePreference } from './canvasFoliagePreference'
import { attachFoliageCanvasMotion } from './foliageCanvasMotion'
import './canvasFoliage.css'

export function CanvasFoliageBackground({ zoom, offset, liveViewport }: {
  zoom: number; offset: { x: number; y: number }; liveViewport?: CanvasViewportSource
}) {
  const { t } = useTranslation()
  const host = React.useRef<HTMLDivElement>(null)
  const scene = React.useRef<FoliageGlassScene | null>(null)
  const [options] = useCanvasFoliagePreference()
  const latest = React.useRef({ zoom, offset, options })
  latest.current = { zoom, offset, options }
  const [status, setStatus] = React.useState<'loading' | 'ready' | 'fallback'>('loading')
  React.useEffect(() => {
    let cancelled = false, detach = () => {}, unsubscribe = () => {}
    let owned: FoliageGlassScene | null = null
    const stage = host.current?.closest<HTMLElement>('.generation-canvas-v2__stage')
    void import('../../../visuals/foliageGlassScene').then(({ createFoliageGlassScene }) => {
      if (cancelled || !host.current || !stage) return
      let ready = false
      owned = createFoliageGlassScene(host.current, { onStatus: next => {
        ready = next === 'ready'
        if (!cancelled) { setStatus(next); if (!ready) detach() }
      } })
      scene.current = owned
      if (!ready) return
      owned.setView(latest.current.options.viewX, latest.current.options.viewY)
      const sync = () => owned?.setViewport(liveViewport?.read() ?? latest.current)
      sync()
      unsubscribe = liveViewport?.subscribe(sync) ?? (() => {})
      detach = attachFoliageCanvasMotion(stage, owned, () => latest.current.options)
    }).catch(() => { if (!cancelled) setStatus('fallback') })
    return () => { cancelled = true; detach(); unsubscribe(); owned?.dispose(); if (scene.current === owned) scene.current = null }
  }, [liveViewport])
  React.useEffect(() => { scene.current?.setView(options.viewX, options.viewY) }, [options.viewX, options.viewY])
  React.useEffect(() => { if (!liveViewport) scene.current?.setViewport({ zoom, offset }) }, [liveViewport, zoom, offset])
  return <>
    <div className="canvas-foliage" ref={host} aria-hidden="true" data-foliage-scene={status} />
    {status === 'fallback' && <span className="canvas-foliage__fallback" role="status">{t('generationCommon.canvasAppearance.foliageFallback')}</span>}
  </>
}
