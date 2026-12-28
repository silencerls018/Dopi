import { useEffect, useState, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Combobox, useCombobox } from '@mantine/core'
import { IconCheck, IconChevronDown, IconStar, IconStarFilled } from '@tabler/icons-react'
import { cn } from '../utils/cn'

/**
 * OxlycSelect —— 全仓统一的「选择面板」通用组件（规则 1/5：一个来源，别散落原生 <select>）。
 *
 * 为什么不用原生 <select>：原生下拉点开是 OS 框，字体/圆角/阴影/选中态全不受控、长列表大块留白，
 * 跟设计语言割裂。这里基于 Mantine `Combobox`（官方原语，R5：定位/翻向/键盘/点外关闭都由它处理），
 * 只把「选项渲染」换成 token 化的紧凑行：当前值在触发 pill 上，**对勾在选项最右**。
 *
 * 触发形态统一为一个 pill：`[可选小标签] [当前值] [可选徽标] ▾`。所有调用点丢掉自己的
 * label+原生 select，改用本组件 → 视觉一致、以后只改这一个文件。
 */

export type OxlycSelectTone = 'accent' | 'muted' | 'danger'

export type OxlycSelectOption = {
  value: string
  label: string
  /** 选项右侧附加文字（如价格、模板/通用），在对勾左边。 */
  trailing?: string
  trailingTone?: OxlycSelectTone
  disabled?: boolean
  /** 整行减淡（仍可点）——「能选但眼下不建议」，如近期连败的模型沉底后。 */
  dimmed?: boolean
  /** Optional favorite state; only model selectors supply the toggle callback. */
  favorite?: boolean
}

export type OxlycSelectProps = {
  value: string
  options: OxlycSelectOption[]
  onChange: (value: string) => void
  ariaLabel: string
  /** pill 内左侧小灰标签：比例 / 模式 / 画幅… */
  leadingLabel?: string
  /** 无选中值时触发上的占位（如「选择模型」「自动选模型」）。 */
  placeholder?: string
  /** 触发 pill 上、值右侧的小徽标（如模型芯片的「模板 / 通用」）。 */
  triggerBadge?: { text: string; tone?: OxlycSelectTone }
  /** sm = 28px 高（默认，画布参数）；xs = 24px（时间轴/紧凑工具条）。 */
  size?: 'sm' | 'xs'
  /** 长值（模型名）截断上限 px。 */
  triggerMaxWidth?: number
  disabled?: boolean
  title?: string
  className?: string
  position?: 'top-start' | 'top-end' | 'bottom-start'
  allowFlip?: boolean
  portalTarget?: HTMLElement | null
  searchable?: boolean
  triggerRef?: Ref<HTMLButtonElement>
  /** Optional live data subscription, released on closing the menu or unmounting. */
  onMenuOpen?: () => void | (() => void)
  footerActions?: readonly { label: string; onSelect: () => void }[]
  onFavoriteToggle?: (value: string) => void
  favoriteActionLabel?: (option: OxlycSelectOption) => string
}

const SURFACE_SHADOW = 'var(--workbench-shadow-pop)'
// SettingsDialog sits at z=9000. Portalled menus must render above it.
const DROPDOWN_Z_INDEX = 9500

function toneClass(tone: OxlycSelectTone | undefined, kind: 'badge' | 'trailing'): string {
  if (tone === 'accent') return 'bg-oxlyc-accent-soft text-oxlyc-accent'
  if (tone === 'danger') return 'text-workbench-danger'
  if (kind === 'badge') return 'bg-oxlyc-ink-10 text-oxlyc-ink-60'
  return 'text-oxlyc-ink-40'
}

