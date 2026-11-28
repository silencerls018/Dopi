import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import {
  IconCheck,
  IconDownload,
  IconPalette,
  IconPlus,
  IconSettings,
  IconTrash,
  IconUpload,
} from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design'
import { cn } from '../../utils/cn'
import { findPromptTextColorRanges, validatePromptTextColorRule } from '../common/promptTextColorHighlight'
import {
  createPromptTextColorRule,
  normalizePromptTextColorRules,
  PROMPT_TEXT_COLOR_PRESETS,
  setPromptTextColorRules,
  usePromptTextColorRules,
  type PromptTextColorRule,
  type PromptTextColorRuleKind,
  type PromptTextColorScope,
} from '../common/promptTextColorPreference'

const DEFAULT_PREVIEW = '人物：阿布卡看向窗外。\n对白：“他不会来了。”'

function RuleColorPicker({ rule, onChange }: { rule: PromptTextColorRule; onChange: (color: string) => void }): JSX.Element {
  const { t } = useTranslation()
  const customInputRef = React.useRef<HTMLInputElement>(null)
  const isPreset = PROMPT_TEXT_COLOR_PRESETS.includes(rule.color as (typeof PROMPT_TEXT_COLOR_PRESETS)[number])
  return (
    <div>
      <div className="mb-1.5 text-micro text-oxlyc-ink-50">{t('settings.general.promptTextColor.color')}</div>
      <div className="flex flex-wrap items-center gap-1.5">
        {PROMPT_TEXT_COLOR_PRESETS.map((color) => (
          <button
            key={color}
            type="button"
            aria-label={color}
            aria-pressed={rule.color.toLowerCase() === color.toLowerCase()}
            onClick={() => onChange(color)}
            className={cn(
              'relative grid size-7 place-items-center rounded-full border transition-transform hover:scale-110',
              rule.color.toLowerCase() === color.toLowerCase() ? 'border-oxlyc-ink shadow-oxlyc-sm' : 'border-white/45',
            )}
            style={{ backgroundColor: color }}
          >
            {rule.color.toLowerCase() === color.toLowerCase() ? <IconCheck size={13} stroke={2.3} className="text-white drop-shadow" /> : null}
          </button>
        ))}
        <input
          ref={customInputRef}
          type="color"
          value={rule.color}
          onChange={(event) => onChange(event.currentTarget.value)}
          className="sr-only"
          tabIndex={-1}
        />
        <button
          type="button"
          onClick={() => customInputRef.current?.click()}
          className={cn(
            'inline-flex h-8 items-center gap-1.5 rounded-oxlyc-sm border px-2.5 text-caption transition-colors',
            !isPreset
              ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-ink'
              : 'border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-60 hover:bg-oxlyc-ink-05',
          )}
        >
          <span className="size-3.5 rounded-full border border-white/50" style={{ backgroundColor: rule.color }} aria-hidden="true" />
          <IconPalette size={14} stroke={1.7} aria-hidden="true" />
          {t('settings.general.promptTextColor.custom')}
        </button>
      </div>
    </div>
  )
}

function PreviewText({ text, rules }: { text: string; rules: readonly PromptTextColorRule[] }): JSX.Element {
  const ranges = React.useMemo(() => findPromptTextColorRanges(text, rules), [rules, text])
  const content: React.ReactNode[] = []
  let cursor = 0
  ranges.forEach((range, index) => {
    if (range.from > cursor) content.push(text.slice(cursor, range.from))
    content.push(<span key={`${range.ruleId}-${range.from}-${index}`} style={{ color: range.color }}>{text.slice(range.from, range.to)}</span>)
    cursor = range.to
  })
  if (cursor < text.length) content.push(text.slice(cursor))
  return <div className="min-h-14 whitespace-pre-wrap rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 py-2 text-body-sm leading-relaxed text-oxlyc-ink">{content}</div>
}

function SmallSwitch({
  checked,
  label,
  onChange,
}: {
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
}): JSX.Element {
  return (
    <label className="flex items-center gap-2 text-caption text-oxlyc-ink-60">
      <DesignSwitch checked={checked} size="sm" onChange={(event) => onChange(event.currentTarget.checked)} />
      {label}
    </label>
  )
}

