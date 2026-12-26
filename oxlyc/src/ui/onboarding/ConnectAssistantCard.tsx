/**
 * 接入 AI 编程助手卡（见 docs/archive/plan/2026-06-22-multi-client-mcp-connect.md）。
 *
 * 一键把 oxlyc 接进 Claude Code / Codex / Cursor 的 MCP——用户不读配置、不找路径、不学命令。
 * 不冗余：单卡 + 一行分段切目标（DesignSegmentedControl，§3.4），同一个「一键接入/状态/撤销」随之变；
 * 其余助手（Cline/Windsurf…）走「复制配置」。主操作 = 写各客户端配置的 oxlyc 条目（合并 + 备份，mcpConfig）。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconTerminal2, IconPlugConnected, IconCopy, IconCheck, IconCircleCheck, IconExternalLink,
  IconAlertTriangle, IconRefresh,
} from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../toast'
import { FoldableModelCard } from './FoldableModelCard'
import { DesignButton, DesignCheckbox, DesignSegmentedControl } from '../../design'
import type { McpInfo, McpPolicy, McpVerifyReason } from '../../desktop/mcpBridgeTypes'

const GUIDE_URL = 'https://github.com/silencerls018/Dopi/blob/main/oxlyc/docs/guide/capability-core-cli-mcp.md'
type ClientKey = 'claude' | 'codex' | 'cursor'
const CLIENT_LABEL: Record<ClientKey, string> = { claude: 'Claude Code', codex: 'Codex', cursor: 'Cursor' }
const CLIENT_ORDER: ClientKey[] = ['claude', 'codex', 'cursor']

// 本卡只管一个方向：**让 AI 助手来用 oxlyc**（MCP）。
// 反方向的「oxlyc 去用 Codex 出图」已拆成独立的 CodexLocalImageCard，各开各的——此前接入 MCP 会
// 顺带开生图模型、撤销顺带关，且抽屉刷新还会把用户手动改的开关掰回来（冲用户数据）。别再接回来。
/**
 * 实连验证状态。**「配置里有 oxlyc 这行字」≠「还连得上」**——老版本写的 `node …/scripts/oxlyc-mcp.mjs`
 * 早已随仓库删除、从 dev 构建点的接入会把路径钉在随时会消失的 worktree 上，两者在旧口径下都显示
 * 「已接入」。只对匹配当前 Dopi 启动方式的配置进行真实握手，其他配置提示重新接入。
 */
// 卡头徽章只放「已接入 / 配置已失效 / 检测中」。曾试过在徽章里带握手耗时当证据，真机走查发现
// 卡头本来就窄，多这一截会把标题挤成「接入 AI 编程...」，且实测常是 0.0s（读起来像没算出来）。
// 「真的连上了」的证据改由展开后的「9 个工具可用」承担——那句更具体，也不跟标题抢位置。
type VerifyState = {
  phase: 'checking' | 'ok' | 'broken'
  toolCount: number | null
  reason: McpVerifyReason
}

const REASON_I18N: Partial<Record<McpVerifyReason, string>> = {
  'command-missing': 'commandMissing',
  'spawn-failed': 'spawnFailed',
  timeout: 'timeout',
  'handshake-failed': 'handshakeFailed',
}

// 桥类型单一真相源在 desktop/mcpBridgeTypes（此前这里手抄过一份，两处会各自漂移）。
export type { McpInfo }

type ConnectAssistantCardProps = {
  /** MCP 接入状态由父组件统一 fetch 后下传（单一来源，见 plan §4.1）；null = 不显（加载中/老 preload）。 */
  info: McpInfo | null
  /** 接入/撤销后冒泡，父组件重查 + 重新分桶。 */
  onChanged: () => void
}

