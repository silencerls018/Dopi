import React from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design'
import { AuthorSupport } from '../../ui/support/AuthorSupport'

export function PortableRuntimeError({ details }: { details?: string }): JSX.Element | null {
  const { t } = useTranslation()
  const [copied, setCopied] = React.useState(false)
  const [failed, setFailed] = React.useState(false)
  if (!details) return null
  return <details open className="mt-3 min-w-0 text-micro text-oxlyc-ink-60">
    <summary className="cursor-pointer font-medium">{t('portableRuntime.errorDetails')}</summary>
    <pre tabIndex={0} className="mt-2 max-h-64 select-text overflow-auto whitespace-pre-wrap break-all rounded-oxlyc-sm border border-oxlyc-line p-3">{details}</pre>
    <WorkbenchButton className="mt-2" onClick={() => {
      setFailed(false)
      void navigator.clipboard.writeText(details).then(() => setCopied(true)).catch(() => setFailed(true))
    }}>{t(copied ? 'portableRuntime.copied' : 'portableRuntime.copyError')}</WorkbenchButton>
    {failed ? <p role="status" className="mt-2">{t('portableRuntime.copyFailed')}</p> : null}
    <AuthorSupport className="mt-3" />
  </details>
}
