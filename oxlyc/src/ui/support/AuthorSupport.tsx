import React from 'react'
import { useTranslation } from 'react-i18next'
import { SUPPORT_URL } from './supportContact'

export function AuthorSupport({ context = 'error', className = '' }: {
  context?: 'about' | 'error' | 'connection'
  className?: string
}): JSX.Element {
  const { t } = useTranslation()
  return <div data-author-support className={`text-micro leading-relaxed text-oxlyc-ink-60 ${className}`}>
    {context !== 'about' && <p className="m-0 mb-1">{t(context === 'connection' ? 'support.connectionHint' : 'support.errorHint')}</p>}
    <a href={SUPPORT_URL} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-oxlyc-ink">
      {t('support.openIssues')}
    </a>
  </div>
}
