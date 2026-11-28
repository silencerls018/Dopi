import React from 'react'
import { IconArrowRight, IconCheck, IconPlus, IconSparkles } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycBrand } from '../../design'
import { cn } from '../../utils/cn'

export type StyleProfile = {
  kind: 'director' | 'film'
  name: string
  summary: string
  biography: string
  narrative: string[]
  camera: string[]
  performance: string[]
  colorAndLight: string[]
  editingAndSound: string[]
  productionRules: string[]
}

export type StyleOnboardingSelection = {
  director?: StyleProfile | null
  film?: StyleProfile | null
  customText?: string
}

type Preset = { id: string; labelKey: string; summaryKey: string; traits: string[] }

const DIRECTOR_PRESETS: Preset[] = [
  { id: 'narrative-realism', labelKey: 'styleOnboarding.presets.narrativeRealism', summaryKey: 'styleOnboarding.presets.narrativeRealismSummary', traits: ['现实质感', '自然表演', '克制镜头'] },
  { id: 'visual-formalism', labelKey: 'styleOnboarding.presets.visualFormalism', summaryKey: 'styleOnboarding.presets.visualFormalismSummary', traits: ['精确构图', '视觉隐喻', '调度优先'] },
  { id: 'actor-centered', labelKey: 'styleOnboarding.presets.actorCentered', summaryKey: 'styleOnboarding.presets.actorCenteredSummary', traits: ['人物驱动', '表演细节', '情绪连续'] },
  { id: 'suspense-precision', labelKey: 'styleOnboarding.presets.suspensePrecision', summaryKey: 'styleOnboarding.presets.suspensePrecisionSummary', traits: ['信息控制', '节奏递进', '空间压迫'] },
]

const FILM_PRESETS: Preset[] = [
  { id: 'neo-noir', labelKey: 'styleOnboarding.presets.neoNoir', summaryKey: 'styleOnboarding.presets.neoNoirSummary', traits: ['高反差', '低照度', '道德灰度'] },
  { id: 'poetic-realism', labelKey: 'styleOnboarding.presets.poeticRealism', summaryKey: 'styleOnboarding.presets.poeticRealismSummary', traits: ['生活观察', '诗性留白', '柔和光色'] },
  { id: 'documentary-handheld', labelKey: 'styleOnboarding.presets.documentary', summaryKey: 'styleOnboarding.presets.documentarySummary', traits: ['手持跟随', '自然光', '现场感'] },
  { id: 'classic-epic', labelKey: 'styleOnboarding.presets.classicEpic', summaryKey: 'styleOnboarding.presets.classicEpicSummary', traits: ['宽银幕', '群像调度', '宏大层次'] },
]

function presetProfile(kind: 'director' | 'film', preset: Preset, label: string, summary: string): StyleProfile {
  return {
    kind,
    name: label,
    summary,
    biography: '',
    narrative: preset.traits,
    camera: preset.traits,
    performance: preset.traits,
    colorAndLight: preset.traits,
    editingAndSound: preset.traits,
    productionRules: preset.traits,
  }
}

