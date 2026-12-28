import { uiText } from '../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { createPortal } from 'react-dom'
import { createDragDiagnosticTrace } from './dragDiagnosticTrace'

/** Diagnostic only: portal outside the scaled canvas, raw DOM movement, no store. */
export function DragDiagnosticPanel(): React.JSX.Element {
  useTranslation()
  const [report, setReport] = React.useState('拖动空节点或蓝色方块，松手显示测量结果')
  const [attribution, setAttribution] = React.useState('等待拖动：记录长帧归因，不改变拖动逻辑')
  const block = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const trace = createDragDiagnosticTrace()
    let reportTimer: ReturnType<typeof setTimeout> | undefined
    let downDuration = 0
    let firstMoveDelay: number | null = null
    let downInputDelay = 0
    let frame = 0
    let sample: { name: string; start: number; last: number; frames: number[]; delays: number[] } | null = null
    let position: { x: number; y: number; left: number; top: number } | null = null
    const tick = () => {
      if (!sample) return
      const now = performance.now()
      if (sample.frames.length < 3600) sample.frames.push(now - sample.last)
      sample.last = now
      frame = requestAnimationFrame(tick)
    }
    const down = (event: PointerEvent) => {
      if (event.button !== 0) return
      const target = event.target as HTMLElement
      const independent = target === block.current
      if (!independent && !target.closest('[data-diagnostic-empty-node]')) return
      cancelAnimationFrame(frame)
      const now = performance.now()
      if (reportTimer) clearTimeout(reportTimer)
      firstMoveDelay = null
      downInputDelay = Math.max(0, now - event.timeStamp)
      sample = { name: independent ? '独立方块' : '画布空节点', start: now, last: now, frames: [], delays: [] }
      if (independent && block.current) {
        position = { x: event.clientX, y: event.clientY, left: block.current.offsetLeft, top: block.current.offsetTop }
        block.current.setPointerCapture(event.pointerId)
        event.preventDefault()
        event.stopPropagation()
      }
      frame = requestAnimationFrame(tick)
      downDuration = performance.now() - now
    }
    const move = (event: PointerEvent) => {
      if (!sample) return
      if (firstMoveDelay === null) firstMoveDelay = performance.now() - sample.start
      const delay = performance.now() - event.timeStamp
      if (delay >= 0 && delay < 60000 && sample.delays.length < 10000) sample.delays.push(delay)
      if (position && block.current) {
        block.current.style.left = `${position.left + event.clientX - position.x}px`
        block.current.style.top = `${position.top + event.clientY - position.y}px`
        event.preventDefault()
        event.stopPropagation()
      }
    }
    const finish = () => {
      if (!sample) return
      cancelAnimationFrame(frame)
      const frames = [...sample.frames].sort((a, b) => a - b)
      const p95 = frames[Math.max(0, Math.ceil(frames.length * 0.95) - 1)] || 0
      let elapsed = 0
      const startup = sample.frames.filter((delta) => { const include = elapsed < 1000; elapsed += delta; return include })
      setReport(`${sample.name}：首秒最大帧间隔 ${Math.max(0, ...startup).toFixed(1)}ms；帧间隔 P95 ${p95.toFixed(1)}ms；输入事件延迟最大 ${Math.max(0, ...sample.delays).toFixed(1)}ms；${frames.length} 帧样本`)
      const start = sample.start
      const end = performance.now()
      setAttribution('正在汇总本次拖动归因…')
      const stages = `按下事件延迟 ${downInputDelay.toFixed(1)}ms；测试按下处理 ${downDuration.toFixed(1)}ms；按下至首次移动 ${(firstMoveDelay || 0).toFixed(1)}ms（包含人为停留）`
      // Let the final frame's observer delivery finish; no React updates during movement.
      reportTimer = setTimeout(() => setAttribution(`${stages}。${trace.summarize(start, end)}`), 250)
      sample = null
      position = null
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', finish, true)
    window.addEventListener('pointercancel', finish, true)
    window.addEventListener('blur', finish)
    return () => {
      if (reportTimer) clearTimeout(reportTimer)
      trace.dispose()
      cancelAnimationFrame(frame)
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', finish, true)
      window.removeEventListener('pointercancel', finish, true)
      window.removeEventListener('blur', finish)
    }
  }, [])
  return createPortal(<>
    <div style={{ position: 'fixed', left: 100, top: 90, zIndex: 100000, background: '#172033', color: 'white', padding: 10, maxWidth: 700, pointerEvents: 'none' }}>
      {uiText('group8IsolatedDragComparisonDiagnosticTest')}<br />{report}<br />{attribution}<br />{uiText('theseAreJavascriptSchedulingMetricsNotActualScreen')}</div>
    <div ref={block} data-independent-drag-probe="true" style={{ position: 'fixed', left: 140, top: 200, width: 180, height: 90, background: '#2463a0', color: 'white', padding: 12, zIndex: 100001, touchAction: 'none', userSelect: 'none', cursor: 'default' }}>{uiText('dragMeIsolatedBlock')}<br />{uiText('bypassesCanvasAndNodeStorage')}</div>
  </>, document.body)
}
