import React from 'react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../desktop/bridge'
import type { QoderAgentStatus } from '../../desktop/qoderAgentBridgeTypes'
import type { WorkBuddyAgentStatus } from '../../desktop/workbuddyAgentBridgeTypes'
import type { CodexAgentStatus } from '../../desktop/codexAgentBridgeTypes'
import type { AntigravityAgentStatus } from '../../desktop/antigravityAgentBridgeTypes'
import type { DoubaoAgentStatus } from '../../desktop/doubaoAgentBridgeTypes'
import type { ClientPathStatus } from '../../../electron/shared/nativeCanvas'
import { isCanvasPathDialogOpen } from './canvasClientPathEvents'

export type NativeAccountId = 'qoder' | 'workbuddy' | 'codex' | 'antigravity' | 'doubao'
export type AccountId = NativeAccountId
export type NativeAccountState = {
  status: QoderAgentStatus | WorkBuddyAgentStatus | CodexAgentStatus | AntigravityAgentStatus | DoubaoAgentStatus | null
  busy: boolean; checking: boolean; message: string; error: string; modelError: string
  operation: { action: NativeAccountAction; value?: string | boolean } | null
}
type ActionResult = { ok: boolean; error?: string; cancelled?: boolean; status?: NativeAccountState['status']; reasoningReset?: boolean }
export type NativeAccountAction = 'enable' | 'login' | 'model' | 'reasoning' | 'choose-path' | 'auto-path' | 'default'
const emptyNative = (): NativeAccountState => ({ status: null, busy: false, checking: false, message: '', error: '', modelError: '', operation: null })
const accountIds: AccountId[] = ['qoder', 'workbuddy', 'codex', 'antigravity', 'doubao']
export function accountApi(id: AccountId) {
  const bridge = getDesktopBridge()
  return id === 'qoder' ? bridge?.qoderAgent : id === 'workbuddy' ? bridge?.workbuddyAgent
    : id === 'codex' ? bridge?.codexAgent : id === 'doubao' ? bridge?.doubaoAgent : bridge?.antigravityAgent
}
export const nativeAccountName = (id: AccountId): string =>
  id === 'qoder' ? 'Qoder' : id === 'workbuddy' ? 'WorkBuddy' : id === 'codex' ? 'Codex' : id === 'doubao' ? '豆包' : 'Antigravity'