function StyleSection({
  kind,
  presets,
  value,
  onChange,
}: {
  kind: 'director' | 'film'
  presets: Preset[]
  value: StyleProfile | null
  onChange: (value: StyleProfile | null) => void
}): JSX.Element {
  const { t } = useTranslation()
  const [adding, setAdding] = React.useState(false)
  const [name, setName] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const isGenerated = Boolean(value && !presets.some((preset) => t(preset.labelKey) === value.name))

  const generate = async () => {
    const trimmed = name.trim()
    if (!trimmed || !window.oxlycDesktop?.styleProfiles) return
    setBusy(true)
    setError('')
    try {
      const result = await window.oxlycDesktop.styleProfiles.generate(kind, trimmed)
      onChange(result.profile as StyleProfile)
      setAdding(false)
      setName('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('styleOnboarding.generateFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="min-w-0">
      <div className="mb-3 flex items-end justify-between gap-4">
        <div>
          <h2 className="m-0 font-oxlyc-display text-title font-medium text-oxlyc-ink">
            {t(kind === 'director' ? 'styleOnboarding.directorTitle' : 'styleOnboarding.filmTitle')}
          </h2>
          <p className="mb-0 mt-1 text-caption text-oxlyc-ink-60">
            {t(kind === 'director' ? 'styleOnboarding.directorHint' : 'styleOnboarding.filmHint')}
          </p>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-2.5">
        {presets.map((preset) => {
          const label = t(preset.labelKey)
          const selected = value?.name === label
          return (
            <button
              key={preset.id}
              type="button"
              aria-pressed={selected}
              onClick={() => onChange(presetProfile(kind, preset, label, t(preset.summaryKey)))}
              className={cn(
                'relative min-h-[92px] rounded-oxlyc border p-3 text-left transition-colors',
                selected ? 'border-oxlyc-accent bg-oxlyc-accent-soft' : 'border-oxlyc-line bg-oxlyc-paper hover:border-oxlyc-ink-30',
              )}
            >
              <span className="block text-body-sm font-semibold text-oxlyc-ink">{label}</span>
              <span className="mt-1 block text-caption leading-relaxed text-oxlyc-ink-60">{t(preset.summaryKey)}</span>
              {selected ? <IconCheck className="absolute right-2.5 top-2.5 text-oxlyc-accent" size={15} /> : null}
            </button>
          )
        })}
      </div>
      <div className="mt-2.5">
        {adding ? (
          <div className="rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-3">
            <div className="flex gap-2">
              <input
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') void generate() }}
                placeholder={t(kind === 'director' ? 'styleOnboarding.directorPlaceholder' : 'styleOnboarding.filmPlaceholder')}
                className="h-9 min-w-0 flex-1 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-bg px-3 text-body-sm text-oxlyc-ink outline-none focus:border-oxlyc-accent"
              />
              <button type="button" disabled={busy || !name.trim()} onClick={() => void generate()} className="inline-flex h-9 items-center gap-1.5 rounded-pill bg-oxlyc-ink px-4 text-body-sm font-medium text-oxlyc-paper disabled:opacity-40">
                <IconSparkles size={14} /> {busy ? t('styleOnboarding.generating') : t('styleOnboarding.generate')}
              </button>
            </div>
            {error ? <p className="mb-0 mt-2 text-caption text-oxlyc-danger">{error}</p> : null}
          </div>
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-oxlyc border border-dashed border-oxlyc-line bg-transparent text-body-sm text-oxlyc-ink-60 hover:border-oxlyc-ink-30 hover:text-oxlyc-ink">
            <IconPlus size={15} /> {t(kind === 'director' ? 'styleOnboarding.addDirector' : 'styleOnboarding.addFilm')}
          </button>
        )}
      </div>
      {isGenerated && value ? (
        <div className="mt-3 rounded-oxlyc border border-oxlyc-accent/30 bg-oxlyc-accent-soft p-3" aria-live="polite">
          <div className="flex items-center gap-2 text-body-sm font-semibold text-oxlyc-ink">
            <IconCheck size={15} className="text-oxlyc-accent" /> {value.name}
          </div>
          <p className="mb-0 mt-1 text-caption leading-relaxed text-oxlyc-ink-80">{value.summary}</p>
          {value.biography ? <p className="mb-0 mt-2 text-micro leading-relaxed text-oxlyc-ink-60">{value.biography}</p> : null}
          <div className="mt-2 flex flex-wrap gap-1">
            {[...value.camera, ...value.performance, ...value.colorAndLight].slice(0, 6).map((trait) => (
              <span key={trait} className="rounded-pill bg-oxlyc-paper px-2 py-1 text-micro text-oxlyc-ink-60">{trait}</span>
            ))}
          </div>
        </div>
      ) : null}
    </section>
  )
}

export function StyleOnboarding({ onComplete }: { onComplete: (selection: StyleOnboardingSelection) => void | Promise<void> }): JSX.Element {
  const { t } = useTranslation()
  const [director, setDirector] = React.useState<StyleProfile | null>(null)
  const [film, setFilm] = React.useState<StyleProfile | null>(null)
  const [customMode, setCustomMode] = React.useState(false)
  const [customText, setCustomText] = React.useState('')
  const [submitting, setSubmitting] = React.useState(false)

  const finish = async (selection: StyleOnboardingSelection) => {
    if (submitting) return
    setSubmitting(true)
    try { await onComplete(selection) } finally { setSubmitting(false) }
  }

  return (
    <div className="fixed inset-0 z-[200] overflow-y-auto bg-oxlyc-bg text-oxlyc-ink">
      <div className="mx-auto flex min-h-full w-full max-w-[1180px] flex-col px-10 py-8">
        <header className="flex items-center justify-between">
          <OxlycBrand />
          <button type="button" disabled={submitting} onClick={() => void finish({})} className="h-8 rounded-pill px-3 text-body-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink">
            {t('styleOnboarding.skip')}
          </button>
        </header>

        <div className="mx-auto w-full max-w-[980px] flex-1 py-10">
          <div className="mb-8 max-w-[680px]">
            <p className="mb-2 text-caption font-medium text-oxlyc-accent">{t('styleOnboarding.eyebrow')}</p>
            <h1 className="m-0 font-oxlyc-display text-display font-normal tracking-tight text-oxlyc-ink">{t('styleOnboarding.title')}</h1>
            <p className="mb-0 mt-3 text-body leading-relaxed text-oxlyc-ink-60">{t('styleOnboarding.description')}</p>
          </div>

          <div className="grid grid-cols-2 gap-8">
            <StyleSection kind="director" presets={DIRECTOR_PRESETS} value={director} onChange={setDirector} />
            <StyleSection kind="film" presets={FILM_PRESETS} value={film} onChange={setFilm} />
          </div>

          <div className="mt-7 border-t border-oxlyc-line pt-5">
            <button type="button" aria-expanded={customMode} onClick={() => setCustomMode((value) => !value)} className="text-body-sm font-medium text-oxlyc-ink hover:text-oxlyc-accent">
              {t('styleOnboarding.customStyle')}
            </button>
            {customMode ? (
              <textarea value={customText} onChange={(event) => setCustomText(event.target.value)} placeholder={t('styleOnboarding.customPlaceholder')} className="mt-3 min-h-[84px] w-full resize-y rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-3 text-body-sm text-oxlyc-ink outline-none focus:border-oxlyc-accent" />
            ) : null}
          </div>
        </div>

        <footer className="flex items-center justify-between border-t border-oxlyc-line py-5">
          <span className="text-caption text-oxlyc-ink-40">{t('styleOnboarding.footerHint')}</span>
          <button type="button" disabled={submitting} onClick={() => void finish({ director, film, customText: customText.trim() || undefined })} className="inline-flex h-10 items-center gap-2 rounded-pill bg-oxlyc-ink px-5 text-body-sm font-medium text-oxlyc-paper hover:bg-oxlyc-accent disabled:opacity-50">
            {submitting ? t('styleOnboarding.creating') : t('styleOnboarding.enterProject')} <IconArrowRight size={16} />
          </button>
        </footer>
      </div>
    </div>
  )
}
