import { uiText } from '../../../../../electron/i18n/uiText'
import React from 'react'
import { IconMusic, IconPhoto, IconTool, IconVideo } from '@tabler/icons-react'
import type { SimpaiPreset } from '../../../../desktop/simpaiBridgeTypes'
import { cn } from '../../../../utils/cn'
import { bilingualLabel, presetGroup, SIMPAI_GROUPS, type SimpaiGroupKey } from './simpaiLabels'
import { supportsNoMedia } from './cthinkStudioModel'

const GROUP_STYLES: Record<SimpaiGroupKey, { shell: string; icon: string; dot: string }> = {
  image: { shell: 'border-oxlyc-media-accent/15 bg-oxlyc-media-accent/[.025]', icon: 'text-oxlyc-media-accent', dot: 'bg-oxlyc-media-accent' },
  video: { shell: 'border-oxlyc-media-video/15 bg-oxlyc-media-video/[.025]', icon: 'text-oxlyc-media-video', dot: 'bg-oxlyc-media-video' },
  audio: { shell: 'border-oxlyc-media-success/15 bg-oxlyc-media-success/[.025]', icon: 'text-oxlyc-media-success', dot: 'bg-oxlyc-media-success' },
  tool: { shell: 'border-oxlyc-media-warning/15 bg-oxlyc-media-warning/[.025]', icon: 'text-oxlyc-media-warning', dot: 'bg-oxlyc-media-warning' },
}

export function CThinkPresetList({
  presets,
  presetName,
  translations,
  choosePreset,
}: {
  presets: SimpaiPreset[]
  presetName: string
  translations: Record<string, string>
  choosePreset: (name: string) => void
}) {
  const [showMissing, setShowMissing] = React.useState(false)
  const [openGroups, setOpenGroups] = React.useState<Record<SimpaiGroupKey, boolean>>({
    image: true,
    video: false,
    audio: false,
    tool: false,
  })
  const visiblePresets = showMissing ? presets : presets.filter((preset) => preset.missing !== true)
  const groupedPresets = Object.fromEntries(
    SIMPAI_GROUPS.map((group) => [group.key, visiblePresets.filter((preset) => presetGroup(preset) === group.key)]),
  ) as Record<SimpaiGroupKey, SimpaiPreset[]>

  return (
    <aside className="min-h-0 overflow-y-auto border-r border-oxlyc-media-success/10 bg-[linear-gradient(180deg,rgba(8,14,11,.97),rgba(5,8,7,.98))] p-3">
      <div className="mb-2 border-b border-white/[.07] px-2 pb-4 pt-1">
        <div className="text-xs font-medium tracking-[.18em] text-oxlyc-media-success/65">{uiText('modelsAndTools')}</div>
        <div className="mt-1 text-micro tracking-[.12em] text-white/25">
          {uiText('modelsTools')}{visiblePresets.length}
        </div>
        <label className="mt-3 flex items-center justify-between gap-2 text-xs text-white/60">
          {uiText('showMissingModels')}<input
            type="checkbox"
            checked={showMissing}
            onChange={(event) => setShowMissing(event.target.checked)}
          />
        </label>
      </div>
      {SIMPAI_GROUPS.map((group) => {
        const rows = groupedPresets[group.key]
        if (!rows.length) return null
        const open = openGroups[group.key]
        const groupStyle = GROUP_STYLES[group.key]
        return (
          <div
            key={group.key}
            className={cn(
              'mb-3 overflow-hidden rounded-lg border shadow-[0_10px_30px_rgba(0,0,0,.12)]',
              groupStyle.shell,
            )}
          >
            <button
              className={cn(
                'flex w-full items-center justify-between px-3 py-3 text-xs font-medium transition-colors',
                open
                  ? 'border-b border-white/[.07] bg-white/[.035] text-white/80'
                  : 'text-white/55 hover:bg-white/[.035] hover:text-white/75',
              )}
              onClick={() => setOpenGroups((current) => ({ ...current, [group.key]: !current[group.key] }))}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  className={cn(
                    'grid size-7 shrink-0 place-items-center rounded-lg bg-white/[.045]',
                    groupStyle.icon,
                  )}
                >
                  {group.key === 'image' ? (
                    <IconPhoto size={15} />
                  ) : group.key === 'video' ? (
                    <IconVideo size={15} />
                  ) : group.key === 'audio' ? (
                    <IconMusic size={15} />
                  ) : (
                    <IconTool size={15} />
                  )}
                </span>
                <span className="truncate tracking-wide">{group.label}</span>
              </span>
              <span className="flex items-center gap-2">
                <span className="rounded-full border border-white/10 bg-black/20 px-2 py-0.5 font-mono text-micro text-white/40">
                  {rows.length}
                </span>
                <span className={cn('size-1.5 rounded-full shadow-[0_0_9px_currentColor]', groupStyle.dot)} />
                <span className="w-3 text-center text-sm text-white/35">{open ? '−' : '+'}</span>
              </span>
            </button>
            {open ? (
              <div className="grid gap-1 p-2">
                {rows.map((preset) => (
                  <button
                    key={preset.name}
                    onClick={() => choosePreset(preset.name)}
                    className={cn(
                      'relative w-full overflow-hidden rounded-md border px-3 py-3 text-left transition-[background,border-color,box-shadow,transform]',
                      preset.name === presetName
                        ? 'cthink-model-selected translate-x-1 border-oxlyc-media-success/25 bg-[linear-gradient(90deg,rgba(81,235,188,.14),rgba(255,255,255,.015))] shadow-[0_10px_28px_rgba(41,155,119,.08),inset_2px_0_0_rgba(101,244,198,.85)]'
                        : 'cthink-model-frosted border-white/[.035] hover:border-white/10 hover:bg-white/[.04]',
                    )}
                  >
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate text-sm font-medium">
                        {bilingualLabel(preset.display_name || preset.name, translations)}
                      </span>
                      {preset.name === presetName ? (
                        <span className="flex items-center gap-1.5 text-micro tracking-wider text-oxlyc-media-success/80">
                          <span className="size-1.5 rounded-full bg-oxlyc-media-success shadow-[0_0_8px_rgba(110,231,183,.75)]" />{' '}
                          {uiText('current')}</span>
                      ) : null}
                      {preset.missing === true ? (
                        <span className="rounded bg-oxlyc-media-warning/15 px-1.5 py-0.5 text-micro text-oxlyc-media-warning">
                          {uiText('missingModels')}</span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex gap-2 text-micro text-white/35">
                      <span>{preset.backend_engine}</span>
                      <span>{preset.engine_type}</span>
                      {supportsNoMedia(preset) ? (
                        <span className="text-oxlyc-media-success">{uiText('noMediaRequired')}</span>
                      ) : (
                        <span className="text-oxlyc-media-warning">{uiText('mediaRequired')}</span>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        )
      })}
    </aside>
  )
}
