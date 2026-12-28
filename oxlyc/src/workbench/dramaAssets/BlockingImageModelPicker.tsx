import { useTranslation } from 'react-i18next'
import type { ModelOption } from '../../config/models'
import { useMemo } from 'react'
import { fixedGenerationOutputCount } from '../generationCanvas/nodes/generationVariantCount'
import { comfyWorkflowTakesPrompt } from '../generationCanvas/runner/promptRequirement'
import { useDramaImageParameters } from './useDramaImageParameters'
import { buildBlockingModelInputs } from './blockingModelInputs'

const modelId = (option: ModelOption) => JSON.stringify([option.vendor, option.value])

export function useBlockingImageModel(slots: readonly ('A' | 'B')[]) {
  const { t } = useTranslation()
  const { barProps, model, unsupportedReferences } = useDramaImageParameters(slots.map(slot => slot === 'A' ? 0 : 1))
  const selected = barProps.selectedModelOption
  const wire = useMemo(() => {
    if (!selected) return {}
    try { return { inputs: buildBlockingModelInputs(selected) } }
    catch (error) { return { error: error instanceof Error ? error.message : String(error) } }
  }, [selected])
  const multipleOutputs = (fixedGenerationOutputCount(selected?.meta) ?? 1) > 1
  const acceptsPrompt = comfyWorkflowTakesPrompt(selected?.meta) !== false
  const problem = wire.error || (selected && (unsupportedReferences || slots.some(slot => !wire.inputs?.[slot])) ? slots.includes('B') ? t('runtime.sceneBlocking.referenceModel') : t('runtime.sceneBlocking.textToImageModel')
    : multipleOutputs ? t('runtime.sceneBlocking.singleImageModel') : !acceptsPrompt ? t('runtime.sceneBlocking.promptModel') : '')
  const picker = <div className="blocking-model-picker">
    <label>{t('runtime.sceneBlocking.imageModel')}
      <select value={selected ? modelId(selected) : ''} onChange={event => {
        const option = barProps.modelOptions.find(item => modelId(item) === event.target.value)
        if (option) barProps.onModelChange(option.value, option.vendor)
      }} disabled={!barProps.modelOptions.length}>
        {!selected && <option value="">{barProps.modelOptions.length ? t('runtime.sceneBlocking.chooseImageModel') : t('runtime.sceneBlocking.noModel')}</option>}
        {barProps.modelOptions.map(option => <option key={modelId(option)} value={modelId(option)}>{option.label}{option.vendorName ? ' · ' + option.vendorName : ''}</option>)}
      </select>
    </label>
    {(problem || !barProps.modelOptions.length) && <small>{problem || barProps.modelCatalogStatus.message}</small>}
  </div>
  return { model: !problem && model?.vendor ? { ...model, vendor: model.vendor } : null, modelInputs: wire.inputs, picker }
}
