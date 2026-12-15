import type { ModelOption } from '../../config/models'
import { useMemo } from 'react'
import { fixedGenerationOutputCount } from '../generationCanvas/nodes/generationVariantCount'
import { comfyWorkflowTakesPrompt } from '../generationCanvas/runner/promptRequirement'
import { useDramaImageParameters } from './useDramaImageParameters'
import { buildBlockingModelInputs } from './blockingModelInputs'

const modelId = (option: ModelOption) => JSON.stringify([option.vendor, option.value])

export function useBlockingImageModel(slots: readonly ('A' | 'B')[]) {
  const { barProps, model, unsupportedReferences } = useDramaImageParameters(slots.map(slot => slot === 'A' ? 0 : 1))
  const selected = barProps.selectedModelOption
  const wire = useMemo(() => {
    if (!selected) return {}
    try { return { inputs: buildBlockingModelInputs(selected) } }
    catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
  }, [selected])
  const multipleOutputs = (fixedGenerationOutputCount(selected?.meta) ?? 1) > 1
  const acceptsPrompt = comfyWorkflowTakesPrompt(selected?.meta) !== false
  const problem = wire.error || (selected && (unsupportedReferences || slots.some(slot => !wire.inputs?.[slot])) ? slots.includes('B') ? '请选择支持本场绘图和参考图的模型，走位后会沿用开场图。' : '请选择支持文字直接生图的模型。'
    : multipleOutputs ? '请选择支持每次生成一张图片的模型。' : !acceptsPrompt ? '请选择支持绘图提示词的模型。' : '')
  const picker = <div className="blocking-model-picker">
    <label>图片模型
      <select value={selected ? modelId(selected) : ''} onChange={event => {
        const option = barProps.modelOptions.find(item => modelId(item) === event.target.value)
        if (option) barProps.onModelChange(option.value, option.vendor)
      }} disabled={!barProps.modelOptions.length}>
        {!selected && <option value="">{barProps.modelOptions.length ? '选择图片模型' : '暂无可用模型'}</option>}
        {barProps.modelOptions.map(option => <option key={modelId(option)} value={modelId(option)}>{option.label}{option.vendorName ? ' · ' + option.vendorName : ''}</option>)}
      </select>
    </label>
    {(problem || !barProps.modelOptions.length) && <small>{problem || barProps.modelCatalogStatus.message}</small>}
  </div>
  return { model: !problem && model?.vendor ? { ...model, vendor: model.vendor } : null, modelInputs: wire.inputs, picker }
}
