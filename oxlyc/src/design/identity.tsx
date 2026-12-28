import type { CSSProperties, HTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../utils/cn'
import { SemanticDotIcon } from '../ui/animation/SemanticDotIcon'
import type { SemanticDotKind } from '../ui/animation/semanticDotFrames'

type OxlycBrandProps = {
  markSize?: number
  wordSize?: number
  className?: string
}

type OxlycLogoMarkProps = {
  size?: number
  className?: string
}

type OxlycLoadingMarkProps = {
  kind?: SemanticDotKind
  size?: number
  className?: string
  label?: string
}

type OxlycAILabelProps = {
  markSize?: number
  wordSize?: number
  className?: string
  suffix?: string
  suffixVariant?: 'plain' | 'dot'
}

type OxlycStepperProps = {
  value: 'creation' | 'generation' | 'preview'
  onChange: (mode: 'creation' | 'generation' | 'preview') => void
}

type OxlycWordmarkProps = {
  /** 字号 px；缺省则继承父级 font-size（如放进 h1 用 text-display）。 */
  fontSize?: number
  className?: string
} & HTMLAttributes<HTMLSpanElement>

const DOT_WORDMARK: Record<string, readonly string[]> = {
  D: ['110', '101', '101', '101', '110'],
  o: ['000', '000', '111', '101', '111'],
  p: ['000', '000', '110', '101', '110', '100'],
  i: ['010', '000', '010', '010', '010'],
  a: ['010', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111'],
  x: ['101', '101', '010', '101', '101'],
  l: ['100', '100', '100', '100', '111'],
  y: ['101', '101', '010', '010', '010'],
  c: ['111', '100', '100', '100', '111'],
}

function DotMatrixText({ text, className }: { text: string; className?: string }): React.JSX.Element {
  const letters = [...text].map((letter) => DOT_WORDMARK[letter] ? letter : letter.toLowerCase()).filter((letter) => DOT_WORDMARK[letter])
  const viewBoxWidth = Math.max(1, letters.length * 15 + 1)
  return (
    <span className={cn('inline-flex items-center leading-none', className)} aria-hidden="true">
      <svg
        viewBox={`0 0 ${viewBoxWidth} 20`}
        height="1em"
        width={`${viewBoxWidth / 20}em`}
        fill="currentColor"
        aria-hidden="true"
      >
        {letters.flatMap((letter, letterIndex) =>
          DOT_WORDMARK[letter].flatMap((row, y) =>
            [...row].map((cell, x) => cell === '1' ? (
              <circle
                key={`${letter}-${letterIndex}-${x}-${y}`}
                cx={2 + letterIndex * 15 + x * 4}
                cy={2 + y * 4}
                r="1.35"
              />
            ) : null),
          ),
        )}
      </svg>
    </span>
  )
}


/** Six rows give the lowercase p its descender below the other letters. */
export function OxlycWordmark({ fontSize, className, ...rest }: OxlycWordmarkProps): React.JSX.Element {
  const { t } = useTranslation()
  const letters = ['D', 'o', 'p', 'i'] as const
  return (
    <span
      className={cn('oxlyc-wordmark', 'inline-flex items-center leading-none', className)}
      style={fontSize ? { fontSize } : undefined}
      aria-label={t('brand.name')}
      {...rest}
    >
      <svg viewBox="0 0 61 24" height="1.2em" width="3.05em" fill="currentColor" aria-hidden="true">
        {letters.flatMap((letter, letterIndex) =>
          DOT_WORDMARK[letter].flatMap((row, y) =>
            [...row].map((cell, x) =>
              cell === '1' ? (
                <circle
                  key={`${letter}-${x}-${y}`}
                  cx={2 + letterIndex * 15 + x * 4}
                  cy={2 + y * 4}
                  r="1.35"
                  fill={letter === 'p' ? 'var(--oxlyc-accent)' : 'currentColor'}
                />
              ) : null,
            ),
          ),
        )}
      </svg>
    </span>
  )
}

export function OxlycBrand({ markSize = 26, wordSize = 17, className }: OxlycBrandProps): React.JSX.Element {
  const { t } = useTranslation()

  return (
    <div
      className={cn('oxlyc-brand', 'inline-flex items-center gap-2 shrink-0', className)}
      aria-label={t('brand.name')}
    >
      <OxlycLogoMark size={markSize} />
      <OxlycWordmark fontSize={wordSize} className="oxlyc-brand__word text-oxlyc-ink" aria-hidden="true" />
    </div>
  )
}

export function OxlycLogoMark({ size = 24, className }: OxlycLogoMarkProps): React.JSX.Element {
  return (
    <img
      src="./oxlyc-logo.svg"
      alt=""
      width={size}
      height={size}
      aria-hidden="true"
      className={cn('oxlyc-logo-mark', 'block shrink-0', className)}
    />
  )
}

export function OxlycLoadingMark({ size = 18, className, label, kind = 'loading' }: OxlycLoadingMarkProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <span
      className={cn(
        'oxlyc-loading-mark',
        'inline-grid place-items-center flex-none leading-none',
        className,
      )}
      aria-label={label ?? t('common.loading')}
      role="status"
      style={{ '--oxlyc-loading-size': `${size}px`, width: `${size}px`, height: `${size}px` } as CSSProperties}
    >
      <SemanticDotIcon kind={kind} size={size} badge autoplay />
    </span>
  )
}

export function OxlycAILabel({
  markSize = 22,
  wordSize = 14,
  className,
  suffix = 'AI',
  suffixVariant = 'plain',
}: OxlycAILabelProps): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <div
      className={cn('oxlyc-ai-label', 'inline-flex items-center gap-2 shrink-0', className)}
      aria-label={t('brand.aiLabel', { suffix })}
    >
      <OxlycLogoMark size={markSize} />
      <span className={cn('oxlyc-ai-label__text', 'inline-flex items-center gap-[0.45em] whitespace-nowrap leading-none')} style={{ fontSize: wordSize }}>
        <OxlycWordmark className="oxlyc-ai-label__word text-oxlyc-ink" />
        {suffixVariant === 'dot' ? (
          <DotMatrixText text={suffix} className="oxlyc-ai-label__suffix text-oxlyc-ink" />
        ) : (
          <span className={cn('oxlyc-ai-label__suffix', 'block leading-none font-oxlyc-sans font-normal text-oxlyc-ink-60 tracking-normal')}>
            {suffix}
          </span>
        )}
      </span>
    </div>
  )
}

