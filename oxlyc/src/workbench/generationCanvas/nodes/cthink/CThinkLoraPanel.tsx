import { uiText } from '../../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { cthinkText } from './cthinkText'
import { IconPhoto, IconPlus, IconX } from '@tabler/icons-react'
import type { SimpaiBridge, SimpaiLoraDetails } from '../../../../desktop/simpaiBridgeTypes'
import { cthinkLoraChoices } from './cthinkLoraChoices'

type Lora = Record<string, unknown>
const PAGE_SIZE = 20
const buttonClass = 'rounded border border-white/15 px-2 py-1 text-xs hover:bg-white/10 disabled:opacity-40'

export function CThinkLoraPanel({
  bridge,
  names,
  loras,
  onChange,
}: {
  bridge?: SimpaiBridge
  names: string[]
  loras: Lora[]
  onChange: (index: number, patch: Lora) => void
}) {
  useTranslation()
  const [details, setDetails] = React.useState<Record<string, SimpaiLoraDetails & { previewLoaded?: boolean }>>({})
  const [indexedNames, setIndexedNames] = React.useState('')
  const [query, setQuery] = React.useState('')
  const [page, setPage] = React.useState(0)
  const [picking, setPicking] = React.useState<number | null>(null)
  const [error, setError] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const selected = loras
    .map((lora, index) => ({ lora, index }))
    .filter(({ lora }) => lora.model && lora.model !== 'None')
  const namesSignature = JSON.stringify([...new Set(names)].filter((name) => name !== 'None'))
  const indexing = indexedNames !== namesSignature
  React.useEffect(() => {
    let disposed = false
    setPage(0)
    const index = async () => {
      if (!bridge?.loraDetails) {
        setIndexedNames(namesSignature)
        return
      }
      try {
        const all = JSON.parse(namesSignature) as string[]
        for (let offset = 0; offset < all.length; offset += 80) {
          const items = await bridge.loraDetails({ names: all.slice(offset, offset + 80), includePreview: false })
          if (disposed) return
          setDetails((current) => {
            const next = { ...current }
            for (const item of items)
              next[item.name] = { ...current[item.name], ...item, preview: current[item.name]?.preview || item.preview }
            return next
          })
        }
      } catch (reason) {
        if (!disposed) setError(`读取 LoRA 封面信息失败：${String(reason)}`)
      } finally {
        if (!disposed) setIndexedNames(namesSignature)
      }
    }
    void index()
    return () => {
      disposed = true
    }
  }, [bridge, namesSignature])
  const available = cthinkLoraChoices(names, details, query)
  const currentPage = Math.min(page, Math.max(0, Math.ceil(available.length / PAGE_SIZE) - 1))
  const pageNames = available.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE)
  const requested = JSON.stringify([
    ...new Set([
      ...selected.map(({ lora }) => String(lora.model)),
      ...(picking !== null && !indexing ? pageNames : []),
    ]),
  ])
  React.useEffect(() => {
    let disposed = false
    const missing = (JSON.parse(requested) as string[]).filter((name) => !details[name]?.previewLoaded)
    if (!missing.length || !bridge?.loraDetails) return
    void bridge
      .loraDetails({ names: missing })
      .then((items) => {
        if (!disposed)
          setDetails((current) => ({
            ...current,
            ...Object.fromEntries(items.map((item) => [item.name, { ...item, previewLoaded: true }])),
          }))
      })
      .catch((reason) => {
        if (!disposed) setError(String(reason))
      })
    return () => {
      disposed = true
    }
  }, [bridge, requested]) // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (name: string, patch: { chooseImage?: boolean; displayName?: string }) => {
    if (!bridge?.saveLora) {
      setError('请重新构建并重启桌面应用，以启用 LoRA 封面配置。')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = await bridge.saveLora({ name, ...patch })
      if (result.item) setDetails((current) => ({ ...current, [name]: { ...result.item!, previewLoaded: true } }))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const preview = (name: string) =>
    details[name]?.preview ? (
      <img
        src={details[name].preview}
        alt={details[name]?.displayName || name}
        className="h-28 w-24 shrink-0 rounded-md object-cover"
        loading="lazy"
      />
    ) : (
      <span className="grid h-28 w-24 shrink-0 place-content-center gap-2 rounded-md bg-white/5 text-center text-micro text-white/35">
        <IconPhoto className="mx-auto" />
        {uiText('noImageConfigured')}</span>
    )

  return (
    <details open className="min-w-0 rounded-lg border border-white/10 p-3">
      <summary className="cursor-pointer text-sm text-oxlyc-media-success">{uiText('lora')}{selected.length} {uiText('selected2')}</summary>
      <div className="mt-3 grid min-w-0 gap-3">
        {selected.map(({ lora, index }) => {
          const name = String(lora.model)
          return (
            <div key={index} className="grid min-w-0 gap-2 rounded-lg border border-white/10 p-2">
              <button type="button" className="flex min-w-0 gap-3 text-left" onClick={() => setPicking(index)}>
                {preview(name)}
                <span className="min-w-0 self-center">
                  <span className="block break-words text-sm">
                    {cthinkText(details[name]?.displayName || name.replace(/\.[^.]+$/, ''))}
                  </span>
                  <span className="mt-1 block break-all text-micro text-white/40">{cthinkText(name)}</span>
                  <span className="mt-2 block text-xs text-oxlyc-media-success">{uiText('clickToReplaceLora')}</span>
                </span>
              </button>
              <label className="flex items-center gap-2 text-xs text-white/65">
                {uiText('displayNameUsageNotes')}<input
                  key={`${name}-${details[name]?.displayName || ''}`}
                  aria-label={uiText('displayNameOrUsageNotes', { value1: name })}
                  className="h-8 min-w-0 flex-1 rounded bg-black/30 px-2"
                  defaultValue={details[name]?.displayName || ''}
                  maxLength={160}
                  placeholder={uiText('forExampleInkWashCharacterStyle')}
                  disabled={busy}
                  onBlur={(event) => {
                    if (event.target.value.trim() !== (details[name]?.displayName || ''))
                      void save(name, { displayName: event.target.value })
                  }}
                />
              </label>
              <div className="grid min-w-0 gap-2 text-xs">
                <label className="flex items-center justify-between gap-2">
                  <span>{uiText('weight')}</span>
                  <input
                    aria-label={uiText('loraWeight', { value1: index + 1 })}
                    className="h-8 w-16 rounded bg-black/30 px-2"
                    type="number"
                    step="0.05"
                    min="-5"
                    max="5"
                    disabled={lora.enabled === false}
                    value={Number(lora.weight ?? 1)}
                    onChange={(event) => onChange(index, { weight: Number(event.target.value) })}
                  />
                </label>
                <input
                  aria-label={uiText('loraWeightSlider', { value1: index + 1 })}
                  className="h-4 w-full min-w-0 cursor-pointer accent-emerald-300 disabled:opacity-40"
                  type="range"
                  min="-2"
                  max="2"
                  step="0.05"
                  disabled={lora.enabled === false}
                  value={Math.max(-2, Math.min(2, Number(lora.weight ?? 1)))}
                  onChange={(event) => onChange(index, { weight: Number(event.target.value) })}
                />
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={lora.enabled !== false}
                    onChange={(event) => onChange(index, { enabled: event.target.checked })}
                  />
                  {uiText('enable')}</label>
                <button
                  type="button"
                  className={buttonClass}
                  disabled={busy}
                  onClick={() => void save(name, { chooseImage: true })}
                >
                  {uiText('setImage')}</button>
                <button
                  type="button"
                  aria-label={uiText('remove', { value1: name })}
                  className="ml-auto text-white/45"
                  onClick={() => onChange(index, { model: 'None', enabled: false })}
                >
                  <IconX size={15} />
                </button>
              </div>
            </div>
          )
        })}
        <button
          type="button"
          className={`${buttonClass} flex items-center justify-center gap-1`}
          disabled={selected.length >= loras.length}
          onClick={() => {
            setPicking(loras.findIndex((lora) => !lora.model || lora.model === 'None'))
            setPage(0)
          }}
        >
          <IconPlus size={15} />
          {uiText('addLora')}</button>
        {picking !== null ? (
          <div className="grid gap-2 border-t border-white/10 pt-3">
            <p role="status" className="text-xs text-white/45">
              {indexing ? uiText('preparingLoraCovers') : uiText('lorasWithConfiguredCoversAppearFirst')}
            </p>
            <div className="flex items-center gap-2">
              <input
                aria-label={uiText('searchLoras')}
                className="h-9 min-w-0 flex-1 rounded bg-black/30 px-2 text-xs"
                placeholder={uiText('searchNamesOrSavedNotes')}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value)
                  setPage(0)
                }}
              />
              <button type="button" aria-label={uiText('collapseLoraPicker')} onClick={() => setPicking(null)}>
                <IconX size={16} />
              </button>
            </div>
            <div className="grid max-h-[480px] gap-2 overflow-y-auto">
              {!indexing &&
                pageNames.map((name) => (
                  <button
                    type="button"
                    key={name}
                    className="flex min-w-0 items-center gap-3 rounded-lg border border-white/10 p-2 text-left hover:border-oxlyc-media-success/50 hover:bg-white/5"
                    onClick={() => {
                      onChange(picking, { model: name, enabled: true })
                      setPicking(null)
                    }}
                  >
                    {preview(name)}
                    <span className="min-w-0">
                      <span className="block break-words text-sm">
                        {cthinkText(details[name]?.displayName || name.replace(/\.[^.]+$/, ''))}
                      </span>
                      <span className="mt-1 block break-all text-micro text-white/40">{cthinkText(name)}</span>
                    </span>
                  </button>
                ))}
              {!indexing && !available.length ? <p className="text-xs text-white/45">{uiText('noAvailableLorasFound')}</p> : null}
            </div>
            <div className="flex items-center justify-between text-xs text-white/55">
              <button
                type="button"
                className={buttonClass}
                disabled={indexing || currentPage === 0}
                onClick={() => setPage(currentPage - 1)}
              >
                {uiText('previousPage')}</button>
              {currentPage + 1} / {Math.max(1, Math.ceil(available.length / PAGE_SIZE))}
              <button
                type="button"
                className={buttonClass}
                disabled={indexing || (currentPage + 1) * PAGE_SIZE >= available.length}
                onClick={() => setPage(currentPage + 1)}
              >
                {uiText('nextPage')}</button>
            </div>
          </div>
        ) : null}
        {error ? (
          <p role="alert" className="break-words text-xs text-oxlyc-media-danger">
            {cthinkText(error)}
          </p>
        ) : null}
      </div>
    </details>
  )
}
