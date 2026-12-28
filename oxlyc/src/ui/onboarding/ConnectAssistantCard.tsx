import React from 'react'
import { useCanvasMcpText } from './useCanvasMcpText'
import { useTranslation } from 'react-i18next'
import {
  IconAlertTriangle, IconSparkles, IconCheck, IconChevronDown, IconCircleCheck,
  IconCode, IconCube, IconPlugConnected, IconRefresh, IconTerminal2, IconTrash,
} from '@tabler/icons-react'
import { getDesktopBridge } from '../../desktop/bridge'
import { FoldableModelCard } from './FoldableModelCard'
import { DesignCheckbox, OxlycSegmented, WorkbenchButton } from '../../design'
import type { McpInfo, McpPolicy, McpVerifyResult } from '../../desktop/mcpBridgeTypes'
import { CanvasMcpGuide, CopyValue } from './CanvasMcpGuide'
import { clientNames, connectionPlan, initialClient, managedClient, mcpClients, singleServer, type CanvasMcpClient } from './canvasMcpClients'
import workbuddyLogo from '../../assets/account-login/workbuddy.png'
import codexLogo from '../../assets/account-login/codex.svg'
import qoderLogo from '../../assets/account-login/qoder.svg'
import './canvasMcp.css'

export type { McpInfo }
type Props = { info: McpInfo | null; onChanged: () => void; standalone?: boolean }
type SetupProps = { info: McpInfo; onChanged: () => void }
const icons = { claude: IconSparkles, cursor: IconCube, other: IconCode }

function ClientMark({ client }: { client: CanvasMcpClient }) {
  if (client === 'workbuddy' || client === 'qoder' || client === 'codex')
    return <img src={client === 'codex' ? codexLogo : client === 'workbuddy' ? workbuddyLogo : qoderLogo} width={20} height={20} alt="" />
  const Icon = icons[client]
  return <Icon size={21} stroke={1.7} aria-hidden />
}

// The original extensions entry and the dedicated settings page share one flow.
export function ConnectAssistantCard({ info, onChanged, standalone }: Props) {
  const { t } = useTranslation()
  if (!info) return null
  const content = <McpSetup info={info} onChanged={onChanged} />
  if (standalone) return content
  const configured = Object.values(info.clients).some(c => c.installed)
  return <FoldableModelCard glyph={<IconTerminal2 size={16} />} glyphTone="ink"
    name={t('onboardingProviders.assistant.name')} subtitle={t('onboardingProviders.assistant.subtitle')}
    status="todo" statusLabel={configured ? t('onboardingProviders.canvasMcp.saved') : 'MCP'}>
    {content}
  </FoldableModelCard>
}

function McpSetup({ info, onChanged }: SetupProps) {
  const { t } = useCanvasMcpText()
  const [target, setTarget] = React.useState<CanvasMcpClient>(() => initialClient(info))
  const name = (id: CanvasMcpClient) => id === 'other' ? t('general') : clientNames[id]
  return <div className="canvas-mcp" data-settings-section="canvas-mcp">
    <div className="canvas-mcp-head">
      <div><h2>{t('title')}</h2><p>{t('intro')}</p></div>
      <CanvasMcpGuide target={target} label={name(target)} />
    </div>
    <div className="canvas-mcp-heading"><h3><span className="canvas-mcp-number">1</span>{t('choose')}</h3><span>{t('local')}</span></div>
    <div role="group" aria-label={t('choose')} className="canvas-mcp-clients">
      {mcpClients.map(key => <button key={key} type="button" aria-pressed={key === target}
        data-mcp-client={key} onClick={() => setTarget(key)}>
        <ClientMark client={key} />
        <span><strong>{name(key)}</strong><small>{!managedClient(key) ? t('manual') : info.clients[key].configIssue
          ? t('attention') : info.clients[key].installed ? t('saved') : t('auto')}</small></span>
        {target === key && <IconCheck size={16} aria-hidden />}
      </button>)}
    </div>
    {info.tokenReady
      ? <ClientConnection key={target} info={info} target={target} label={name(target)} onChanged={onChanged} />
      : <CredentialNotice onChanged={onChanged} />}
  </div>
}

function CredentialNotice({ onChanged }: Pick<Props, 'onChanged'>) {
  const { t } = useTranslation()
  return <div className="canvas-mcp-actions" role="alert">
    {t('onboardingProviders.assistant.credentialPending')}
    <WorkbenchButton onClick={onChanged}>{t('onboardingProviders.canvasMcp.retry')}</WorkbenchButton>
  </div>
}

