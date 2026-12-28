import React from 'react'
import { cn } from '../../utils/cn'
import { useOxlycColorScheme } from '../../theme/colorScheme'
import { useTranslation } from 'react-i18next'
import { DotMatrixIcon } from '../app-shell/DotMatrixIcon'

type ThemeToggleButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement>

export function ThemeToggleButton({ className, ...props }: ThemeToggleButtonProps): React.JSX.Element {
  const { t } = useTranslation()
  const { isDark, toggleColorScheme } = useOxlycColorScheme()
  const label = isDark ? t('theme.switchToLight') : t('theme.switchToDark')

  return (
    <button
      {...props}
      type={props.type ?? 'button'}
      aria-label={props['aria-label'] ?? label}
      aria-pressed={isDark}
      title={props.title ?? label}
      onClick={(event) => {
        props.onClick?.(event)
        if (!event.defaultPrevented) toggleColorScheme()
      }}
      className={cn(
        'inline-grid place-items-center size-8 rounded-oxlyc-sm border border-transparent',
        'bg-transparent text-[var(--oxlyc-ink-60)] cursor-pointer',
        'transition-[background,border-color,color] duration-[var(--oxlyc-transition-fast)]',
        'hover:bg-[var(--oxlyc-ink-05)] hover:text-[var(--oxlyc-ink)]',
        'focus-visible:outline-2 focus-visible:outline-[var(--oxlyc-accent)] focus-visible:outline-offset-2',
        className,
      )}
    >
      <DotMatrixIcon name={isDark ? 'theme-light' : 'theme-dark'} size={18} />
    </button>
  )
}
