import { ActionIcon, Button, type ActionIconProps, type ButtonProps } from '@mantine/core'
import { forwardRef, type ButtonHTMLAttributes, type ComponentPropsWithoutRef, type ReactNode } from 'react'
import { cn } from '../utils/cn'
import { OxlycLoadingMark } from './identity'

export type IconActionButtonProps = Omit<ActionIconProps, 'children'> & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'color'> & {
  icon: ReactNode
}

export const IconActionButton = forwardRef<HTMLButtonElement, IconActionButtonProps>(function IconActionButton({
  icon,
  className,
  disabled,
  loading = false,
  variant = 'subtle',
  ...props
}, ref): React.JSX.Element {
  const rootClassName = cn(
    'tc-icon-action-button',
    'inline-flex items-center justify-center',
    'size-8 rounded-workbench-control',
    'text-workbench-muted',
    'transition-[background,color] duration-150 ease-out',
    'hover:bg-workbench-hover hover:text-workbench-ink',
    'disabled:opacity-40 disabled:cursor-not-allowed',
    className,
  )
  const isLoading = Boolean(loading)

  return (
    <ActionIcon
      {...props}
      ref={ref}
      className={rootClassName}
      disabled={disabled || isLoading}
      loading={false}
      radius="xs"
      variant={variant}
      aria-busy={isLoading || undefined}
    >
      {isLoading ? <OxlycLoadingMark size={14} /> : icon}
    </ActionIcon>
  )
})

export type DesignButtonProps = ButtonProps & ComponentPropsWithoutRef<'button'>

export function DesignButton({
  children,
  className,
  disabled,
  leftSection,
  loading = false,
  radius = 'sm',
  variant = 'light',
  ...props
}: DesignButtonProps): React.JSX.Element {
  const rootClassName = cn(
    'tc-design-button',
    'inline-flex items-center justify-center gap-1.5',
    'h-8 px-3 rounded-oxlyc-sm',
    'text-body-sm font-medium',
    'transition-[background,color,border-color] duration-150 ease-out',
    'disabled:opacity-50 disabled:cursor-not-allowed',
    className,
  )
  const isLoading = Boolean(loading)

  return (
    <Button
      {...props}
      data-studio-primary={variant === 'filled' && !props.color ? '' : undefined}
      className={rootClassName}
      disabled={disabled || isLoading}
      leftSection={isLoading ? <OxlycLoadingMark size={14} /> : leftSection}
      loading={false}
      radius={radius}
      variant={variant}
      aria-busy={isLoading || undefined}
    >
      {children}
    </Button>
  )
}

export { WorkbenchIconButton } from './workbenchActions'
export type { WorkbenchIconButtonProps } from './workbenchActions'

export type ActionCardProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  icon: ReactNode
  title: string
  description: string
  variant?: 'primary' | 'default'
  actionLabel?: string
  decoration?: ReactNode
}

/**
 * 起始页主入口动作卡片（设计系统 §3.2）。
 * 比按钮大一个量级（280×88），用尺寸/形态/位置三重区隔承载页面级主操作；
 * 一页至多一张 primary。低频操作不要用它（用 WorkbenchButton）。
 */