export function OxlycStepper({ value, onChange }: OxlycStepperProps): React.JSX.Element {
  const { t } = useTranslation()
  const tabs: { mode: OxlycStepperProps['value']; label: string }[] = [
    { mode: 'creation', label: t('workspace.creationTab') },
    { mode: 'generation', label: t('workspace.generationTab') },
    { mode: 'preview', label: t('workspace.previewTab') },
  ]
  return (
    <nav
      className={cn(
        'oxlyc-stepper',
        'inline-flex items-center gap-0.5 p-1 border border-oxlyc-line-soft rounded-full bg-[var(--oxlyc-ink-05)]',
      )}
      aria-label={t('workspace.switchLabel')}
    >
      {tabs.map((tab) => (
        <button
          key={tab.mode}
          className={cn(
            'oxlyc-stepper__step',
            'inline-flex items-center px-3.5 py-[5px] border-0 rounded-full bg-transparent text-oxlyc-ink-60 font-inherit text-body-sm font-medium cursor-pointer',
            'transition-[background,color,box-shadow] ease-oxlyc-fast',
            'hover:text-oxlyc-ink',
            'data-[state=active]:bg-oxlyc-paper data-[state=active]:text-oxlyc-ink data-[state=active]:shadow-oxlyc-sm',
          )}
          type="button"
          aria-current={value === tab.mode ? 'page' : undefined}
          data-state={value === tab.mode ? 'active' : 'idle'}
          data-mode={tab.mode}
          onClick={() => onChange(tab.mode)}
        >
          {tab.label}
        </button>
      ))}
    </nav>
  )
}
