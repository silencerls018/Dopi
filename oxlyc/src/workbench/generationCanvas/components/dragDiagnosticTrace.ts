/** Temporary, bounded, memory-only diagnostics. Never records project/media content. */
type ScriptTiming = {
  duration: number
  sourceURL?: string
  sourceFunctionName?: string
  invoker?: string
  forcedStyleAndLayoutDuration?: number
}
type FrameTiming = PerformanceEntry & {
  renderStart?: number
  styleAndLayoutStart?: number
  scripts?: ScriptTiming[]
}

export function overlapsDrag(entry: Pick<PerformanceEntry, 'startTime' | 'duration'>, start: number, end: number): boolean {
  return entry.startTime <= end && entry.startTime + entry.duration >= start
}

export function createDragDiagnosticTrace() {
  const entries: FrameTiming[] = []
  const observers: PerformanceObserver[] = []
  const supported = typeof PerformanceObserver === 'undefined' ? [] : PerformanceObserver.supportedEntryTypes
  const collect = (batch: PerformanceEntry[]) => {
    entries.push(...batch as FrameTiming[])
    if (entries.length > 160) entries.splice(0, entries.length - 160)
  }
  for (const type of ['long-animation-frame', 'longtask']) {
    if (!supported.includes(type)) continue
    const observer = new PerformanceObserver((list) => collect(list.getEntries()))
    observer.observe({ type, buffered: false })
    observers.push(observer)
  }
  return {
    summarize(start: number, end: number): string {
      observers.forEach((observer) => collect(observer.takeRecords()))
      const relevant = entries.filter((entry) => overlapsDrag(entry, start, end))
      const frames = relevant.filter((entry) => entry.entryType === 'long-animation-frame')
      const tasks = relevant.filter((entry) => entry.entryType === 'longtask')
      const worst = frames.reduce<FrameTiming | undefined>((a, b) => !a || b.duration > a.duration ? b : a, undefined)
      const scripts = (worst?.scripts || []).slice().sort((a, b) => b.duration - a.duration)
      const script = scripts[0]
      const rendering = worst?.renderStart ? Math.max(0, worst.startTime + worst.duration - worst.renderStart) : 0
      const forced = scripts.reduce((sum, item) => sum + (item.forcedStyleAndLayoutDuration || 0), 0)
      const summary = `长帧 ${frames.length} 次，最长 ${(worst?.duration || 0).toFixed(1)}ms；长任务 ${tasks.length} 次；渲染阶段 ${rendering.toFixed(1)}ms；脚本内强制布局 ${forced.toFixed(1)}ms`
      // Rendering includes more than layout; missing attribution does not prove GPU/OS fault.
      const source = script ? `；最耗时脚本 ${script.sourceFunctionName || script.invoker || '匿名'} ${script.duration.toFixed(1)}ms（${script.sourceURL?.split('/').pop()?.split('?')[0] || '未提供来源'}）` : '；未捕获脚本归因（不能据此排除脚本或调度问题）'
      return supported.includes('long-animation-frame') ? summary + source : '当前运行时不支持长帧归因；' + summary
    },
    dispose() { observers.forEach((observer) => observer.disconnect()); entries.length = 0 },
  }
}