export function PromptTextColorSection(): JSX.Element {
  const { t } = useTranslation()
  const rules = usePromptTextColorRules()
  const [advanced, setAdvanced] = React.useState(false)
  const [preview, setPreview] = React.useState(DEFAULT_PREVIEW)
  const [message, setMessage] = React.useState<'exported' | 'imported' | 'invalid' | null>(null)
  const importInputRef = React.useRef<HTMLInputElement>(null)

  const updateRule = React.useCallback((id: string, patch: Partial<PromptTextColorRule>) => {
    setPromptTextColorRules(rules.map((rule) => rule.id === id ? { ...rule, ...patch } : rule))
  }, [rules])

  const exportRules = React.useCallback(() => {
    const blob = new Blob([JSON.stringify(rules, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = 'Dopi-prompt-color-rules.json'
    anchor.click()
    URL.revokeObjectURL(url)
    setMessage('exported')
  }, [rules])

  const importRules = React.useCallback(async (file: File | undefined) => {
    if (!file) return
    try {
      const imported = normalizePromptTextColorRules(JSON.parse(await file.text()))
      if (imported.length === 0) throw new Error('empty')
      const stamp = Date.now()
      setPromptTextColorRules([
        ...rules,
        ...imported.map((rule, index) => ({ ...rule, id: `${rule.id}-import-${stamp}-${index}` })),
      ])
      setMessage('imported')
    } catch {
      setMessage('invalid')
    }
  }, [rules])

  return (
    <div className="mt-5 border-t border-oxlyc-line pt-4">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="text-body-sm text-oxlyc-ink">{t('settings.general.promptTextColor.title')}</div>
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={advanced}
            onClick={() => setAdvanced((value) => !value)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-oxlyc-sm border px-2.5 text-caption',
              advanced ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-ink' : 'border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-60',
            )}
          >
            <IconSettings size={14} aria-hidden="true" />
            {t('settings.general.promptTextColor.advanced')}
          </button>
          <button type="button" disabled={rules.length === 0} onClick={exportRules} className="grid size-8 place-items-center rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-50 disabled:opacity-35" aria-label={t('settings.general.promptTextColor.export')}>
            <IconDownload size={14} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => importInputRef.current?.click()} className="grid size-8 place-items-center rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink-50" aria-label={t('settings.general.promptTextColor.import')}>
            <IconUpload size={14} aria-hidden="true" />
          </button>
          <input
            ref={importInputRef}
            type="file"
            accept="application/json,.json"
            className="sr-only"
            onChange={(event) => {
              void importRules(event.currentTarget.files?.[0])
              event.currentTarget.value = ''
            }}
          />
          <button
            type="button"
            onClick={() => setPromptTextColorRules([...rules, createPromptTextColorRule()])}
            className="inline-flex h-8 items-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5 text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink"
          >
            <IconPlus size={14} stroke={1.8} aria-hidden="true" />
            {t('settings.general.promptTextColor.add')}
          </button>
        </div>
      </div>
      <div className="mb-3 text-caption leading-relaxed text-oxlyc-ink-40">{t('settings.general.promptTextColor.hint')}</div>
      {message ? <div className={cn('mb-3 text-micro', message === 'invalid' ? 'text-workbench-danger' : 'text-oxlyc-ink-50')}>{t(`settings.general.promptTextColor.messages.${message}`)}</div> : null}

      {rules.length === 0 ? (
        <div className="rounded-oxlyc-sm border border-dashed border-oxlyc-line px-3 py-4 text-center text-caption text-oxlyc-ink-40">
          {t('settings.general.promptTextColor.empty')}
        </div>
      ) : (
        <div className="space-y-3">
          {rules.map((rule, index) => {
            const validation = validatePromptTextColorRule(rule)
            const kinds: PromptTextColorRuleKind[] = advanced || rule.kind === 'regexp' ? ['range', 'keyword', 'regexp'] : ['range', 'keyword']
            return (
              <div key={rule.id} className="rounded-oxlyc border border-oxlyc-line bg-oxlyc-ink-05/45 p-3">
                <div className="mb-3 flex items-center gap-2">
                  <DesignSwitch checked={rule.enabled} size="sm" onChange={(event) => updateRule(rule.id, { enabled: event.currentTarget.checked })} aria-label={t('settings.general.promptTextColor.ruleNumber', { count: index + 1 })} />
                  <span className="text-caption font-medium text-oxlyc-ink-80">{t('settings.general.promptTextColor.ruleNumber', { count: index + 1 })}</span>
                  {validation === 'invalid-regexp' ? <span className="text-micro text-workbench-danger">{t('settings.general.promptTextColor.invalidRegexp')}</span> : null}
                  <button type="button" onClick={() => setPromptTextColorRules(rules.filter((item) => item.id !== rule.id))} aria-label={t('settings.general.promptTextColor.remove')} className="ml-auto grid size-7 place-items-center rounded-oxlyc-sm text-oxlyc-ink-40 hover:bg-workbench-danger-soft hover:text-workbench-danger">
                    <IconTrash size={14} stroke={1.7} aria-hidden="true" />
                  </button>
                </div>
                <div className="mb-3 flex gap-1 rounded-oxlyc-sm bg-oxlyc-ink-05 p-1">
                  {kinds.map((kind) => (
                    <button key={kind} type="button" aria-pressed={rule.kind === kind} onClick={() => updateRule(rule.id, { kind })} className={cn('min-w-0 flex-1 rounded-oxlyc-sm px-2 py-1.5 text-caption transition-colors', rule.kind === kind ? 'bg-oxlyc-paper font-medium text-oxlyc-ink shadow-oxlyc-sm' : 'text-oxlyc-ink-50 hover:text-oxlyc-ink')}>
                      {t(`settings.general.promptTextColor.kinds.${kind}`)}
                    </button>
                  ))}
                </div>

                {rule.kind === 'range' ? (
                  <div className="mb-3 grid grid-cols-2 gap-2">
                    <label className="min-w-0">
                      <span className="mb-1 block text-micro text-oxlyc-ink-50">{t('settings.general.promptTextColor.start')}</span>
                      <input value={rule.start} maxLength={200} onChange={(event) => updateRule(rule.id, { start: event.currentTarget.value })} placeholder="“" className="h-9 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5 text-body-sm text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
                    </label>
                    <label className="min-w-0">
                      <span className="mb-1 block text-micro text-oxlyc-ink-50">{t('settings.general.promptTextColor.end')}</span>
                      <input value={rule.end} maxLength={200} onChange={(event) => updateRule(rule.id, { end: event.currentTarget.value })} placeholder="”" className="h-9 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5 text-body-sm text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
                    </label>
                  </div>
                ) : rule.kind === 'keyword' ? (
                  <label className="mb-3 block min-w-0">
                    <span className="mb-1 block text-micro text-oxlyc-ink-50">{t('settings.general.promptTextColor.keyword')}</span>
                    <input value={rule.text} maxLength={200} onChange={(event) => updateRule(rule.id, { text: event.currentTarget.value })} placeholder={t('settings.general.promptTextColor.keywordPlaceholder')} className="h-9 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2.5 text-body-sm text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
                  </label>
                ) : (
                  <label className="mb-3 block min-w-0">
                    <span className="mb-1 block text-micro text-oxlyc-ink-50">{t('settings.general.promptTextColor.regexp')}</span>
                    <input value={rule.pattern} maxLength={500} onChange={(event) => updateRule(rule.id, { pattern: event.currentTarget.value })} placeholder={uiText('u4e00U9fff')} className={cn('h-9 w-full rounded-oxlyc-sm border bg-oxlyc-paper px-2.5 font-mono text-body-sm text-oxlyc-ink outline-none', validation === 'invalid-regexp' ? 'border-workbench-danger' : 'border-oxlyc-line focus:border-oxlyc-accent')} />
                  </label>
                )}

                {advanced ? (
                  <div className="mb-3 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper/70 p-2.5">
                    <div className="mb-2 grid grid-cols-[minmax(0,1fr)_92px] gap-2">
                      <label className="min-w-0">
                        <span className="mb-1 block text-micro text-oxlyc-ink-50">{t('settings.general.promptTextColor.scope')}</span>
                        <select value={rule.scope} onChange={(event) => updateRule(rule.id, { scope: event.currentTarget.value as PromptTextColorScope })} className="h-8 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent">
                          {(['both', 'generation', 'creation'] as const).map((scope) => <option key={scope} value={scope}>{t(`settings.general.promptTextColor.scopes.${scope}`)}</option>)}
                        </select>
                      </label>
                      <label>
                        <span className="mb-1 block text-micro text-oxlyc-ink-50">{t('settings.general.promptTextColor.priority')}</span>
                        <input type="number" min={-100} max={100} value={rule.priority} onChange={(event) => updateRule(rule.id, { priority: Number(event.currentTarget.value) })} className="h-8 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-caption text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-2">
                      <SmallSwitch checked={rule.caseSensitive} label={t('settings.general.promptTextColor.caseSensitive')} onChange={(caseSensitive) => updateRule(rule.id, { caseSensitive })} />
                      {rule.kind === 'keyword' ? <SmallSwitch checked={rule.wholeWord} label={t('settings.general.promptTextColor.wholeWord')} onChange={(wholeWord) => updateRule(rule.id, { wholeWord })} /> : null}
                      {rule.kind === 'range' ? <SmallSwitch checked={rule.includeStart} label={t('settings.general.promptTextColor.includeStart')} onChange={(includeStart) => updateRule(rule.id, { includeStart })} /> : null}
                      {rule.kind === 'range' ? <SmallSwitch checked={rule.includeEnd} label={t('settings.general.promptTextColor.includeEnd')} onChange={(includeEnd) => updateRule(rule.id, { includeEnd })} /> : null}
                    </div>
                  </div>
                ) : null}

                <RuleColorPicker rule={rule} onChange={(color) => updateRule(rule.id, { color })} />
              </div>
            )
          })}
        </div>
      )}

      <div className="mt-4 rounded-oxlyc border border-oxlyc-line bg-oxlyc-ink-05/35 p-3">
        <div className="mb-2 text-caption font-medium text-oxlyc-ink-70">{t('settings.general.promptTextColor.livePreview')}</div>
        <textarea value={preview} onChange={(event) => setPreview(event.currentTarget.value)} rows={3} className="mb-2 w-full resize-y rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 py-2 text-body-sm text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
        <PreviewText text={preview} rules={rules} />
        <div className="mt-1.5 text-micro text-oxlyc-ink-40">{t('settings.general.promptTextColor.matchCount', { count: findPromptTextColorRanges(preview, rules).length })}</div>
      </div>
    </div>
  )
}
