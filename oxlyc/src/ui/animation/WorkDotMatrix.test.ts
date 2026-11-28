import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_WORK_DOTS } from './workDotMatrixModel'
import { WorkDotMatrix } from './WorkDotMatrix'

const state = vi.hoisted(() => ({ performance: false, enabled: true }))
vi.mock('../../media/canvasPerformanceStore', () => ({
  useCanvasPerformanceStore: (selector: (s: { enabled: boolean }) => boolean) => selector({ enabled: state.performance }),
}))
vi.mock('./workDotMatrixPreference', () => ({
  useWorkDotPreference: () => ({ ...DEFAULT_WORK_DOTS, enabled: state.enabled }),
}))
beforeEach(() => { state.performance = false; state.enabled = true })
describe('work status autoplay without hovering', () => {
  it('animates status marks without any pointer input', () => {
    expect(renderToStaticMarkup(createElement(WorkDotMatrix, { autoplay: true }))).toContain('data-animated="true"')
  })
  it('leaves ordinary icons hover-driven', () => {
    expect(renderToStaticMarkup(createElement(WorkDotMatrix))).toContain('data-animated="false"')
  })
  it('stops inactive status marks', () => {
    expect(renderToStaticMarkup(createElement(WorkDotMatrix, { autoplay: true, active: false }))).toContain('data-animated="false"')
  })
  it('honors performance mode and the animation preference', () => {
    state.performance = true
    expect(renderToStaticMarkup(createElement(WorkDotMatrix, { autoplay: true }))).toContain('data-animated="false"')
    state.performance = false
    state.enabled = false
    expect(renderToStaticMarkup(createElement(WorkDotMatrix, { autoplay: true }))).toContain('data-animated="false"')
  })
})
