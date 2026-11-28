import { afterEach, expect, it, vi } from 'vitest'
import { performance } from 'node:perf_hooks'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createVisibleCanvasNodesSelector, getVisibleCanvasNodesForRender } from '../workbench/generationCanvas/components/useCanvasViewport'
import { CanvasMinimap } from '../workbench/generationCanvas/components/CanvasMinimap'
import { deriveStableCanvasAssets } from '../workbench/assets/useAssetPool'
import { createGenerationNode } from '../workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore } from '../workbench/generationCanvas/store/generationCanvasStore'
import { installCanvasPreviewScheduler, setCanvasPerformanceMode } from './canvasPerformanceStore'

// Opt-in audit only. Synthetic CPU measurements, never an FPS assertion.
vi.mock('../desktop/bridge', () => ({ getDesktopBridge: () => ({ previewCache: {
  lookup: async (jobs: { url: string }[]) => jobs.map((job) => ({ url: `cached:${job.url}` })),
  info: async () => ({ retainOnDisable: true }),
} }) }))

afterEach(async () => {
  await setCanvasPerformanceMode(false)
  vi.unstubAllGlobals()
})

function measure(run: () => unknown, repetitions = 100) {
  for (let index = 0; index < 10; index++) run()
  const samples = Array.from({ length: repetitions }, () => {
    const start = performance.now()
    run()
    return performance.now() - start
  }).sort((a, b) => a - b)
  return { medianMs: samples[Math.floor(samples.length / 2)], p95Ms: samples[Math.floor(samples.length * 0.95)] }
}

it.skipIf(process.env.OXLYC_CANVAS_AUDIT !== '1')('measures canvas scaling without loading user projects or media', async () => {
  vi.stubGlobal('window', new EventTarget())
  const rows = []
  for (const count of [100, 1000, 5000, 10000]) {
    const nodes = Array.from({ length: count }, (_, index) => ({
      ...createGenerationNode({ id: `audit-${index}`, kind: index % 3 === 2 ? 'audio' : 'asset',
        x: (index % 100) * 440, y: Math.floor(index / 100) * 360 }),
      categoryId: 'shots',
      result: { id: `result-${index}`, type: (['image', 'video', 'audio'] as const)[index % 3],
        url: `oxlyc-local://asset/audit/media-${index}`, createdAt: 1 },
    }))
    const viewport = { nodes, zoom: 1, offset: { x: 0, y: 0 }, stageSize: { width: 1200, height: 800 } }
    const a = getVisibleCanvasNodesForRender(viewport)
    const b = getVisibleCanvasNodesForRender({ ...viewport, offset: { x: -1, y: 0 } })
    expect(a.map((node) => node.id)).toEqual(b.map((node) => node.id))
    expect(a).not.toBe(b)
    const selectVisible = createVisibleCanvasNodesSelector()
    const stable = selectVisible(viewport)
    expect(selectVisible({ ...viewport, offset: { x: -1, y: 0 } })).toBe(stable)
    const viewportScan = measure(() => getVisibleCanvasNodesForRender(viewport))
    const previousAssets = deriveStableCanvasAssets(nodes, [])
    const unchangedAssetPoolDerivation = measure(() => deriveStableCanvasAssets(nodes, previousAssets))
    expect(deriveStableCanvasAssets(nodes, previousAssets)).toBe(previousAssets)

    const markup = renderToStaticMarkup(React.createElement(CanvasMinimap, {
      nodes, selectedIds: new Set<string>(), zoom: 1, offset: viewport.offset,
      stageSize: viewport.stageSize, onJumpToCanvasPoint: () => {},
    }))
    const minimapNodeElements = (markup.match(/ring-1 ring-oxlyc-paper/g) || []).length
    expect(minimapNodeElements).toBe(0)
    expect((markup.match(/data-minimap-raster="true"/g) || []).length).toBe(1)

    useGenerationCanvasStore.setState({ nodes })
    // Freeze/warm the fixtures before timing; this only changes the array identity.
    const update = () => useGenerationCanvasStore.setState({ nodes: [...nodes] })
    const cleanup = installCanvasPreviewScheduler()
    try {
      const modeOffNodeArrayUpdate = measure(update)
      await setCanvasPerformanceMode(true)
      // Drain mocked cache lookups; no FFmpeg or real media is involved.
      for (let index = 0; index < 300; index++) await Promise.resolve()
      const modeOnNodeArrayUpdate = measure(update)
      rows.push({ count, visibleCount: a.length, minimapNodeElements, viewportScan,
        unchangedAssetPoolDerivation, modeOffNodeArrayUpdate, modeOnNodeArrayUpdate })
    } finally {
      cleanup()
      await setCanvasPerformanceMode(false)
    }
  }
  const report = {
    measuredAt: new Date().toISOString(), cpu: os.cpus()[0]?.model, nodeVersion: process.version,
    scope: 'Node/Vitest synthetic CPU and generated minimap markup; no browser frames, GPU, media decoding, or disk IO measured. Same visible region, mixed node kinds, mocked cache hits. Update timings include array copying/store work.',
    rows,
  }
  const output = path.resolve(process.env.OXLYC_CANVAS_AUDIT_OUTPUT || 'docs/archive/audit/2026-09-05-canvas-performance-benchmark.json')
  fs.writeFileSync(output, JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
}, 60000)
