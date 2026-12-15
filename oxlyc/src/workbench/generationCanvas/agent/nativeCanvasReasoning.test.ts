import { describe, expect, it } from 'vitest'
import { nativeCanvasReasoning, reasoningEffortLabel } from './nativeCanvasReasoning'

describe('native canvas reasoning selection', () => {
  it('keeps ZCode thinking switches distinct from numeric reasoning levels', () => {
    const model = { reasoningEfforts: ['enabled', 'disabled'], defaultReasoningEffort: 'enabled' }
    const selection = nativeCanvasReasoning(model, 'disabled')
    expect(selection.efforts.map(reasoningEffortLabel)).toEqual(['关闭', '开启'])
    expect(selection.value).toBe('disabled')
    expect(selection.recommended).toBe('enabled')
  })
  it('preserves explicit intent for the caller to reject after model capabilities change', () => {
    expect(nativeCanvasReasoning({ reasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium' }, 'low').value).toBe('low')
    expect(nativeCanvasReasoning({ reasoningEfforts: ['high'], defaultReasoningEffort: 'high' }, 'low').value).toBe('low')
    expect(nativeCanvasReasoning({}, 'low').value).toBe('low')
  })
  it('never invents an adjustable range or claims an unknown default', () => {
    expect(nativeCanvasReasoning(undefined, 'ultra')).toEqual({ efforts: [], recommended: undefined, value: undefined })
    expect(nativeCanvasReasoning({ reasoningEfforts: ['low', 'high'], defaultReasoningEffort: 'medium' })).toEqual({
      efforts: ['low', 'high'], recommended: undefined, value: undefined,
    })
    expect(nativeCanvasReasoning({ reasoningEfforts: ['high', 'high'] })).toEqual({ efforts: ['high'], recommended: undefined, value: 'high' })
    expect(nativeCanvasReasoning({ reasoningEfforts: ['max', 'low', 'high'] }).efforts).toEqual(['low', 'high', 'max'])
  })
})
