import { IconCheck, IconPencil, IconRotate } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DesignSwitch } from '../../design/forms'
import { cn } from '../../utils/cn'
import { useCanvasPerformanceStore } from '../../media/canvasPerformanceStore'
import { WorkActivityMark } from '../../ui/animation/WorkActivityMark'
import { WorkDotMatrix } from '../../ui/animation/WorkDotMatrix'
import { SemanticDotIcon } from '../../ui/animation/SemanticDotIcon'
import { GenerateActionIcon } from '../../ui/animation/GenerateActionIcon'
import { DEFAULT_WORK_DOTS, WORK_DOT_STYLES, type WorkDotStyle } from '../../ui/animation/workDotMatrixModel'
import { setWorkDotPreference, useWorkDotPreference } from '../../ui/animation/workDotMatrixPreference'
import { AppearanceSpeed } from './AppearanceSpeed'

export function WorkAnimationSection(): React.JSX.Element {
  const { t } = useTranslation()
  const preference = useWorkDotPreference()
  const performance = useCanvasPerformanceStore((state) => state.enabled)
  const label = (key: string) => t(`settings.workAnimation.${key}`)
  const control = 'rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 py-2 text-caption text-oxlyc-ink focus-visible:ring-2 focus-visible:ring-oxlyc-accent'
  const custom = preference.mode === 'pattern' && preference.style === 'custom'
  const restoreDefaults = () => setWorkDotPreference({
    ...DEFAULT_WORK_DOTS, customPattern: preference.customPattern, customMotion: preference.customMotion,
  })
  return <section data-work-animation className="appearance-motion mt-5 space-y-3 border-t border-oxlyc-line pt-4" aria-label={label('title')}>
    <div>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-body-sm font-medium text-oxlyc-ink">{label('title')}</h3>
        <button type="button" className="ml-auto flex items-center gap-1 text-caption text-oxlyc-ink-60 hover:text-oxlyc-accent" onClick={restoreDefaults}>
          <IconRotate size={14} stroke={1.7} aria-hidden="true" />{label('restore')}
        </button>
        <DesignSwitch checked={preference.enabled} onChange={event => setWorkDotPreference({ enabled: event.currentTarget.checked })} aria-label={label('enabled')} />
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div role="group" aria-label={label('mode')} className="inline-flex rounded-oxlyc-sm bg-oxlyc-ink-05 p-1 text-caption">
        {(['default', 'pattern'] as const).map(mode => (
          <button type="button" key={mode} data-motion-mode={mode} aria-pressed={preference.mode === mode}
            className={cn('flex items-center gap-1.5 rounded px-2.5 py-1.5', preference.mode === mode
              ? 'bg-oxlyc-paper font-medium text-oxlyc-ink shadow-oxlyc-sm' : 'text-oxlyc-ink-60 hover:text-oxlyc-ink')}
            onClick={() => setWorkDotPreference({ mode })}>
            {mode === 'default'
              ? <SemanticDotIcon kind="loading" size={18} badge />
              : <WorkDotMatrix size={18} preview={{ style: preference.style }} />}
            {label(mode)}
          </button>
        ))}
      </div>
      <p className="flex-1 basis-80 text-caption leading-relaxed text-oxlyc-ink-60">{label('hint')}</p>
    </div>
    {performance && <p role="status" className="rounded-oxlyc-sm bg-oxlyc-ink-05 p-3 text-caption text-oxlyc-ink-60">{label('performance')}</p>}
    <div className="appearance-motion__choices">
      {[...WORK_DOT_STYLES, 'custom' as const].map(style => {
        const active = preference.mode === 'pattern' && preference.style === style
        return <button key={style} type="button" data-motion-style={style} aria-pressed={active}
          aria-label={style === 'custom' ? label('custom') : label(`styles.${style}`)}
          aria-expanded={style === 'custom' ? active : undefined} onClick={() => setWorkDotPreference({ style })}
          className={cn('relative flex cursor-pointer flex-col items-center gap-1.5 rounded-oxlyc-sm border py-2.5 text-caption transition-colors',
            active ? 'border-oxlyc-accent bg-oxlyc-accent/10 font-semibold text-oxlyc-accent'
              : 'border-oxlyc-line bg-oxlyc-ink-05/40 text-oxlyc-ink-80 hover:border-oxlyc-accent/60 hover:bg-oxlyc-ink-05',
            style === 'custom' && !active && 'border-dashed')}>
          <WorkDotMatrix size={36} preview={{ style }} />
          <span className="inline-flex items-center gap-1">
            {style === 'custom' && <IconPencil size={13} aria-hidden="true" />}
            {label(`styles.${style}`)}
          </span>
          {active && <span className="absolute left-1.5 top-1.5 grid size-4 place-items-center rounded-full bg-oxlyc-accent text-oxlyc-paper">
            <IconCheck size={11} stroke={3} aria-hidden="true" />
          </span>}
        </button>
      })}
    </div>
    <div className="appearance-motion__controls">
      <AppearanceSpeed label={label('speed')} min={0.5} max={2} step={0.25} value={preference.speed}
        display={`${preference.speed}×`} onChange={speed => setWorkDotPreference({ speed })} />
      <div className="flex items-center justify-between gap-3 text-caption text-oxlyc-ink-60" role="group" aria-label={label('shape')}>
        {label('shape')}
        <div className="flex rounded-oxlyc-sm bg-oxlyc-ink-05 p-1">
          {(['round', 'square'] as const).map(shape => (
            <button key={shape} type="button" aria-pressed={preference.shape === shape}
              className={cn('flex items-center gap-1.5 rounded px-3 py-1', preference.shape === shape
                ? 'bg-oxlyc-paper font-medium text-oxlyc-ink shadow-oxlyc-sm' : 'hover:text-oxlyc-ink')}
              onClick={() => setWorkDotPreference({ shape })}>
              <span className={cn('size-2 bg-current', shape === 'round' && 'rounded-full')} />
              {label(shape)}
            </button>
          ))}
        </div>
      </div>
    </div>
    {custom ? <div className="space-y-3 rounded-oxlyc-sm bg-oxlyc-ink-05 p-4">
      <p className="text-caption text-oxlyc-ink-60">{label('customHint')}</p>
      <div className="flex flex-wrap items-center gap-6">
        <div className="grid grid-cols-5 gap-1" role="group" aria-label={label('custom')}>
          {[...preference.customPattern].map((bit, index) => <button key={index} type="button" aria-pressed={bit === '1'}
            aria-label={t('settings.workAnimation.cell', { row: Math.floor(index / 5) + 1, column: index % 5 + 1 })}
            className={cn('grid size-7 place-items-center rounded-oxlyc-sm focus-visible:ring-2 focus-visible:ring-oxlyc-accent', bit === '1' ? 'text-oxlyc-accent' : 'text-oxlyc-ink-20 hover:text-oxlyc-ink-40')}
            onClick={() => setWorkDotPreference({ customPattern: [...preference.customPattern].map((value, i) => i === index ? value === '1' ? '0' : '1' : value).join('') })}>
            <span className={cn('size-3 bg-current', preference.shape === 'round' && 'rounded-full')} />
          </button>)}
        </div>
        <WorkDotMatrix size={56} preview={{ style: 'custom' }} autoplay />
        <label className="flex flex-col gap-2 text-caption text-oxlyc-ink-60">{label('motion')}
          <select aria-label={label('motion')} className={control} value={preference.customMotion} onChange={(event) => setWorkDotPreference({ customMotion: event.currentTarget.value as WorkDotStyle })}>
            {WORK_DOT_STYLES.map((style) => <option key={style} value={style}>{label(`styles.${style}`)}</option>)}
          </select>
        </label>
      </div>
      {!preference.customPattern.includes('1') ? <p className="text-caption text-oxlyc-ink-60">{label('empty')}</p> : null}
      <button type="button" className={control} onClick={() => setWorkDotPreference({ customPattern: '0'.repeat(25) })}>{label('clear')}</button>
    </div> : null}
    <div className="appearance-motion__actions rounded-oxlyc-sm bg-oxlyc-ink-05/60 px-2 py-3" aria-label={label('actionPreview')}>
      {(['coffee', 'rocket', 'video', 'connect', 'download', 'done', 'loading'] as const).map((kind) => <span key={kind} className="flex flex-col items-center gap-1.5 text-micro text-oxlyc-ink-60 hover:text-oxlyc-accent">
        {kind === 'loading' ? <span aria-hidden="true" data-work-activity-preview><WorkActivityMark size={28} /></span>
          : kind === 'rocket' || kind === 'video' ? <GenerateActionIcon media={kind === 'rocket' ? 'image' : 'video'} size={28} />
            : <SemanticDotIcon kind={kind} size={28} />}
        {label(`actions.${kind}`)}
      </span>)}
    </div>
  </section>
}
