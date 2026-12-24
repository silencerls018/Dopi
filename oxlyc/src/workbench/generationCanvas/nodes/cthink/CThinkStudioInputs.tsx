import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import { IconFolderOpen, IconTrash, IconUpload } from '@tabler/icons-react'
import type { SimpaiSchemaParam } from '../../../../desktop/simpaiBridgeTypes'
import type { CThinkUploadAsset } from './simpaiRunPayload'
import type { CThinkMediaSlot } from './cthinkStudioModel'
import { bilingualChoice, bilingualLabel } from './simpaiLabels'

export function ParamControl({
  param,
  value,
  onChange,
  translations,
}: {
  param: SimpaiSchemaParam
  value: unknown
  onChange: (value: unknown) => void
  translations: Record<string, string>
}) {
  if (param.visible === false || param.interactive === false) return null
  const inputClass =
    'h-9 w-full min-w-0 max-w-full rounded-lg border border-white/10 bg-black/30 px-3 text-sm text-white outline-none focus:border-oxlyc-media-accent/70'
  if (param.type === 'choice')
    return (
      <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
        <span>{bilingualLabel(param.label || param.key, translations)}</span>
        <select
          aria-label={bilingualLabel(param.label || param.key, translations)}
          className={inputClass}
          value={String(value ?? '')}
          onChange={(event) => onChange(event.target.value)}
        >
          {(param.choices || []).map((item) => (
            <option key={String(item)} value={String(item)}>
              {bilingualChoice(item, translations)}
            </option>
          ))}
        </select>
      </label>
    )
  if (param.type === 'textarea')
    return (
      <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
        <span>{bilingualLabel(param.label || param.key, translations)}</span>
        <textarea
          className="min-h-24 w-full min-w-0 resize-y rounded-lg border border-white/10 bg-black/30 p-3 text-sm text-white outline-none focus:border-oxlyc-media-accent/70"
          value={String(value ?? '')}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    )
  if (param.type === 'checkbox')
    return (
      <label className="flex items-center gap-2 text-sm text-white/75">
        <input type="checkbox" checked={Boolean(value)} onChange={(event) => onChange(event.target.checked)} />
        {bilingualLabel(param.label || param.key, translations)}
      </label>
    )
  if (param.type === 'number' && Number.isFinite(param.min) && Number.isFinite(param.max)) {
    const numericValue = Number(value ?? param.default ?? param.min ?? 0)
    const span = Number(param.max) - Number(param.min)
    const numericStep = param.step || (span <= 1 ? 0.01 : span <= 10 ? 0.1 : 1)
    return (
      <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
        <span className="flex items-center justify-between gap-3">
          <span>{bilingualLabel(param.label || param.key, translations)}</span>
          <input
            className="h-8 w-24 shrink-0 rounded-lg border border-white/10 bg-black/30 px-2 text-right text-xs text-white outline-none focus:border-oxlyc-media-accent/70"
            type="number"
            min={param.min}
            max={param.max}
            step={numericStep}
            value={numericValue}
            onChange={(event) => onChange(Number(event.target.value))}
          />
        </span>
        <input
          className="h-2 w-full cursor-pointer accent-cyan-400"
          type="range"
          min={param.min}
          max={param.max}
          step={numericStep}
          value={numericValue}
          onChange={(event) => onChange(Number(event.target.value))}
        />
      </label>
    )
  }
  return (
    <label className="grid min-w-0 gap-1.5 break-words text-xs text-white/55">
      <span>{bilingualLabel(param.label || param.key, translations)}</span>
      <input
        className={inputClass}
        type={param.type === 'number' ? 'number' : 'text'}
        min={param.min}
        max={param.max}
        step={param.step}
        value={String(value ?? '')}
        onChange={(event) => onChange(param.type === 'number' ? Number(event.target.value) : event.target.value)}
      />
    </label>
  )
}

export function UploadSlotCard({
  slot,
  asset,
  onLocal,
  onBrowse,
  onRemove,
}: {
  slot: CThinkMediaSlot
  asset?: CThinkUploadAsset
  onLocal: (file: File) => void
  onBrowse: () => void
  onRemove: () => void
}) {
  useTranslation()
  const accept = `${slot.kind}/*`
  return (
    <div className="min-w-0 overflow-hidden rounded-xl border border-oxlyc-media-accent/15 bg-oxlyc-media-accent/[.035]">
      <div className="relative grid min-h-28 place-items-center overflow-hidden bg-black/20 p-3 text-center">
        {asset?.dataUrl && slot.kind === 'image' ? (
          <img src={asset.dataUrl} alt="" className="absolute inset-0 size-full object-cover opacity-75" />
        ) : null}
        {asset?.dataUrl && slot.kind === 'video' ? (
          <video src={asset.dataUrl} muted className="absolute inset-0 size-full object-cover opacity-75" />
        ) : null}
        <div className="relative min-w-0 max-w-full break-words rounded-lg bg-black/55 px-3 py-2 backdrop-blur-sm">
          <div className="text-sm text-white">
            {slot.label}
            {slot.required ? <span className="ml-1 text-oxlyc-media-warning">{uiText('required')}</span> : null}
          </div>
          <div className="mt-1 max-w-48 truncate text-xs text-white/45">{asset?.name || '尚未选择素材'}</div>
        </div>
        {asset ? (
          <button
            className="absolute right-2 top-2 rounded-lg bg-black/65 p-1.5 text-white/55 hover:text-oxlyc-media-danger"
            onClick={onRemove}
          >
            <IconTrash size={15} />
          </button>
        ) : null}
      </div>
      <div className="grid grid-cols-2 border-t border-white/10">
        <label className="flex h-10 cursor-pointer items-center justify-center gap-2 border-r border-white/10 text-xs text-white/65 hover:bg-white/5 hover:text-oxlyc-media-accent">
          <IconUpload size={15} /> {uiText('uploadFile')}<input
            type="file"
            accept={accept}
            className="hidden"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              if (file) onLocal(file)
              event.currentTarget.value = ''
            }}
          />
        </label>
        <button
          className="flex h-10 items-center justify-center gap-2 text-xs text-white/65 hover:bg-white/5 hover:text-oxlyc-media-accent"
          onClick={onBrowse}
        >
          <IconFolderOpen size={15} /> {uiText('browseProjectAssets')}</button>
      </div>
    </div>
  )
}
