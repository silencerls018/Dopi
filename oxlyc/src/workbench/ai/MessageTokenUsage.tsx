import { cn } from '../../utils/cn'
import type { AgentUsage } from '../../api/desktopClient'
import { useTranslation } from 'react-i18next'

function million(tokens: number): string {
  return `${(Math.max(0, tokens) / 1_000_000).toFixed(3)}M`
}

export function MessageTokenUsage({ usage }: { usage?: AgentUsage }): JSX.Element | null {
  const { t } = useTranslation()
  if (!usage || (!usage.promptTokens && !usage.completionTokens && !usage.totalTokens)) return null
  return (
    <div className={cn('mt-1 pl-7 text-micro text-oxlyc-ink-40 tabular-nums')}>
      {t('agentBanner.tokens.input')} {million(usage.promptTokens)} · {t('agentBanner.tokens.output')} {million(usage.completionTokens)} · {t('agentBanner.tokens.total')} {million(usage.totalTokens)}
    </div>
  )
}