export function ConnectAssistantCard({ info, onChanged }: ConnectAssistantCardProps): JSX.Element | null {
  const { t } = useTranslation()
  const [target, setTarget] = React.useState<ClientKey>('claude')
  const pickedDefault = React.useRef(false)
  const [busy, setBusy] = React.useState(false)
  const [copied, setCopied] = React.useState(false)
  const [error, setError] = React.useState('')
  const [verify, setVerify] = React.useState<VerifyState | null>(null)
  const [checkNonce, setCheckNonce] = React.useState(0)
  const [draft, setDraft] = React.useState<McpPolicy | null>(null)

  const capability = getDesktopBridge()?.capability

  // 首次拿到 info 时默认选已接入的客户端（没有则保持 Claude Code）。只挑一次，不抢用户后续切换。
  React.useEffect(() => {
    if (!info || pickedDefault.current) return
    pickedDefault.current = true
    const installed = CLIENT_ORDER.find((key) => info.clients[key]?.installed)
    if (installed) setTarget(installed)
  }, [info])

  // 打开面板即实连一次（只对「配置里有这条」的客户端跑，没接入的不 spawn）。
  // checkNonce：接入/重连后配置没变成「未接入」，靠布尔值触发不了重验，故显式打点。
  const verifyBridge = capability?.verifyMcp
  const targetInstalled = info?.clients[target]?.installed === true
  React.useEffect(() => {
    if (!verifyBridge || !targetInstalled) {
      setVerify(null)
      return
    }
    let alive = true
    setVerify({ phase: 'checking', toolCount: null, reason: 'ok' })
    void verifyBridge(target)
      .then((res) => {
        if (!alive) return
        setVerify({ phase: res.ok ? 'ok' : 'broken', toolCount: res.toolCount, reason: res.stale ? 'command-missing' : res.reason })
      })
      .catch(() => {
        // 老 preload / 桥异常：退回「只读配置」的老口径，不误报失效。
        if (alive) setVerify(null)
      })
    return () => {
      alive = false
    }
  }, [verifyBridge, target, targetInstalled, checkNonce])

  // 加载中 / 老 preload（无 capability.mcpInfo）：整卡不显，避免坏入口。
  if (!capability?.mcpInfo || !info) return null

  const label = CLIENT_LABEL[target]
  const client = info.clients[target]
  const policy = draft ?? client.policy
  const changed = policy && client.policy && (policy.readOnly !== client.policy.readOnly ||
    policy.canvasProfile !== client.policy.canvasProfile)
  const snippet = policy?.readOnly ? (policy.canvasProfile ? 'readOnlyCanvas' : 'readOnly')
    : (policy?.canvasProfile ? 'canvas' : 'standard')
  const choosePolicy = (next: McpPolicy) => {
    setDraft(next)
    setCopied(false)
    setError('')
  }

  const handleInstall = () => {
    if (!capability.installMcp) return
    setBusy(true)
    setError('')
    try {
      capability.installMcp(target, changed ? policy : undefined)
      setDraft(null)
      onChanged()
      setCheckNonce((n) => n + 1) // 重连后立刻复验，别让刚修好的还挂着「已失效」。
      toast(t('onboardingProviders.assistant.connectedToast', { client: label }), 'success')
    } catch (e) {
      setError(t('onboardingProviders.assistant.connectFailed', { message: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(false)
    }
  }

  const handleUninstall = () => {
    if (!capability.uninstallMcp) return
    setBusy(true)
    setError('')
    try {
      capability.uninstallMcp(target)
      setDraft(null)
      onChanged()
      toast(t('onboardingProviders.assistant.disconnectedToast'), 'success')
    } catch (e) {
      setError(t('onboardingProviders.assistant.disconnectFailed', { message: e instanceof Error ? e.message : String(e) }))
    } finally {
      setBusy(false)
    }
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(client.snippets?.[snippet] ?? client.snippet)
      setCopied(true)
      toast(t('onboardingProviders.assistant.copiedToast'), 'success')
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      setError(t('onboardingProviders.assistant.copyFailed'))
    }
  }

  // 状态以**实连结果**为准；没验证能力（老 preload）才退回「配置里有这行字」的老口径。
  const broken = client.installed && verify?.phase === 'broken'
  const statusLabel = !client.installed
    ? info.tokenReady
      ? t('onboardingProviders.assistant.status.ready')
      : t('onboardingProviders.assistant.status.notReady')
    : verify?.phase === 'checking'
      ? t('onboardingProviders.assistant.status.checking')
      : broken
        ? t('onboardingProviders.assistant.status.broken')
        : t('onboardingProviders.assistant.status.connected')

  return (
    <FoldableModelCard
      glyph={<IconTerminal2 size={16} stroke={1.6} />}
      glyphTone="ink"
      name={t('onboardingProviders.assistant.name')}
      subtitle={t('onboardingProviders.assistant.subtitle')}
      // 徽章绿只认「真接入且握手没断」：此前 anyInstalled || tokenReady 就 ok——
      // 配置残留/broken 也亮绿「已接入」，用户「什么都没整却显示已接入」（2026-08-08 反馈）。
      status={client.installed && !broken ? 'ok' : 'todo'}
      statusLabel={statusLabel}
      defaultExpanded={false}
    >
      {!info.tokenReady ? (
        <div className="text-caption text-oxlyc-ink-60 leading-relaxed">
          {t('onboardingProviders.assistant.credentialPending')}
        </div>
      ) : (
        <>
          <DesignSegmentedControl
            size="xs"
            fullWidth
            value={target}
            onChange={(value) => {
              if (value === target) return
              setDraft(null)
              setCopied(false)
              setError('')
              setVerify(null)
              setTarget(value as ClientKey)
            }}
            data={CLIENT_ORDER.map((key) => ({ label: CLIENT_LABEL[key], value: key }))}
          />

          {policy && client.snippets && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <DesignCheckbox checked={policy.readOnly} disabled={busy}
                  onChange={e => choosePolicy({ ...policy, readOnly: e.currentTarget.checked })}
                  label={t('onboardingProviders.assistant.readOnly')} />
                <DesignCheckbox checked={policy.canvasProfile} disabled={busy}
                  onChange={e => choosePolicy({ ...policy, canvasProfile: e.currentTarget.checked })}
                  label={t('onboardingProviders.assistant.canvasProfile')} />
              </div>
              <div className="text-caption text-oxlyc-ink-60 leading-relaxed">
                {t(policy.readOnly ? 'onboardingProviders.assistant.readHint' : 'onboardingProviders.assistant.writeHint')}
                {policy.canvasProfile && ' ' + t('onboardingProviders.assistant.canvasHint')}
              </div>
              {client.installed && changed && !broken && (
                <DesignButton disabled={busy} onClick={handleInstall}>
                  {t('onboardingProviders.assistant.savePolicy')}
                </DesignButton>
              )}
              {client.installed && changed && (
                <div className="text-caption text-oxlyc-ink-60">
                  {t('onboardingProviders.assistant.pendingPolicy', { client: label })}
                </div>
              )}
            </div>
          )}

          {client.installed && broken ? (
            <>
              {/* 实连失败：不再显示绿色「已写入配置」，如实说坏在哪 + 给唯一出路（重写成当前启动方式）。 */}
              <div className="flex items-start gap-2 rounded-oxlyc-sm bg-[var(--workbench-danger-soft)] px-3 py-2.5">
                <IconAlertTriangle size={17} className="shrink-0 mt-0.5 text-workbench-danger" />
                <div className="min-w-0">
                  <div className="text-body-sm font-semibold text-oxlyc-ink">{t('onboardingProviders.assistant.brokenTitle')}</div>
                  <div className="text-caption text-oxlyc-ink-60 mt-0.5 leading-relaxed">
                    {t(`onboardingProviders.assistant.reason.${REASON_I18N[verify!.reason] || 'handshakeFailed'}`, { client: label })}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={handleInstall}
                disabled={busy}
                className={cn(
                  'w-full h-9 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper',
                  'text-body-sm font-semibold inline-flex items-center justify-center gap-1.5',
                  'hover:bg-oxlyc-accent disabled:opacity-50 disabled:cursor-not-allowed',
                )}
              >
                <IconRefresh size={15} stroke={1.8} />{t('onboardingProviders.assistant.reconnect', { client: label })}
              </button>
              <button
                type="button"
                onClick={handleUninstall}
                disabled={busy}
                className="self-start text-caption text-oxlyc-ink-40 hover:text-workbench-danger disabled:opacity-50"
              >
                {t('onboardingProviders.assistant.disconnect')}
              </button>
            </>
          ) : client.installed ? (
            <>
              <div className="flex items-start gap-2 rounded-oxlyc-sm bg-oxlyc-ink-05 px-3 py-2.5">
                <IconCircleCheck size={17} className="shrink-0 mt-0.5 text-workbench-success-ink" />
                <div className="min-w-0">
                  {/* 验证通过就报「已连通」并给出证据（几个工具可用）；没验证能力时退回「已写入配置」。 */}
                  <div className="text-body-sm font-semibold text-oxlyc-ink">
                    {verify?.phase === 'ok'
                      ? t('onboardingProviders.assistant.verified', { client: label })
                      : t('onboardingProviders.assistant.configWritten', { client: label })}
                  </div>
                  <div className="text-caption text-oxlyc-ink-60 mt-0.5">
                    {verify?.phase === 'ok' && typeof verify.toolCount === 'number'
                      ? t('onboardingProviders.assistant.verifiedBody', { count: verify.toolCount })
                      : t('onboardingProviders.assistant.restartClient', { client: label })}
                  </div>
                </div>
              </div>
              <div className="text-caption text-oxlyc-ink-40">{t('onboardingProviders.assistant.sayNow')}</div>
              <div className="text-body-sm text-oxlyc-ink-80 leading-relaxed rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 py-2.5">
                “{t(policy?.readOnly || client.policy?.readOnly ? 'onboardingProviders.assistant.readExample' : 'onboardingProviders.assistant.example')}”
              </div>
              <button
                type="button"
                onClick={handleUninstall}
                disabled={busy}
                className="self-start text-caption text-oxlyc-ink-40 hover:text-workbench-danger disabled:opacity-50"
              >
                {t('onboardingProviders.assistant.disconnect')}
              </button>
            </>
          ) : (
            <>
              <div className="text-caption text-oxlyc-ink-60 leading-relaxed">
                {t('onboardingProviders.assistant.restartClient', { client: label })}
              </div>
              <button
                type="button"
                onClick={handleInstall}
                disabled={busy}
                className={cn(
                  'w-full h-9 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper',
                  'text-body-sm font-semibold inline-flex items-center justify-center gap-1.5',
                  'hover:bg-oxlyc-accent disabled:opacity-50 disabled:cursor-not-allowed',
                )}
              >
                <IconPlugConnected size={15} stroke={1.8} />{t('onboardingProviders.assistant.connect', { client: label })}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className={cn(
                    'flex-1 h-8 rounded-oxlyc-sm border border-oxlyc-line text-oxlyc-ink-60',
                    'text-caption inline-flex items-center justify-center gap-1.5 hover:border-oxlyc-ink-20',
                  )}
                >
                  {copied ? <IconCheck size={14} stroke={1.8} /> : <IconCopy size={14} stroke={1.6} />}
                  {copied ? t('onboardingProviders.assistant.copied') : t('onboardingProviders.assistant.copyConfig')}
                </button>
                <button
                  type="button"
                  onClick={() => window.open(GUIDE_URL, '_blank', 'noopener')}
                  className="h-8 px-1 text-caption text-oxlyc-ink-60 inline-flex items-center gap-1 hover:text-oxlyc-accent"
                >
                  {t('onboardingProviders.assistant.guide')}<IconExternalLink size={13} stroke={1.6} />
                </button>
              </div>
              <div className="text-micro text-oxlyc-ink-30">{t('onboardingProviders.assistant.otherClients')}</div>
            </>
          )}
        </>
      )}

      {error ? <div className="text-caption text-workbench-danger">{error}</div> : null}
    </FoldableModelCard>
  )
}
