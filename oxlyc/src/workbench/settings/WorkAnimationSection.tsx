import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design/forms'
import { cn } from '../../utils/cn'
import { useCanvasPerformanceStore } from '../../media/canvasPerformanceStore'
import { WorkDotMatrix } from '../../ui/animation/WorkDotMatrix'
import { SemanticDotIcon } from '../../ui/animation/SemanticDotIcon'
import { GenerateActionIcon } from '../../ui/animation/GenerateActionIcon'
import { DEFAULT_WORK_DOTS, WORK_DOT_STYLES, type WorkDotStyle } from '../../ui/animation/workDotMatrixModel'
import { setWorkDotPreference, useWorkDotPreference } from '../../ui/animation/workDotMatrixPreference'

export function WorkAnimationSection(): JSX.Element {
  const { t } = useTranslation()
  const preference = useWorkDotPreference()
  const performance = useCanvasPerformanceStore((state) => state.enabled)
  const label = (key: string) => t(`settings.workAnimation.${key}`)
  const control = 'rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 py-2 text-caption text-oxlyc-ink focus-visible:ring-2 focus-visible:ring-oxlyc-accent'
  return <section className="mt-5 space-y-3 border-t border-oxlyc-line pt-4" aria-label={label('title')}>
    <div className="flex items-center justify-between gap-3">
      <h3 className="text-body-sm font-medium text-oxlyc-ink">{label('title')}</h3>
      <DesignSwitch checked={preference.enabled} onChange={(event) => setWorkDotPreference({ enabled: event.currentTarget.checked })} aria-label={label('enabled')} />
    </div>
    <p className="text-caption text-oxlyc-ink-60">{label('hint')}</p>
    {performance ? <p role="status" className="rounded-oxlyc-sm bg-oxlyc-ink-05 p-3 text-caption text-oxlyc-ink-60">{label('performance')}</p> : null}
    <div className="flex flex-wrap justify-between gap-3 py-2" aria-label={label('actionPreview')}>
      {(['coffee', 'rocket', 'video', 'connect', 'download', 'done', 'loading'] as const).map((kind) => <span key={kind} className="flex flex-col items-center gap-2 text-micro text-oxlyc-ink-60">
        {kind === 'rocket' || kind === 'video' ? <GenerateActionIcon media={kind === 'rocket' ? 'image' : 'video'} size={28} /> : <SemanticDotIcon kind={kind} size={28} />}{label(`actions.${kind}`)}
      </span>)}
    </div>
    <div className="grid grid-cols-3 gap-2">
      {WORK_DOT_STYLES.map((style) => <button key={style} type="button" aria-pressed={preference.style === style}
        onClick={() => setWorkDotPreference({ style })}
        className={cn('flex cursor-pointer flex-col items-center gap-2 rounded-oxlyc-sm border py-3 text-caption focus-visible:ring-2 focus-visible:ring-oxlyc-accent',
          preference.style === style ? 'border-oxlyc-accent bg-oxlyc-accent-soft text-oxlyc-ink' : 'border-oxlyc-line text-oxlyc-ink-60 hover:bg-oxlyc-ink-05')}>
        <WorkDotMatrix size={28} preview={{ style }} />{label(`styles.${style}`)}
      </button>)}
    </div>
    <div className="flex flex-wrap items-center gap-4 text-caption text-oxlyc-ink-60">
      <label className="flex items-center gap-2">{label('speed')}
        <input aria-label={label('speed')} type="range" min={0.5} max={2} step={0.25} value={preference.speed}
          onChange={(event) => setWorkDotPreference({ speed: Number(event.currentTarget.value) })} className="w-24 accent-oxlyc-accent" />
        <span className="w-10 font-mono tabular-nums">{preference.speed}×</span>
      </label>
      <label className="flex items-center gap-2">{label('shape')}
        <select aria-label={label('shape')} className={control} value={preference.shape} onChange={(event) => setWorkDotPreference({ shape: event.currentTarget.value as 'round' | 'square' })}>
          <option value="round">{label('round')}</option><option value="square">{label('square')}</option>
        </select>
      </label>
    </div>
    <button className={cn(control, 'flex w-full items-center gap-3', preference.style === 'custom' && 'border-oxlyc-accent bg-oxlyc-accent-soft')}
      type="button" aria-pressed={preference.style === 'custom'} aria-expanded={preference.style === 'custom'} onClick={() => setWorkDotPreference({ style: 'custom' })}>
      <WorkDotMatrix size={24} preview={{ style: 'custom' }} />{label('custom')}
    </button>
    {preference.style === 'custom' ? <div className="space-y-3 rounded-oxlyc-sm bg-oxlyc-ink-05 p-4">
      <p className="text-caption text-oxlyc-ink-60">{label('customHint')}</p>
      <div className="flex flex-wrap items-center gap-6">
        <div className="grid grid-cols-5 gap-1" role="group" aria-label={label('custom')}>
          {[...preference.customPattern].map((bit, index) => <button key={index} type="button" aria-pressed={bit === '1'}
            aria-label={t('settings.workAnimation.cell', { row: Math.floor(index / 5) + 1, column: index % 5 + 1 })}
            className={cn('grid size-7 place-items-center rounded-oxlyc-sm focus-visible:ring-2 focus-visible:ring-oxlyc-accent', bit === '1' ? 'text-oxlyc-ink' : 'text-oxlyc-ink-20 hover:text-oxlyc-ink-40')}
            onClick={() => setWorkDotPreference({ customPattern: [...preference.customPattern].map((value, i) => i === index ? value === '1' ? '0' : '1' : value).join('') })}>
            <span className={cn('size-3 bg-current', preference.shape === 'round' && 'rounded-full')} />
          </button>)}
        </div>
        <WorkDotMatrix size={56} />
        <label className="flex flex-col gap-2 text-caption text-oxlyc-ink-60">{label('motion')}
          <select aria-label={label('motion')} className={control} value={preference.customMotion} onChange={(event) => setWorkDotPreference({ customMotion: event.currentTarget.value as WorkDotStyle })}>
            {WORK_DOT_STYLES.map((style) => <option key={style} value={style}>{label(`styles.${style}`)}</option>)}
          </select>
        </label>
      </div>
      {!preference.customPattern.includes('1') ? <p className="text-caption text-oxlyc-ink-60">{label('empty')}</p> : null}
      <button type="button" className={control} onClick={() => setWorkDotPreference({ customPattern: '0'.repeat(25) })}>{label('clear')}</button>
    </div> : null}
    <button type="button" className="text-caption text-oxlyc-ink-60 underline underline-offset-4 hover:text-oxlyc-ink" onClick={() => setWorkDotPreference(DEFAULT_WORK_DOTS)}>{label('restore')}</button>
  </section>
}
