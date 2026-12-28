/**
 * LibTV（Live TV 无线画布）接入卡。
 *
 * 与即梦的设备码 OAuth 不同，LibTV 是「浏览器回调式」登录：点按钮 → 主进程 `libtv login web --open`
 * 自动开浏览器授权页 → 用户在网页完成授权，本地 credentials.json 落盘 → 模型即可用。
 *
 * 门控机制：LibTV 无 API key，登录态在本地。这里登录成功后往 apiKeysByVendor["libtv-live"]
 * 写一个**哨兵** apiKey（复用 oxlyc 既有的 hasApiKey 门控）——未登录（无哨兵）→ 模型不显示；
 * 登录（有哨兵）→ 模型出现。退出登录清掉哨兵。OnboardingDrawer 也会在检测到已登录会话时
 * 兜底写哨兵（覆盖「上次已登录、这次直接打开面板」的情况）。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconCircleCheck, IconWorld, IconDownload } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { toast } from '../toast'
import { FoldableModelCard } from './FoldableModelCard'
import { LibtvIcon } from './LibtvIcon'

// 与 LIBTV_VENDOR_SEED.key 一致（electron/catalog/libtv.ts）。哨兵值纯 ASCII，过 applyApiKeyUpsert 的
// 头部安全字符校验。
const LIBTV_VENDOR_KEY = 'libtv-live'
const LIBTV_SESSION_SENTINEL = 'libtv-session'

export type LibtvStatus = { installed: boolean; loggedIn: boolean; account: string; version: string; needsUpdate: boolean; updateAvailable?: boolean; latestVersion?: string; connectionState?: 'authenticated' | 'unauthenticated' | 'unavailable' }

type LibtvCardProps = {
  /** 连接状态由父组件统一 fetch 后下传（单一来源）；null = 不显（加载中/老 preload 无 libtv 口）。 */
  status: LibtvStatus | null
  /** 安装/登录/退出后冒泡，父组件重查 + 重新分桶 + 刷新模型下拉。 */
  onChanged: () => void
  defaultExpanded?: boolean
}

