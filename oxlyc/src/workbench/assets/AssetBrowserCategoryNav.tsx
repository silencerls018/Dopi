import { IconChevronDown } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { DotMatrixIcon, type DotMatrixIconName } from '../../ui/app-shell/DotMatrixIcon'
import { cn } from '../../utils/cn'
import './assetBrowserCategoryNav.css'
import {
  ASSET_BROWSER_ROOT_TABS,
  assetBrowserChildTabs,
  assetBrowserRootTab,
  type AssetBrowserTab,
} from './assetBrowserModel'

const CATEGORY_ICONS: Partial<Record<AssetBrowserTab, DotMatrixIconName>> = {
  all: 'project-library',
  image: 'media-image',
  video: 'preview',
  audio: 'media-audio',
}

export function AssetBrowserCategoryNav({
  tab,
  onChange,
  className,
  isDisabled,
  canvasOnly = false,
  onScopeChange,
  canvasName,
}: {
  tab: AssetBrowserTab
  onChange: (tab: AssetBrowserTab) => void
  className?: string
  isDisabled?: (tab: AssetBrowserTab) => boolean
  canvasOnly?: boolean
  onScopeChange?: (canvasOnly: boolean) => void
  canvasName?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const activeRoot = assetBrowserRootTab(tab)
  const children = assetBrowserChildTabs(tab).filter((item) => item !== 'project')
  const scopeDescription = canvasOnly ? canvasName : t('assetLibrary.picker.allCanvases')
  return (
    <div className={cn('asset-browser-category-nav shrink-0', className)}>
      <div className="asset-browser-category-nav__scope text-caption">
        <span className="shrink-0 text-oxlyc-ink-60">{t('assetLibrary.picker.scope')}</span>
        <label className="asset-browser-category-nav__scope-control">
          <DotMatrixIcon name={canvasOnly ? 'canvas' : 'assets'} size={18} />
          <select aria-label={t('assetLibrary.picker.scope')} value={canvasOnly ? 'canvas' : 'all'}
            onChange={(event) => onScopeChange?.(event.target.value === 'canvas')}>
            <option value="all">{t('assetLibrary.allAssets')}</option>
            <option value="canvas">{t('assetLibrary.picker.tabs.project')}</option>
          </select>
          <IconChevronDown size={12} className="asset-browser-category-nav__scope-chevron" aria-hidden="true" />
        </label>
        {scopeDescription ? <span className="asset-browser-category-nav__context text-micro text-oxlyc-ink-60" title={scopeDescription}>{scopeDescription}</span> : null}
      </div>
      <nav className="asset-browser-category-nav__types" aria-label={t('assetLibrary.picker.browserTabs')}>
        {ASSET_BROWSER_ROOT_TABS.map((item) => {
          const hasChildren = assetBrowserChildTabs(item).some((child) => child !== 'project')
          const active = activeRoot === item
          const disabled = isDisabled?.(item) ?? false
          return (
            <button
              key={item}
              type="button"
              aria-pressed={active}
              aria-expanded={hasChildren ? active : undefined}
              disabled={disabled}
              onClick={() => onChange(item)}
              className="asset-browser-category-nav__type text-caption"
            >
              <DotMatrixIcon name={CATEGORY_ICONS[item] ?? 'assets'} size={18} />
              {item === 'all' ? t('assetLibrary.picker.allTypes') : t(`assetLibrary.picker.tabs.${item}`)}
              {hasChildren ? <IconChevronDown size={10} className="asset-browser-category-nav__type-chevron" aria-hidden="true" /> : null}
              <span className="asset-browser-category-nav__indicator" aria-hidden="true"><i /><i /><i /><i /><i /></span>
            </button>
          )
        })}
      </nav>
      {children.length ? (
        <nav className="asset-browser-category-nav__children" aria-label={t('assetLibrary.picker.browserTabs')}>
          {children.map((item) => (
            <button
              key={item}
              type="button"
              aria-pressed={tab === item}
              disabled={isDisabled?.(item) ?? false}
              onClick={() => onChange(tab === item ? activeRoot : item)}
              className="asset-browser-category-nav__child text-caption"
            >
              <span className="asset-browser-category-nav__child-dot" aria-hidden="true" />
              {t(`assetLibrary.picker.tabs.${item}`)}
            </button>
          ))}
        </nav>
      ) : null}
    </div>
  )
}
