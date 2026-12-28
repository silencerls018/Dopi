import React from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design'
import { AuthorSupport } from '../../ui/support/AuthorSupport'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'

export function PortableRuntimeError({ details, collapsed = false }: { details?: string; collapsed?: boolean }): React.JSX.Element | null {
  const { t } = useTranslation()
  const [copy, setCopy] = React.useState<'idle' | 'copied' | 'failed'>('idle')
  React.useEffect(() => { setCopy('idle') }, [details])
  if (!details) return null
  return <details open={!collapsed} className="mt-2 min-w-0 text-micro text-oxlyc-ink-60">
    <summary className="cursor-pointer font-medium">{t('portableRuntime.errorDetails')}</summary>
    <WorkbenchButton className="mt-2" onClick={async () => {
      const ok = await copyTextToClipboard(details).catch(() => false)
      setCopy(ok ? 'copied' : 'failed')
    }}>{t(copy === 'copied' ? 'portableRuntime.copied' : 'portableRuntime.copyError')}</WorkbenchButton>
    {copy === 'failed' ? <p role="status" className="mt-2">{t('portableRuntime.copyFailed')}</p> : null}
    <pre tabIndex={0} className="mt-2 max-h-64 select-text overflow-auto whitespace-pre-wrap break-all rounded-oxlyc-sm border border-oxlyc-line p-3">{details}</pre>
    <AuthorSupport className="mt-3" />
  </details>
}
