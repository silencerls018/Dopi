import React from 'react'
import { useCanvasMcpText } from './useCanvasMcpText'
import { useTranslation } from 'react-i18next'
import { IconArrowRight, IconBooks, IconCheck, IconCopy } from '@tabler/icons-react'
import { DesignModal, WorkbenchButton } from '../../design'
import { managedClient, type CanvasMcpClient } from './canvasMcpClients'

type Props = { target: CanvasMcpClient; label: string }

export function CanvasMcpGuide({ target, label }: Props) {
  const { t } = useCanvasMcpText()
  const [opened, setOpened] = React.useState(false)
  const steps = [
    [t('guideOne'), t('basics')],
    [t('guideTwo'), managedClient(target) ? t('oneClick', { client: label }) : t('paste') + ' ' + t(`where.${target}`)],
    [t('guideThree'), t('first')],
  ]
  return <>
    <WorkbenchButton onClick={() => setOpened(true)} aria-haspopup="dialog"><IconBooks aria-hidden />{t('guide')}</WorkbenchButton>
    <DesignModal opened={opened} onClose={() => setOpened(false)} centered zIndex={9400} size={540}
      title={t('helpTitle', { client: label })} closeButtonProps={{ 'aria-label': t('understand') }}>
      <div className="canvas-mcp-guide">
        <div className="canvas-mcp-guide__route">
          <strong>{label}</strong><IconArrowRight aria-hidden /><code>oxlyc · stdio</code><IconArrowRight aria-hidden /><strong>Dopi</strong>
        </div>
        <ol>{steps.map(([name, body], i) => <li key={name}>
          <span className="canvas-mcp-number">{i + 1}</span>
          <div><strong>{name}</strong><p>{body}</p>
            {i === 2 && <>
              <p className="select-text">“{t('ask')}”</p>
              <div className="canvas-mcp-actions"><CopyValue text={t('ask')} label={t('copyPrompt')} /></div>
              <p>{t('confirm')}</p>
            </>}
          </div>
        </li>)}</ol>
        <details><summary>{t('troubleshoot')}</summary><p>{t('tips')}</p></details>
        <div className="flex justify-end"><WorkbenchButton onClick={() => setOpened(false)}>{t('understand')}</WorkbenchButton></div>
      </div>
    </DesignModal>
  </>
}

// The fallback must still expose the exact requested text when clipboard
// access is denied. Changing client, permissions or snippet resets the result.
export function CopyValue({ text, label, primary }: { text: string; label: string; primary?: boolean }) {
  const { t } = useTranslation()
  const [result, setResult] = React.useState<{ text: string; ok: boolean }>()
  React.useEffect(() => {
    if (!result?.ok) return
    const timer = window.setTimeout(() => setResult(undefined), 1800)
    return () => window.clearTimeout(timer)
  }, [result])
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setResult({ text, ok: true })
    } catch { setResult({ text, ok: false }) }
  }
  const current = result?.text === text ? result : undefined
  return <>
    <WorkbenchButton className={primary ? 'canvas-mcp-primary' : undefined} onClick={copy}>
      {current?.ok ? <IconCheck aria-hidden /> : <IconCopy aria-hidden />}
      <span aria-live="polite">{current?.ok ? t('onboardingProviders.assistant.copied') : label}</span>
    </WorkbenchButton>
    {current && !current.ok && <label className="canvas-mcp-fallback">
      <span role="alert">{t('onboardingProviders.canvasMcp.copyFallback')}</span>
      <textarea readOnly aria-label={label} rows={3} value={text} onFocus={event => event.currentTarget.select()} />
    </label>}
  </>
}