export function LibtvCard({ status, onChanged, defaultExpanded = false }: LibtvCardProps): React.JSX.Element | null {
  const { t } = useTranslation()
  const libtv = getDesktopBridge()?.libtv
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [syncing, setSyncing] = React.useState(false)
  const [syncMessage, setSyncMessage] = React.useState('')
  const [diagnostics, setDiagnostics] = React.useState('')
  const synchronize = React.useCallback(async (force = false) => {
    if (!libtv?.syncModels) return
    setSyncing(true)
    try {
      const result = await libtv.syncModels(force)
      setSyncMessage(result.message)
      if (result.ok) notifyModelOptionsRefresh()
    } catch { setSyncMessage(t('onboardingProviders.libtv.syncFailed')) }
    finally { setSyncing(false) }
  }, [libtv, t])
  React.useEffect(() => {
    if (status?.loggedIn && status.installed && !status.needsUpdate) void synchronize()
  }, [status?.loggedIn, status?.installed, status?.needsUpdate, synchronize])

  const writeSession = React.useCallback(async () => {
    const bridge = getDesktopBridge()
    await bridge?.modelCatalog?.upsertVendorApiKeyAsync?.(LIBTV_VENDOR_KEY, { apiKey: LIBTV_SESSION_SENTINEL, enabled: true })
  }, [])

  const clearSession = React.useCallback(async () => {
    const bridge = getDesktopBridge()
    await bridge?.modelCatalog?.clearVendorApiKeyAsync?.(LIBTV_VENDOR_KEY)
  }, [])

  // 加载中 / 老 preload（无 libtv 口）：整卡不显，避免坏入口。Hooks 必须在所有渲染中保持顺序。
  if (!libtv || !status) return null

  const handleInstall = async () => {
    setBusy(true); setError('')
    try {
      const installed = await libtv.install()
      if (!installed.ok) { setError(installed.message); onChanged(); return }
      toast(t('onboardingProviders.libtv.installSuccess'), 'success')
      const current = await libtv.status()
      if (current.loggedIn) await writeSession()
      onChanged()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleLogin = async () => {
    setBusy(true); setError('')
    try {
      const r = await libtv.loginStart()
      if (r.ok) {
        await writeSession()
        toast(t('onboardingProviders.libtv.loginSuccess'), 'success')
        onChanged()
      } else {
        setError(r.message)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = async () => {
    setBusy(true); setError('')
    try {
      await libtv.logout()
      await clearSession()
      onChanged()
      toast(t('onboardingProviders.libtv.logout'), 'success')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const cardStatus: 'ok' | 'todo' = status.installed && !status.needsUpdate && status.loggedIn ? 'ok' : 'todo'
  const statusLabel = !status.installed
    ? t('onboardingProviders.libtv.status.notInstalled')
    : status.needsUpdate
      ? t('onboardingProviders.libtv.status.updateRequired')
    : status.connectionState === 'unavailable'
      ? t('onboardingProviders.libtv.connectionUnavailableLabel')
    : !status.loggedIn
      ? t('onboardingProviders.libtv.status.loginRequired')
      : t('onboardingProviders.libtv.status.loggedIn')

  return (
    <FoldableModelCard
      glyph={<LibtvIcon size={28} />}
      glyphTone="soft"
      name={t('onboardingProviders.libtv.name')}
      subtitle={t('onboardingProviders.libtv.subtitle')}
      status={cardStatus}
      statusLabel={statusLabel}
      defaultExpanded={defaultExpanded}
    >
      {status.installed && status.updateAvailable && !status.needsUpdate ? <div className="flex flex-col gap-2 rounded-oxlyc-sm bg-oxlyc-ink-05 p-3">
        <span className="text-caption">{t('onboardingProviders.libtv.updateAvailable', { version: status.version, latest: status.latestVersion })}</span>
        <button type="button" disabled={busy} onClick={handleInstall} className="self-start rounded-oxlyc-sm px-3 py-2 bg-oxlyc-ink text-oxlyc-paper disabled:opacity-50">{t(`onboardingProviders.libtv.${busy ? 'installing' : 'updateInstall'}`)}</button>
      </div> : null}
      {status.connectionState === 'unavailable' ? <div role="status" className="text-caption text-oxlyc-ink-60">{t('onboardingProviders.libtv.connectionUnavailable')}</div> : null}
      {/* 未安装 libtv CLI */}
      {libtv.diagnostics && status.installed ? <div><button type="button" disabled={busy} className="text-caption underline" onClick={() => { void libtv.diagnostics?.().then(setDiagnostics).catch(e => setError(String(e))) }}>{t('onboardingProviders.libtv.diagnostics')}</button>{diagnostics ? <pre className="text-caption whitespace-pre-wrap break-all">{diagnostics}</pre> : null}</div> : null}
      {!status.installed || status.needsUpdate ? (
        <>
          <div className="text-caption text-oxlyc-ink-60 leading-relaxed">
            {status.needsUpdate
              ? t('onboardingProviders.libtv.updateRequired', { version: status.version })
              : t('onboardingProviders.libtv.notInstalled')}
          </div>
          <button
            type="button" onClick={handleInstall} disabled={busy}
            className={cn('w-full min-h-14 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper text-body-sm font-semibold',
              'inline-flex items-center justify-center gap-2 hover:bg-oxlyc-accent disabled:opacity-50')}
          >
            <IconDownload size={20} stroke={1.8} />
            {busy
              ? t('onboardingProviders.libtv.installing')
              : status.needsUpdate
                ? t('onboardingProviders.libtv.updateInstall')
                : t('onboardingProviders.libtv.downloadInstall')}
          </button>
          <div className="text-caption text-oxlyc-ink-40 leading-relaxed">
            {t('onboardingProviders.libtv.installHint')}
          </div>
        </>
      ) : status.loggedIn ? (
        /* 已登录 */
        <>
          <div className="flex items-start gap-2 rounded-oxlyc-sm bg-oxlyc-ink-05 px-3 py-2.5">
            <IconCircleCheck size={17} className="shrink-0 mt-0.5 text-workbench-success" />
            <div className="min-w-0">
              <div className="text-body-sm font-semibold text-oxlyc-ink">
                {t('onboardingProviders.libtv.loggedInTitle')}
                {status.account ? (
                  <span className="text-oxlyc-ink-60 font-normal"> · {t('onboardingProviders.libtv.accountLabel')} {status.account}</span>
                ) : null}
              </div>
              <div className="text-caption text-oxlyc-ink-60 mt-0.5">
                {t('onboardingProviders.libtv.loggedInHint')}
              </div>
            </div>
          </div>
          {libtv.syncModels ? <div className="flex flex-col gap-1.5">
            <button type="button" disabled={syncing || busy} onClick={() => void synchronize(true)} className="self-start h-8 px-3 rounded-oxlyc-sm bg-oxlyc-ink-05 text-caption text-oxlyc-ink hover:bg-oxlyc-accent-soft disabled:opacity-50">
              {t(`onboardingProviders.libtv.${syncing ? 'syncingModels' : 'syncModels'}`)}
            </button>
            {syncMessage ? <span role="status" className="text-caption text-oxlyc-ink-60">{syncMessage}</span> : null}
          </div> : null}
          <button
            type="button" onClick={handleLogout} disabled={busy}
            className="self-start text-caption text-oxlyc-ink-40 hover:text-workbench-danger disabled:opacity-50"
          >
            {t('onboardingProviders.libtv.logout')}
          </button>
        </>
      ) : (
        /* 已装未登录 */
        <>
          <div className="text-caption text-oxlyc-ink-60 leading-relaxed">
            {t('onboardingProviders.libtv.loginBeforeRequirement')}
          </div>
          <button
            type="button" onClick={handleLogin} disabled={busy}
            className={cn('w-full h-9 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper text-body-sm font-semibold',
              'inline-flex items-center justify-center gap-1.5 hover:bg-oxlyc-accent disabled:opacity-50')}
          >
            <IconWorld size={15} stroke={1.8} />{busy ? t('onboardingProviders.libtv.starting') : t('onboardingProviders.libtv.login')}
          </button>
        </>
      )}

      {error ? <div className="text-caption text-workbench-danger">{error}</div> : null}
    </FoldableModelCard>
  )
}