export function OxlycSelect({
  value,
  options,
  onChange,
  ariaLabel,
  leadingLabel,
  placeholder,
  triggerBadge,
  size = 'sm',
  triggerMaxWidth,
  disabled,
  title,
  className,
  position = 'bottom-start',
  allowFlip = true,
  portalTarget,
  searchable = false,
  triggerRef,
  onMenuOpen,
  footerActions,
  onFavoriteToggle,
  favoriteActionLabel,
}: OxlycSelectProps): React.JSX.Element {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const combobox = useCombobox({ onDropdownClose: () => { combobox.resetSelectedOption(); setSearch('') } })
  const { dropdownOpened, selectActiveOption } = combobox
  useEffect(() => {
    if (dropdownOpened) return onMenuOpen?.()
  }, [dropdownOpened, onMenuOpen])
  // Options mount on demand; keyboard navigation can only resolve the active row
  // after that commit. Mantine's deferred index update then sees the selected row.
  useEffect(() => {
    if (dropdownOpened) selectActiveOption()
  }, [dropdownOpened, selectActiveOption, options])
  const selected = options.find((option) => option.value === value)
  const triggerText = selected?.label ?? placeholder ?? t('common.select')
  const heightClass = size === 'xs' ? 'h-6' : 'h-7'
  const visibleOptions = dropdownOpened ? options.filter(option => !searchable || `${option.label} ${option.trailing || ''}`.toLocaleLowerCase().includes(search.toLocaleLowerCase())) : []

  return (
    <Combobox
      store={combobox}
      withinPortal
      portalProps={portalTarget ? { target: portalTarget } : undefined}
      keepMounted={false}
      // 宽度内容驱动：默认 Mantine 把下拉宽锁成触发 pill 的宽（如「比例」pill 仅 ~67px），
      // 选项标签（auto/1:1/16:9…）被 truncate 成空 → 看着「点开是空白」。改 max-content 后
      // 下拉跟着最长选项自然撑开；超长模型名由 maxWidth + 选项内 truncate 兜底，不会撑成怪物。
      width="max-content"
      position={position}
      offset={6}
      zIndex={DROPDOWN_Z_INDEX}
      middlewares={{ flip: allowFlip, shift: true }}
      onOptionSubmit={(val) => {
        onChange(val)
        combobox.closeDropdown()
      }}
      styles={{
        dropdown: {
          padding: 4,
          maxWidth: searchable ? 'min(440px, calc(100vw - 24px))' : 280,
          minWidth: searchable ? 'min(320px, calc(100vw - 24px))' : undefined,
          border: '1px solid var(--oxlyc-line)',
          borderRadius: 'var(--oxlyc-radius-lg)',
          background: 'var(--oxlyc-paper)',
          boxShadow: SURFACE_SHADOW,
        },
        option: {
          padding: '0 8px 0 9px',
          minHeight: 30,
          borderRadius: 'var(--oxlyc-radius-sm)',
          // Mantine Option 是普通块级：minHeight 30 下内容顶在上沿（label/附注/对勾不垂直居中）。
          // 自己 flex 居中；水平布局仍由内层 span 管。
          display: 'flex',
          alignItems: 'center',
        },
      }}
    >
      <Combobox.Target>
        <button
          ref={triggerRef}
          type="button"
          aria-label={ariaLabel}
          title={title}
          disabled={disabled}
          onKeyDown={(event) => {
            if (portalTarget && dropdownOpened && event.key === 'Escape') {
              event.preventDefault()
              combobox.closeDropdown()
            }
          }}
          onClick={() => combobox.toggleDropdown()}
          className={cn(
            'inline-flex items-center gap-1 pl-2.5 pr-2 rounded-pill border border-oxlyc-line bg-oxlyc-paper',
            'cursor-pointer disabled:cursor-not-allowed disabled:opacity-50',
            'focus:outline-none focus-visible:border-oxlyc-accent hover:border-oxlyc-ink-20',
            heightClass,
            className,
          )}
        >
          {leadingLabel ? (
            <span className="shrink-0 text-micro leading-none text-oxlyc-ink-40">{leadingLabel}</span>
          ) : null}
          <span
            className="min-w-0 truncate text-caption text-oxlyc-ink-80"
            style={triggerMaxWidth ? { maxWidth: triggerMaxWidth } : undefined}
          >
            {triggerText}
          </span>
          {triggerBadge ? (
            <span className={cn('shrink-0 text-micro leading-none px-1.5 py-[1px] rounded-pill', toneClass(triggerBadge.tone, 'badge'))}>
              {triggerBadge.text}
            </span>
          ) : null}
          <IconChevronDown size={12} stroke={1.6} className="shrink-0 text-oxlyc-ink-40 pointer-events-none" aria-hidden />
        </button>
      </Combobox.Target>

      <Combobox.Dropdown onKeyDownCapture={portalTarget ? (event) => {
        if (event.key === 'Escape') event.preventDefault()
      } : undefined}>
        {dropdownOpened && searchable ? <Combobox.Search
          aria-label={t('common.search')}
          placeholder={t('common.search')}
          value={search}
          onChange={(event) => { setSearch(event.currentTarget.value); combobox.resetSelectedOption() }}
        /> : null}
        <Combobox.Options className="max-h-[240px] overflow-auto">
          {dropdownOpened && searchable && visibleOptions.length === 0 ? <Combobox.Empty>{t('common.noResults')}</Combobox.Empty> : null}
          {visibleOptions.map((option) => {
            const isSel = option.value === value
            return (
              <Combobox.Option value={option.value} key={option.value} disabled={option.disabled} active={isSel}>
                {/* dimmed：整行减淡但仍可点（「能选、眼下不建议」）。不用 disabled——那是"点不了"，
                    两种语义别混（近期连败的模型仍允许手动选，是拍板过的原则）。 */}
                <span className={cn('flex items-center gap-2 w-full', option.dimmed ? 'opacity-45' : '')}>
                  {onFavoriteToggle && option.favorite !== undefined ? (
                    <button
                      type="button"
                      aria-label={favoriteActionLabel?.(option)}
                      title={favoriteActionLabel?.(option)}
                      aria-pressed={option.favorite}
                      className="grid shrink-0 place-items-center rounded-oxlyc-sm hover:bg-oxlyc-ink-05 focus-visible:outline focus-visible:outline-oxlyc-accent"
                      style={{ width: 24, height: 24, color: option.favorite ? 'var(--oxlyc-favorite)' : 'var(--oxlyc-ink-40)' }}
                      onPointerDown={event => { event.preventDefault(); event.stopPropagation() }}
                      onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation()
                      }}
                      onClick={event => {
                        event.preventDefault()
                        event.stopPropagation()
                        combobox.resetSelectedOption()
                        onFavoriteToggle(option.value)
                      }}
                    >
                      {option.favorite ? <IconStarFilled size={16} aria-hidden /> : <IconStar size={16} stroke={1.5} aria-hidden />}
                    </button>
                  ) : null}
                  <span className={cn('min-w-0 truncate text-caption', isSel ? 'text-oxlyc-ink font-semibold' : 'text-oxlyc-ink-80')}>
                    {option.label}
                  </span>
                  {option.trailing ? (
                    // max-w + truncate：trailing 是附注（厂商名/价格），不许反客为主挤压 label
                    //（曾被「即梦会员（本地 CLI）」10 字长名挤乱布局）；悬停 title 看全文。
                    <span
                      title={option.trailing}
                      className={cn('ml-auto shrink-0 max-w-[96px] truncate text-micro leading-none px-1.5 py-[1px] rounded-pill', toneClass(option.trailingTone, 'trailing'))}
                    >
                      {option.trailing}
                    </span>
                  ) : null}
                  <span className={cn('shrink-0 w-3.5 grid place-items-center', option.trailing ? '' : 'ml-auto', isSel ? '' : 'invisible')} aria-hidden>
                    <IconCheck size={14} stroke={1.6} className="text-oxlyc-accent" aria-hidden />
                  </span>
                </span>
              </Combobox.Option>
            )
          })}
        </Combobox.Options>
        {dropdownOpened && footerActions?.length ? <Combobox.Footer>
          {footerActions.map(action => <button key={action.label} type="button" className="flex w-full items-center justify-between rounded-oxlyc-sm px-2 py-2 text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05"
            onClick={() => { combobox.closeDropdown(); action.onSelect() }}>
            {action.label}<IconChevronDown size={12} style={{ transform: 'rotate(-90deg)' }} aria-hidden />
          </button>)}
        </Combobox.Footer> : null}
      </Combobox.Dropdown>
    </Combobox>
  )
}