type ClientProps = SetupProps & { target: CanvasMcpClient; label: string }
function ClientConnection({ info, onChanged, target, label }: ClientProps) {
  const { t, legacy } = useCanvasMcpText()
  const [draft, setDraft] = React.useState<McpPolicy | null>(null)
  const [error, setError] = React.useState('')
  const [removing, setRemoving] = React.useState(false)
  const [removed, setRemoved] = React.useState(false)
  const [revision, recheck] = React.useReducer((v: number) => v + 1, 0)
  const { installed, changed, policy, snippet, path, format, issue } = connectionPlan(info, target, draft)
  const capability = getDesktopBridge()?.capability
  const managed = managedClient(target)
  const checkSaved = installed && !changed
  const id = [revision, checkSaved, policy.readOnly, policy.canvasProfile].join('-')
  const [brokenId, setBrokenId] = React.useState('')
  const broken = brokenId === id && checkSaved
  // Keep showing the chosen configuration until the asynchronous read-back.
  // Resetting earlier would briefly probe the old permissions after saving.
  React.useEffect(() => {
    if (checkSaved && draft) setDraft(null)
  }, [checkSaved, draft])

  function choose(next: McpPolicy) {
    setDraft(next)
    setRemoving(false)
    setError('')
    setRemoved(false)
    setBrokenId('')
  }

  // File mutation is always an explicit action for a supported client key.
  function write(remove: boolean) {
    if (!managed || !capability || !snippet) return
    try {
      // Without an explicit permission change, let the host preserve the policy
      // from disk even if the user changed it after opening this panel.
      const result = remove ? capability.uninstallMcp(target) : capability.installMcp(target, draft ?? undefined)
      if (!result.ok) throw new Error(t('unavailable'))
      setRemoved(remove)
      if (remove) setDraft(null)
      setError('')
      setRemoving(false)
      setBrokenId('')
      if (broken && !remove) recheck()
      onChanged()
    } catch (err) {
      setError(legacy(remove ? 'disconnectFailed' : 'connectFailed', { message: err instanceof Error ? err.message : t('unavailable') }))
    }
  }

  if (issue) return <div className="canvas-mcp-details">
    <p role="alert">{t(issue, { client: label, format })}</p>
    <code>{path}</code>
    <div className="canvas-mcp-actions">
      <WorkbenchButton onClick={onChanged}>{t('retry')}</WorkbenchButton>
      {path && <CopyValue text={path} label={t('copyPath')} />}
    </div>
  </div>
  if (!snippet) return <div role="alert">{t('noTemplate')}</div>
  const single = !managed ? singleServer(snippet) : undefined
  const client = { client: label }
  const install = !installed ? legacy('connect', client) : broken ? legacy('reconnect', client) : legacy('savePolicy')
  const prompt = t('ask')

  return <>
    <section>
      <div className="canvas-mcp-heading"><h3><span className="canvas-mcp-number">2</span>{t('setup', client)}</h3></div>
      <div className="canvas-mcp-surface">
        <p className="canvas-mcp-instructions">{managed
          ? changed ? t('changed', client) : installed ? t('installed', client) : t('installInfo')
          : t(`where.${target}`)}</p>
        <p>{t(policy.readOnly ? 'limited' : 'policy')}</p>
        {policy.canvasProfile && <p>{t('compactNotice')}</p>}
        <div className="canvas-mcp-actions" key={id}>
          {managed && (!installed || changed || broken) && <WorkbenchButton className="canvas-mcp-primary"
            disabled={!capability?.installMcp} onClick={() => write(false)}>
            <IconPlugConnected aria-hidden />{install}
          </WorkbenchButton>}
          <CopyValue primary={!managed} text={snippet} label={legacy('copyConfig')} />
          <ServiceProbe target={target} saved={checkSaved} policy={policy} markStale={setBrokenId} id={id} onReload={onChanged} />
        </div>
        {!managed && <p>{t('merge')}</p>}
        <details className="canvas-mcp-details">
          <summary>{t('show')} · {format} <IconChevronDown size={15} aria-hidden /></summary>
          <div className="canvas-mcp-line" />
          <div className="canvas-mcp-access">
            <OxlycSegmented ariaLabel={t('access')} value={policy.readOnly ? 'read' : 'full'}
              options={[{ value: 'full', label: t('full') }, { value: 'read', label: t('restrict') }]}
              onChange={value => choose({ ...policy, readOnly: value === 'read' })} />
            <DesignCheckbox checked={policy.canvasProfile} label={t('compactTitle')}
              onChange={e => choose({ ...policy, canvasProfile: e.currentTarget.checked })} />
          </div>
          <p>{t('compact')}</p>
          {managed && <><p>{t(`where.${target}`)}</p><p>{t('merge')}</p></>}
          {path && <code>{path}</code>}
          <pre tabIndex={0} aria-label={t('config', { format })}>{snippet}</pre>
          <p>{t('fields')}</p>
          <div className="canvas-mcp-actions">
            {path && <CopyValue text={path} label={t('copyPath')} />}
            {info.server?.command && <CopyValue text={info.server.command} label={t('copyCommand')} />}
            {single && <CopyValue text={single} label={t('copyEntry')} />}
          </div>
        </details>
        {installed && (removing ? <div className="canvas-mcp-actions">
          <span>{t('remove', client)}</span>
          <WorkbenchButton onClick={() => setRemoving(false)}>{t('cancel')}</WorkbenchButton>
          <WorkbenchButton className="canvas-mcp-remove" onClick={() => write(true)}>{t('confirmRemoval')}</WorkbenchButton>
        </div> : <button type="button" className="canvas-mcp-remove" onClick={() => setRemoving(true)}>
          <IconTrash size={15} aria-hidden />{legacy('disconnect')}
        </button>)}
        {removed && !installed && <p role="status">{t('removed', client)}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </section>
    <section>
      <div className="canvas-mcp-heading"><h3><span className="canvas-mcp-number">3</span>{t('next', client)}</h3></div>
      <p>{t('first')}</p>
      <div className="canvas-mcp-prompt rounded-oxlyc-sm bg-oxlyc-ink-05">
        <div>“{prompt}”</div><CopyValue text={prompt} label={t('copyPrompt')} />
      </div>
      <p>{t('confirm')}</p>
    </section>
  </>
}

type ProbeProps = {
  target: CanvasMcpClient; saved: boolean; policy: McpPolicy
  markStale: (key: string) => void; id: string; onReload: () => void
}

function ServiceProbe({ target, saved, policy, markStale, id, onReload }: ProbeProps) {
  const { t } = useCanvasMcpText()
  const [run, check] = React.useReducer((v: number) => v + 1, saved ? 1 : 0)
  const [result, setResult] = React.useState<McpVerifyResult>()
  const capability = getDesktopBridge()?.capability
  const verify = saved ? capability?.verifyMcp : capability?.verifyMcpTemplate
  const { readOnly, canvasProfile } = policy
  React.useEffect(() => {
    if (!run || !verify) return
    let active = true
    setResult(undefined)
    markStale('')
    void (async () => {
      try {
        const response = saved && managedClient(target) ? await capability?.verifyMcp?.(target)
          : await capability?.verifyMcpTemplate?.({ readOnly, canvasProfile })
        if (active && response) {
          setResult(response)
          // A slow startup or an external removal is not a reason to reinstall.
          if (response.stale) markStale(id)
        }
      } catch {
        if (active) {
          setResult({ ok: false, reason: 'spawn-failed', stale: false, detail: '', latencyMs: null, toolCount: null })
        }
      }
    })()
    return () => { active = false }
  }, [run, verify, saved, target, readOnly, canvasProfile, capability, id, markStale])

  if (!verify) return <p>{t('noVerify')}</p>
  const checking = !!run && !result
  if (saved && result?.reason === 'not-installed') return <>
    <p>{t('missing')}</p><WorkbenchButton onClick={onReload}>{t('refresh')}</WorkbenchButton>
  </>
  return <>
    <WorkbenchButton disabled={checking} onClick={check}><IconRefresh aria-hidden />{t(saved ? 'checkSaved' : 'check')}</WorkbenchButton>
    {run > 0 && <div className="canvas-mcp-check" role="status">
      {result?.ok ? <IconCircleCheck size={17} className="text-workbench-success" aria-hidden /> :
        result && <IconAlertTriangle size={17} className="text-workbench-danger" aria-hidden />}
      <div>{checking ? t('checking') : result?.ok ? t(saved ? 'verified' : 'ready', { count: result.toolCount })
        : t(result?.stale ? 'stale' : result?.reason === 'timeout' ? 'timeout' : 'failed')}
        {result?.ok && <p>{t('localOnly')}</p>}
      </div>
    </div>}
  </>
}
