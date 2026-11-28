/**
 * 6home 接入卡：账号密码登录 + **连接方式二选一**（纯 HTTP / 浏览器驱动）。
 *
 * 两套的差别只在「谁来跑那几发请求」：
 *  - 纯 HTTP：全程走 6home 的同源接口（登录 = 一次 form POST），不打开任何窗口，最快。
 *  - 浏览器：后台开一个隐藏窗口驱动 6home 真实网页，抗风控/抗改版。
 * 两套共用同一个持久分区（cookie 互通），所以登录一次两套都能用。
 *
 * 登录态落在一个持久 session 分区里；「记住账号密码」= 把账号密码用 safeStorage 加密存本机，
 * 掉线后自动续登；不记 = 只保留会话，掉线时提示重新登录。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconCircleCheck, IconWorld } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { toast } from '../toast'
import { FoldableModelCard } from './FoldableModelCard'

export type SixhomeStatus = { loggedIn: boolean; hasCredentials: boolean; mode: 'http' | 'browser' }

type SixhomeCardProps = {
  /** 连接状态由父组件统一 fetch 后下拉（单一来源）；null = 不显（加载中/老 preload 无此口）。 */
  status: SixhomeStatus | null
  /** 登录/登出/改连接方式后冒泡，父组件重查 + 刷新模型下拉。 */
  onChanged: () => void
  defaultExpanded?: boolean
}

