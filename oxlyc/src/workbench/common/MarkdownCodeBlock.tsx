import { useEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react'
import { IconCheck, IconClipboard } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design/workbenchActions'
import { copyTextToClipboard } from '../../utils/copyTextToClipboard'

/** The toolbar stays outside pre: selecting or copying code never includes its label. */
export function MarkdownCodeBlock({ className = '', ...props }: ComponentPropsWithoutRef<'pre'>): JSX.Element {
  const { t } = useTranslation()
  const pre = useRef<HTMLPreElement>(null)
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (status === 'idle') return
    const timer = window.setTimeout(() => setStatus('idle'), status === 'failed' ? 4000 : 1500)
    return () => window.clearTimeout(timer)
  }, [status])

  const copy = async () => {
    // Read at click time so streamed replies copy their latest text, with whitespace intact.
    const text = pre.current?.textContent
    if (text == null) return
    try { setStatus(await copyTextToClipboard(text) ? 'copied' : 'failed') }
    catch { setStatus('failed') }
  }

  return <div className={`markdown-code-block min-w-0 max-w-full rounded-oxlyc-sm bg-oxlyc-ink-05 ${className}`}>
    <pre ref={pre} className="m-0 max-w-full whitespace-pre-wrap break-words [overflow-wrap:anywhere] overflow-x-hidden px-3 pt-3 pb-1 text-oxlyc-ink-80 [&>code]:bg-transparent [&>code]:p-0" {...props} />
    {status === 'failed' ? <div role="alert" className="px-3 text-caption text-oxlyc-danger">{t('creationAi.textCopy.failed')}</div> : null}
    <div className="flex select-none items-center justify-end px-2 pb-1">
      <WorkbenchButton className="h-7 border-0 bg-transparent px-2 text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05"
        aria-label={t('creationAi.textCopy.block')} onClick={() => { void copy() }}>
        {status === 'copied' ? <IconCheck size={14} aria-hidden="true" /> : <IconClipboard size={14} aria-hidden="true" />}
        <span aria-live="polite">{t(status === 'copied' ? 'creationAi.textCopy.copied' : 'creationAi.textCopy.copy')}</span>
      </WorkbenchButton>
    </div>
  </div>
}
