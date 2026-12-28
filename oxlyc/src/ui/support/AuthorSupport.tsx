import React from 'react'
import { useTranslation } from 'react-i18next'
import { AUTHOR_WECHAT, copyAuthorWeChat } from './supportContact'

/** A quiet, user-initiated contact action; never opens a chat or sends diagnostics. */
export function AuthorSupport({ context = 'error', className = '' }: {
  context?: 'about' | 'error' | 'connection'
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const [copyState, setCopyState] = React.useState<'idle' | 'copied' | 'failed'>('idle')
  return <div data-author-support className={`text-micro leading-relaxed text-oxlyc-ink-60 ${className}`}>
    {context !== 'about' ? <p className="m-0 mb-1">{t(context === 'connection' ? 'support.connectionHint' : 'support.errorHint')}</p> : null}
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="select-text">{t('support.authorWechat', { wechat: AUTHOR_WECHAT })}</span>
      <button type="button"
        className="rounded-oxlyc-sm border-0 bg-transparent px-1 py-0.5 text-inherit underline decoration-oxlyc-line underline-offset-2 hover:text-oxlyc-ink focus-visible:outline focus-visible:outline-1 focus-visible:outline-offset-2"
        onPointerDown={event => event.stopPropagation()}
        onClick={event => {
          event.stopPropagation()
          setCopyState('idle')
          void copyAuthorWeChat().then(copied => setCopyState(copied ? 'copied' : 'failed'))
        }}>
        {t('support.copyWechat')}
      </button>
      <span role="status" aria-live="polite">
        {copyState === 'copied' ? t('support.copied') : copyState === 'failed' ? t('support.copyFailed') : ''}
      </span>
    </div>
  </div>
}
