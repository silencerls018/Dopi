import React from 'react'
import { useCanvasMcpText } from '../../ui/onboarding/useCanvasMcpText'
import { getDesktopBridge } from '../../desktop/bridge'
import { WorkbenchButton } from '../../design'
import { ConnectAssistantCard, type McpInfo } from '../../ui/onboarding/ConnectAssistantCard'

// No model inventory, account discovery or synchronous IPC on settings entry.
export default function CanvasMcpSection() {
  const { t } = useCanvasMcpText()
  const [info, setInfo] = React.useState<McpInfo>()
  const [failed, setFailed] = React.useState(false)
  const [revision, refresh] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => {
    let active = true
    setFailed(false)
    const timeout = window.setTimeout(() => { if (active) setFailed(true) }, 10000)
    void (async () => {
      try {
        const next = await getDesktopBridge()?.capability?.mcpInfoAsync?.()
        if (!next?.clients?.codex || !next.clients.claude || !next.clients.cursor) throw new Error('MCP unavailable')
        if (active) { setInfo(next); setFailed(false) }
      } catch {
        if (active) setFailed(true)
      } finally {
        window.clearTimeout(timeout)
      }
    })()
    return () => { active = false; window.clearTimeout(timeout) }
  }, [revision])
  if (failed) return <div className="flex flex-wrap items-center gap-3 py-4 text-body-sm" role="alert">
    {t('unavailable')}<WorkbenchButton onClick={refresh}>{t('retry')}</WorkbenchButton>
  </div>
  if (!info) return <div role="status" className="py-4 text-body-sm text-oxlyc-ink-60">{t('busy')}</div>
  return <ConnectAssistantCard standalone info={info} onChanged={refresh} />
}
