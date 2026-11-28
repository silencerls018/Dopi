import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { Portal } from '@mantine/core'
import { IconMusic, IconPhoto, IconPlayerPlayFilled, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { DesignEmptyState, DesignSearchInput, OxlycLoadingMark } from '../../design'
import { AssetGridCell } from '../assets/AssetLibraryPanelParts'
import { useAllProjectAssets } from '../assets/useAllProjectAssets'
import type { AssetKind, AssetRef } from '../assets/assetTypes'
import { filterPromptCoverAssets } from './promptCoverAssets'

const KIND_OPTIONS: Array<{ kind: AssetKind; icon: typeof IconPhoto }> = [
  { kind: 'image', icon: IconPhoto },
  { kind: 'video', icon: IconPlayerPlayFilled },
  { kind: 'audio', icon: IconMusic },
]

export function PromptCoverAssetDialog({
  onPick,
  onClose,
  promptType = 'image',
}: {
  promptType?: 'image' | 'video'
  onPick: (asset: AssetRef) => void
  onClose: () => void
}): JSX.Element {
  const { t } = useTranslation()
  const { assets, loading } = useAllProjectAssets()
  const [query, setQuery] = React.useState('')
  const [kindFilter, setKindFilter] = React.useState<'image' | 'video'>(promptType)
  const visible = React.useMemo(() => filterPromptCoverAssets(assets, query, kindFilter), [assets, query, kindFilter])

  React.useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  return (
    <Portal>
      <div
        className="fixed inset-0 z-[4300] grid place-items-center p-5"
        style={{ background: 'var(--oxlyc-scrim)' }}
        role="dialog"
        aria-modal="true"
        aria-label={t('libraries.prompt.cover.browseTitle')}
        onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}
      >
        <div className="flex max-h-[82vh] w-[760px] max-w-full flex-col overflow-hidden rounded-oxlyc-lg border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg">
          <div className="flex items-center gap-2 border-b border-oxlyc-line px-4 py-3">
            <IconPhoto size={18} className="text-oxlyc-accent" aria-hidden="true" />
            <b className="text-title text-oxlyc-ink">{t('libraries.prompt.cover.browseTitle')}</b>
            <span className="text-caption text-oxlyc-ink-40">· {visible.length}</span>
            <span className="flex-1" />
            <button type="button" onClick={onClose} aria-label={t('common.close')} className="grid size-8 place-items-center rounded-oxlyc-sm text-oxlyc-ink-45 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink">
              <IconX size={17} />
            </button>
          </div>

          <div className="grid gap-2 border-b border-oxlyc-line px-4 py-3">
            <div className="flex items-center gap-2" role="tablist" aria-label={t('libraries.prompt.cover.kindAria')}>
              {KIND_OPTIONS.map(({ kind, icon: Icon }) => {
                const disabled = kind === 'audio' || (kind === 'video' && promptType === 'image')
                return (
                  <button
                    key={kind}
                    type="button"
                    role="tab"
                    aria-selected={kind === kindFilter}
                    onClick={() => { if (kind === 'image' || (kind === 'video' && promptType === 'video')) setKindFilter(kind) }}
                    aria-disabled={disabled}
                    disabled={disabled}
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-3 py-1 text-caption',
                      disabled
                        ? 'cursor-not-allowed bg-oxlyc-ink text-oxlyc-paper opacity-35'
                        : kind === kindFilter ? 'bg-oxlyc-accent text-oxlyc-paper font-semibold' : 'bg-oxlyc-ink-05 text-oxlyc-ink',
                    )}
                  >
                    <Icon size={13} aria-hidden="true" />
                    {t(`assetLibrary.${kind}` as 'assetLibrary.image')}
                  </button>
                )
              })}
            </div>
            <DesignSearchInput
              value={query}
              onChange={setQuery}
              placeholder={t('libraries.prompt.cover.searchPlaceholder')}
              ariaLabel={t('libraries.prompt.cover.searchAria')}
            />
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {loading && !assets.length ? (
              <div className="grid min-h-48 place-items-center"><OxlycLoadingMark size={28} /></div>
            ) : visible.length ? (
              <div className="grid grid-cols-3 gap-3 sm:grid-cols-4">
                {visible.map((asset) => (
                  <AssetGridCell
                    key={asset.id}
                    asset={asset}
                    selectable
                    draggable={false}
                    onSelect={(selected) => { onPick(selected); onClose() }}
                  />
                ))}
              </div>
            ) : (
              <DesignEmptyState
                density="inline"
                icon={<IconPhoto size={34} className="text-oxlyc-ink-30" />}
                title={kindFilter === 'video' ? uiText('noVideoYet') : t('libraries.prompt.cover.noImages')}
                description={kindFilter === 'video' ? uiText('uploadAVideoAssetFirst') : t('libraries.prompt.cover.noImagesHint')}
              />
            )}
          </div>
        </div>
      </div>
    </Portal>
  )
}