/** Detection never enables a provider or changes a native model/default selection. */
export function useAccountLoginState() {
  const { t } = useTranslation()
  const bridge = getDesktopBridge()
  const [native, setNative] = React.useState<Record<NativeAccountId, NativeAccountState>>({ qoder: emptyNative(), workbuddy: emptyNative(), codex: emptyNative(), antigravity: emptyNative(), doubao: emptyNative() })
  const alive = React.useRef(true)
  const locks = React.useRef(new Set<AccountId>())
  const enableAfterLogin = React.useRef(new Set<AccountId>())
  const updateNative = React.useCallback((id: NativeAccountId, patch: Partial<NativeAccountState>) => {
    if (alive.current) setNative(previous => ({ ...previous, [id]: { ...previous[id], ...patch } }))
  }, [])
  const readNative = React.useCallback(async (id: NativeAccountId, force: boolean) => {
    const api = accountApi(id)
    if (!api) throw new Error(t('settings.textApi.unavailable'))
    return api.status(force)
  }, [t])
  const updateDoubaoPath = ({ configured, resolved }: ClientPathStatus) => {
    const status = native.doubao.status as DoubaoAgentStatus | null
    if (!status) return
    const changed = status.resolvedPath !== resolved
    updateNative('doubao', {
      message: '', error: '', modelError: '',
      status: {
        ...status, installed: !!resolved, executablePath: configured, resolvedPath: resolved,
        ...(changed && { loggedIn: false, models: [], modelOptions: [], message: '', checkState: resolved ? 'needs-login' as const : 'unavailable' as const }),
      },
    })
  }
  const refresh = React.useCallback(async (id: AccountId, force = false) => {
    if (locks.current.has(id)) return
    locks.current.add(id)
    updateNative(id, { busy: true, checking: true, error: '', modelError: '', message: '', operation: null })
    try {
      let status = await readNative(id, force)
      if (status.loggedIn && enableAfterLogin.current.delete(id)) {
        const result = await accountApi(id)!.setEnabled(true)
        if (result.status) status = result.status
        if (!result.ok) updateNative(id, { error: result.error || t(`settings.textApi.${id}.saveFailed`) })
        else window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
      }
      // Publish the fast login result before awaiting Codex's model inventory.
      updateNative(id, { status })
      if ((id === 'codex' || id === 'antigravity' || id === 'doubao') && status.loggedIn) {
        const api = id === 'codex' ? bridge!.codexAgent : id === 'doubao' ? bridge!.doubaoAgent : bridge!.antigravityAgent
        const result = await api!.models(id === 'doubao' ? false : force)
        if (result.status) updateNative(id, { status: result.status })
        if (!result.ok) updateNative(id, { modelError: result.error || t(`settings.textApi.${id}.modelsFailed`) })
      }
    } catch (error) { updateNative(id, { error: error instanceof Error ? error.message : String(error) }) }
    finally { locks.current.delete(id); updateNative(id, { busy: false, checking: false }) }
  }, [bridge, readNative, t, updateNative])
  const scan = React.useCallback(async (force = true) => {
    await Promise.allSettled(accountIds.map(id => refresh(id, force)))
  }, [refresh])
  React.useEffect(() => {
    alive.current = true
    void scan(false)
    const onReturn = () => { if (!isCanvasPathDialogOpen() && document.visibilityState !== 'hidden') void scan(false) }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      alive.current = false
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [scan])

  const act = async (id: NativeAccountId, action: NativeAccountAction, value?: string | boolean) => {
    if (locks.current.has(id)) return
    locks.current.add(id)
    updateNative(id, { busy: true, message: '', error: '', modelError: '', operation: { action, value } })
    try {
      const api = accountApi(id)
      if (!api) throw new Error(t('settings.textApi.unavailable'))
      let result: ActionResult
      if (action === 'enable') {
        enableAfterLogin.current.delete(id)
        if (value === true && id !== 'doubao' && !native[id].status?.loggedIn) {
          updateNative(id, { message: t('settings.textApi.accounts.preparingLogin') })
          result = await api.login()
          if (result.ok) {
            const status = result.status || await readNative(id, true)
            if (status?.loggedIn) result = await api.setEnabled(true)
            else { enableAfterLogin.current.add(id); result = { ...result, status } }
          }
        } else result = await api.setEnabled(value === true)
      }
      else if (action === 'login') {
        if (!native[id].status?.installed && id !== 'doubao') updateNative(id, { message: t('settings.textApi.accounts.preparingLogin') })
        else if (id === 'codex') updateNative(id, { message: t('settings.textApi.accounts.codexLoginPending') })
        else if (id === 'antigravity') updateNative(id, { message: t('settings.textApi.accounts.antigravityLoginPending') })
        result = await api.login()
      } else if (action === 'choose-path') {
        if (!('chooseExecutable' in api) || !api.chooseExecutable) throw new Error(t('settings.textApi.unavailable'))
        result = await api.chooseExecutable()
      } else if (action === 'reasoning') {
        if (!api.configure) throw new Error(t('settings.textApi.unavailable'))
        result = await api.configure({ reasoningEffort: String(value) })
      } else if (action === 'model' || action === 'auto-path') {
        if (!api.configure) throw new Error(t('settings.textApi.unavailable'))
        result = await api.configure(action === 'model' ? { model: String(value) } : { executablePath: '' })
      } else {
        const write = bridge?.roleProfiles?.setDefaultTextApi
        if (!write) throw new Error(t('settings.textApi.unavailable'))
        const applied = await write({ vendorKey: `${id}-agent`, modelKey: `${id}-agent` })
        window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
        if (applied.botSync?.errors.length) throw new Error(t('settings.textApi.syncPartial', { errors: applied.botSync.errors.join('；') }))
        result = { ok: true }
      }
      if (result.status) updateNative(id, { status: result.status })
      else if (!result.cancelled && action !== 'default') updateNative(id, { status: await readNative(id, false) })
      if (result.ok && !result.cancelled && (action === 'model' || action === 'reasoning')) {
        // The active account card is the only global model/effort control for that account.
        // Configuring a different account must not replace the user's current global API.
        const selected = await bridge?.roleProfiles?.textApis?.()
        if (selected?.effective?.vendorKey === `${id}-agent`
          && (id !== 'doubao' || selected.effective.modelKey === 'doubao-agent')) {
          const write = bridge?.roleProfiles?.setDefaultTextApi
          if (!write) throw new Error(t('settings.textApi.unavailable'))
          const applied = await write(selected.effective)
          window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
          if (applied.botSync?.errors.length) throw new Error(t('settings.textApi.syncPartial', { errors: applied.botSync.errors.join('；') }))
        }
      }
      if (!result.ok) updateNative(id, { error: result.error || t(`settings.textApi.${id}.saveFailed`), message: '' })
      else if (!result.cancelled) {
        const name = nativeAccountName(id)
        updateNative(id, { message: enableAfterLogin.current.has(id) ? t('settings.textApi.accounts.enableAfterLogin')
          : id === 'doubao' && action === 'login' ? t('settings.textApi.doubao.loginReturn') : action === 'default' ? t('settings.textApi.accounts.defaultSaved', { name })
          : result.reasoningReset ? t('settings.textApi.accounts.reasoningReset')
          : action === 'login' ? t('settings.textApi.accounts.loginReturn') : t(`settings.textApi.${id}.saved`) })
      }
      if (result.ok && ['enable', 'default', 'model', 'reasoning'].includes(action)) window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))
    } catch (error) { updateNative(id, { error: error instanceof Error ? error.message : String(error), message: '' }) }
    finally { locks.current.delete(id); updateNative(id, { busy: false, operation: null }) }
    if (enableAfterLogin.current.has(id) || ((id === 'codex' || id === 'antigravity' || id === 'doubao') && action === 'login')) void refresh(id, true)
  }
  return { native, scan, refresh, act, updateDoubaoPath,
    scanning: accountIds.some(id => native[id].checking), busy: accountIds.some(id => native[id].busy) }
}