export function SixhomeCard({ status, onChanged, defaultExpanded = false }: SixhomeCardProps): JSX.Element | null {
  const { t } = useTranslation()
  const sixhome = getDesktopBridge()?.sixhome
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const [username, setUsername] = React.useState('')
  const [password, setPassword] = React.useState('')
  const [remember, setRemember] = React.useState(true)

  React.useEffect(() => {
    if (status?.mode) setRemember(status.hasCredentials)
  }, [status?.mode, status?.hasCredentials])

  // 加载中 / 老 preload（无 sixhome 口）：整卡不显，避免坏入口。Hooks 必须在所有渲染中保持顺序。
  if (!sixhome || !status) return null

  const changeMode = async (mode: 'http' | 'browser') => {
    setBusy(true); setError('')
    try {
      await sixhome.setConnectionMode(mode)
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
      const result = await sixhome.login({ username, password, remember })
      if (result.ok) {
        toast(t('onboardingProviders.sixhome.loginSuccess'), 'success')
        setPassword('')
        notifyModelOptionsRefresh()
        onChanged()
      } else {
        setError(t('onboardingProviders.sixhome.loginFailed'))
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleSync = async () => {
    setBusy(true); setError('')
    try {
      const counts = await sixhome.syncModels()
      notifyModelOptionsRefresh()
      onChanged()
      toast(t('onboardingProviders.sixhome.synced', counts), 'success')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const handleLogout = async () => {
    setBusy(true); setError('')
    try {
      await sixhome.logout()
      notifyModelOptionsRefresh()
      onChanged()
      toast(t('onboardingProviders.sixhome.logoutSuccess'), 'success')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }

  const statusLabel = status.loggedIn
    ? t('onboardingProviders.sixhome.status.loggedIn')
    : t('onboardingProviders.sixhome.status.loginRequired')

  return (
    <FoldableModelCard
      glyph={<span className="text-body-sm font-semibold">6</span>}
      glyphTone="soft"
      name={t('onboardingProviders.sixhome.name')}
      subtitle={t('onboardingProviders.sixhome.subtitle')}
      status={status.loggedIn ? 'ok' : 'todo'}
      statusLabel={statusLabel}
      defaultExpanded={defaultExpanded}
    >
      {status.loggedIn ? (
        <div className="flex items-start gap-2 rounded-oxlyc-sm bg-oxlyc-ink-05 px-3 py-2.5">
          <IconCircleCheck size={17} className="shrink-0 mt-0.5 text-workbench-success" />
          <div className="min-w-0">
            <div className="text-body-sm font-semibold text-oxlyc-ink">
              {t('onboardingProviders.sixhome.loggedInTitle')}
            </div>
            <div className="text-caption text-oxlyc-ink-60 mt-0.5">
              {status.hasCredentials
                ? t('onboardingProviders.sixhome.loggedInRemembered')
                : t('onboardingProviders.sixhome.loggedInSessionOnly')}
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="text-caption text-oxlyc-ink-60 leading-relaxed">
            {t('onboardingProviders.sixhome.loginHint')}
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-caption text-oxlyc-ink-60">{t('onboardingProviders.sixhome.username')}</span>
            <input
              type="text"
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              placeholder={t('onboardingProviders.sixhome.usernamePlaceholder')}
              className="h-9 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-body-sm"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-caption text-oxlyc-ink-60">{t('onboardingProviders.sixhome.password')}</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder={t('onboardingProviders.sixhome.passwordPlaceholder')}
              className="h-9 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-body-sm"
            />
          </label>
          <label className="flex items-center gap-2 text-caption text-oxlyc-ink-60">
            <input
              type="checkbox"
              checked={remember}
              onChange={(event) => setRemember(event.target.checked)}
            />
            {t('onboardingProviders.sixhome.remember')}
          </label>
          <button
            type="button"
            onClick={handleLogin}
            disabled={busy || !username || !password}
            className={cn('w-full h-9 rounded-oxlyc-sm bg-oxlyc-ink text-oxlyc-paper text-body-sm font-semibold',
              'inline-flex items-center justify-center gap-1.5 hover:bg-oxlyc-accent disabled:opacity-50')}
          >
            <IconWorld size={15} stroke={1.8} />
            {busy ? t('onboardingProviders.sixhome.loggingIn') : t('onboardingProviders.sixhome.login')}
          </button>
        </>
      )}

      {/* 连接方式二选一：纯 HTTP / 浏览器驱动。登录态互通，随时可切。 */}
      <div className="flex flex-col gap-1.5">
        <span className="text-caption text-oxlyc-ink-60">{t('onboardingProviders.sixhome.mode.label')}</span>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void changeMode('http')}
            aria-pressed={status.mode === 'http'}
            className={cn('h-8 px-3 rounded-oxlyc-sm text-caption disabled:opacity-50',
              status.mode === 'http' ? 'bg-oxlyc-accent-soft text-oxlyc-accent' : 'bg-oxlyc-ink-05 text-oxlyc-ink-60 hover:bg-oxlyc-accent-soft')}
          >
            {t('onboardingProviders.sixhome.mode.http')}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void changeMode('browser')}
            aria-pressed={status.mode === 'browser'}
            className={cn('h-8 px-3 rounded-oxlyc-sm text-caption disabled:opacity-50',
              status.mode === 'browser' ? 'bg-oxlyc-accent-soft text-oxlyc-accent' : 'bg-oxlyc-ink-05 text-oxlyc-ink-60 hover:bg-oxlyc-accent-soft')}
          >
            {t('onboardingProviders.sixhome.mode.browser')}
          </button>
        </div>
        <span className="text-caption text-oxlyc-ink-40">
          {status.mode === 'browser'
            ? t('onboardingProviders.sixhome.mode.browserHint')
            : t('onboardingProviders.sixhome.mode.httpHint')}
        </span>
      </div>

      {status.loggedIn ? (
        <button
          type="button"
          onClick={handleLogout}
          disabled={busy}
          className="self-start text-caption text-oxlyc-ink-40 hover:text-workbench-danger disabled:opacity-50"
        >
          {t('onboardingProviders.sixhome.logout')}
        </button>
      ) : null}

      <button type="button" onClick={handleSync} disabled={busy}
        className="self-start text-caption text-oxlyc-accent disabled:opacity-50">
        {t('onboardingProviders.sixhome.syncModels')}
      </button>

      {error ? <div className="text-caption text-workbench-danger">{error}</div> : null}
    </FoldableModelCard>
  )
}
