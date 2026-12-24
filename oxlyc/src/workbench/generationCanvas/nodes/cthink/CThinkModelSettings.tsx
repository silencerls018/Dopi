import { uiText } from '../../../../../electron/i18n/uiText'
import type { Dispatch, SetStateAction } from 'react'
import type { SimpaiBridge, SimpaiPreset } from '../../../../desktop/simpaiBridgeTypes'
import { CThinkLoraPanel } from './CThinkLoraPanel'
import { cthinkText } from './cthinkText'

function choiceValue(value: unknown): string {
  const raw = String(value ?? '')
  const divider = raw.indexOf('|')
  return divider >= 0 ? raw.slice(0, divider) : raw
}

const modelSelects = [
  ['base_model', '基础模型 / Base Model', 'model_filenames'],
  ['refiner_model', '精修模型 / Refiner', 'refiner_filenames'],
  ['clip_model', '文本编码器 / CLIP', 'clip_filenames'],
  ['vae', '变分编码器 / VAE', 'vae_filenames'],
  ['upscale_model', '放大模型 / Upscale Model', 'upscale_model_filenames'],
] as const

export function CThinkModelSettings({
  bridge,
  selected,
  modelCatalog,
  modelOverrides,
  setModelOverrides,
}: {
  bridge?: SimpaiBridge
  selected: SimpaiPreset
  modelCatalog: Record<string, unknown>
  modelOverrides: Record<string, unknown>
  setModelOverrides: Dispatch<SetStateAction<Record<string, unknown>>>
}) {
  const defaultLoras = Array.isArray(selected.models_config?.loras)
    ? (selected.models_config.loras as Array<Record<string, unknown>>)
    : []
  const overrideLoras = Array.isArray(modelOverrides.loras)
    ? (modelOverrides.loras as Array<Record<string, unknown>>)
    : []
  const effectiveLoras = Array.from(
    { length: Math.max(10, defaultLoras.length, overrideLoras.length) },
    (_, index) => overrideLoras[index] || defaultLoras[index] || { enabled: true, model: 'None', weight: 1 },
  )
  const updateLora = (index: number, patch: Record<string, unknown>) =>
    setModelOverrides((current) => {
      const currentOverrides = Array.isArray(current.loras) ? (current.loras as Array<Record<string, unknown>>) : []
      const loras = Array.from({ length: effectiveLoras.length }, (_, itemIndex) => ({
        ...(currentOverrides[itemIndex] || defaultLoras[itemIndex] || { enabled: true, model: 'None', weight: 1 }),
      }))
      loras[index] = { ...loras[index], ...patch }
      return { ...current, loras }
    })

  return (
    <>
      <details className="min-w-0 rounded-lg border border-white/10 p-3">
        <summary className="cursor-pointer text-sm text-white/75">{uiText('modelConfiguration')}</summary>
        <div className="mt-3 grid min-w-0 gap-3">
          {modelSelects.map(([key, label, catalogKey]) => {
            const choices = Array.isArray(modelCatalog[catalogKey])
              ? (modelCatalog[catalogKey] as unknown[])
              : []
            const defaults = selected.models_config || {}
            return (
              <label key={key} className="grid min-w-0 gap-1 text-xs text-white/45">
                <span>{label}</span>
                <select
                  className="h-9 w-full min-w-0 max-w-full rounded-lg border border-white/10 bg-oxlyc-media-surface px-2 text-xs text-white"
                  value={String(modelOverrides[key] ?? defaults[key] ?? '')}
                  onChange={(event) =>
                    setModelOverrides((current) => ({ ...current, [key]: choiceValue(event.target.value) }))
                  }
                >
                  {choices.length ? (
                    choices.map((item) => (
                      <option key={String(item)} value={String(item)}>
                        {cthinkText(item)}
                      </option>
                    ))
                  ) : (
                    <option value={String(defaults[key] || 'None')}>
                      {cthinkText(defaults[key] || 'None')}
                    </option>
                  )}
                </select>
              </label>
            )
          })}
        </div>
      </details>
      <CThinkLoraPanel
        key={`loras-${selected.name}`}
        bridge={bridge}
        names={Array.isArray(modelCatalog.lora_filenames) ? modelCatalog.lora_filenames.map(String) : []}
        loras={effectiveLoras}
        onChange={updateLora}
      />
    </>
  )
}