export function ActionCard({
  icon,
  title,
  description,
  variant = 'default',
  actionLabel,
  decoration,
  className,
  type = 'button',
  ...props
}: ActionCardProps): React.JSX.Element {
  const isPrimary = variant === 'primary'
  return (
    <button
      {...props}
      type={type}
      data-variant={variant}
      className={cn(
        'tc-action-card',
        'flex items-center gap-3 w-[280px] h-[88px] px-5 text-left cursor-pointer font-inherit',
        'rounded-oxlyc border shadow-oxlyc-sm',
        'transition-[background,border-color,box-shadow,transform] duration-150 ease-out',
        'hover:-translate-y-0.5 hover:shadow-oxlyc-md active:translate-y-0 active:shadow-oxlyc-sm',
        'disabled:opacity-50 disabled:cursor-not-allowed',
        isPrimary
          ? 'border-oxlyc-ink bg-oxlyc-ink text-oxlyc-paper hover:bg-oxlyc-accent hover:border-oxlyc-accent'
          : 'border-oxlyc-line bg-oxlyc-paper text-oxlyc-ink hover:border-oxlyc-ink-20',
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'tc-action-card__icon shrink-0 inline-grid place-items-center size-10 rounded-full',
          isPrimary
            ? 'bg-[color-mix(in_oklch,var(--oxlyc-paper)_14%,transparent)] text-oxlyc-paper'
            : 'bg-oxlyc-ink-05 text-oxlyc-ink-80',
        )}
      >
        {icon}
      </span>
      <span className="tc-action-card__content flex-1 min-w-0">
        <span className="tc-action-card__title block text-body font-semibold truncate">{title}</span>
        <span
          className={cn(
            'tc-action-card__description block mt-0.5 text-caption truncate',
            isPrimary
              ? 'text-[color-mix(in_oklch,var(--oxlyc-paper)_72%,transparent)]'
              : 'text-oxlyc-ink-60',
          )}
        >
          {description}
        </span>
      </span>
      {actionLabel ? (
        <span className="tc-action-card__action">{actionLabel}<span aria-hidden="true">↗</span></span>
      ) : null}
      {decoration ? (
        <span className="tc-action-card__decoration" aria-hidden="true">{decoration}</span>
      ) : null}
    </button>
  )
}

// 变体/尺寸 = 工作区按钮的唯一真相源:卡片动作(确认/拒绝/整笔撤销/撤销这次改动/让AI修…)
// 一律走 variant+size,不再各处 ad-hoc className 各覆写一套(那是「明显不是一个设计风格」的根因)。
const WORKBENCH_BUTTON_SIZE = {
  md: 'h-8 px-3 text-body-sm',
  sm: 'h-7 px-3 text-caption', // 时间线卡片内的紧凑动作
} as const

const WORKBENCH_BUTTON_VARIANT = {
  // 次要/幽灵:边框 + 浅底,工作区默认。
  default: cn(
    'border border-workbench-border-soft bg-workbench-surface text-workbench-ink',
    'hover:bg-workbench-hover active:bg-workbench-pressed',
  ),
  // 主操作与库页面共用强调色；文字随主题保持对比度。
  primary: cn(
    'border-0 bg-oxlyc-accent text-oxlyc-bg',
    'hover:opacity-90',
  ),
  // 强调文字:幽灵底 + accent 字(「让 AI 修一下」这类引导操作)。
  accent: cn(
    'border border-workbench-border-soft bg-workbench-surface text-oxlyc-accent',
    'hover:bg-workbench-hover',
  ),
} as const

export type WorkbenchButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  children?: ReactNode
  /** pending 规范 #2:点击触发 async 时置 true → 品牌 N 转圈占位 + 自动禁用 + aria-busy。 */
  loading?: boolean
  variant?: keyof typeof WORKBENCH_BUTTON_VARIANT
  size?: keyof typeof WORKBENCH_BUTTON_SIZE
}

export function WorkbenchButton({
  children,
  className,
  type = 'button',
  loading = false,
  disabled,
  variant = 'default',
  size = 'md',
  ...props
}: WorkbenchButtonProps): React.JSX.Element {
  const rootClassName = cn(
    'tc-workbench-button',
    // whitespace-nowrap:按钮文字永不逐字折行(根因治本)——窄容器里被挤压时宁可溢出/由
    // 调用处给 shrink-0,也绝不把「整笔撤销」这种 4 字标签折成竖排(2026-06-23 用户截图根因)。
    'inline-flex items-center justify-center gap-1.5 rounded-workbench-control font-medium whitespace-nowrap',
    'cursor-pointer',
    'transition-[background,border-color,color,box-shadow] duration-150 ease-out',
    'disabled:opacity-50 disabled:cursor-not-allowed',
    '[&>svg]:size-4 [&>svg]:stroke-2',
    WORKBENCH_BUTTON_SIZE[size],
    WORKBENCH_BUTTON_VARIANT[variant],
    className,
  )

  return (
    <button
      {...props}
      className={rootClassName}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
    >
      {loading ? <OxlycLoadingMark size={14} /> : null}
      {children}
    </button>
  )
}
