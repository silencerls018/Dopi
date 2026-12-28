import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconChevronDown, IconRefresh, IconCheck, IconArrowRight } from '@tabler/icons-react'
import type { CodexAgentStatus } from '../../desktop/codexAgentBridgeTypes'
import { DesignSwitch } from '../../design'
import { cn } from '../../utils/cn'
import { accountApi, nativeAccountName, type NativeAccountId, type NativeAccountState, type NativeAccountAction } from './useAccountLoginState'
import { AccountDetectionProgress } from './AccountDetectionProgress'
import { NativeMediaSettings } from './NativeMediaSettings'
import { NativeAccountNetworkSwitch } from './NativeAccountNetworkSwitch'
import { CanvasClientPathControls, type PathChanged } from './CanvasClientPathControls'
import { canChooseClientPath, canvasAgentDownloadUrl } from './canvasAgentSetup'

type Props = {
  id: NativeAccountId
  connection: NativeAccountState
  isDefault: boolean
  onRefresh: () => void
  onDoubaoPath: PathChanged
  onOpenRoles: () => void
  onAction: (action: NativeAccountAction, value?: string | boolean) => void
}
export const accountButton = 'inline-flex min-h-8 items-center justify-center gap-1.5 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 py-1.5 text-caption font-medium text-oxlyc-ink hover:bg-oxlyc-ink-05 focus-visible:outline focus-visible:outline-2 focus-visible:outline-oxlyc-accent disabled:cursor-not-allowed disabled:opacity-50'

export function NativeAccountPanel({ id, connection, isDefault, onRefresh, onOpenRoles, onAction, onDoubaoPath }: Props): React.JSX.Element {
  const { t } = useTranslation()
  const name = nativeAccountName(id)
  // Codex 与 Antigravity 都用空串表示「交给客户端自己的默认模型」；Qoder/WorkBuddy 有各自的 auto 字面量。
  const cliOwnsDefault = id === 'codex' || id === 'antigravity'
  const { status, busy, message, error, operation } = connection
  const api = accountApi(id)
  const doubaoPicker = id === 'doubao' && canChooseClientPath(id) && status && <CanvasClientPathControls client={id} disabled={busy}
    resolved={status.resolvedPath} configured={status.executablePath} onChanged={onDoubaoPath} />
  const ready = status?.loggedIn === true
  const modelWarning = status && 'modelWarning' in status ? status.modelWarning : ''
  const state = error || (status && 'checkState' in status && status.checkState === 'error') ? 'error'
    : busy && operation?.action === 'enable' ? operation.value === true ? 'enabling' : 'disabling'
    : !status ? 'loading' : !status.installed ? 'notInstalled' : !ready ? 'needLogin' : modelWarning ? 'modelsPending' : status.enabled && status.running ? 'on' : 'ready'
  const modelOptions = (status?.models || []).map(id => {
    const option = status && 'modelOptions' in status ? status.modelOptions?.find(model => model.id === id) : undefined
    return option || { id, name: id, description: undefined }
  })
  const selectedModel = operation?.action === 'model' ? String(operation.value) : status?.model || (id === 'qoder' ? 'Auto' : cliOwnsDefault ? '' : 'auto')
  const models = modelOptions.some(model => model.id === selectedModel) ? modelOptions : [{ id: selectedModel, name: selectedModel, description: undefined }, ...modelOptions]
  if (cliOwnsDefault && !models.some(model => model.id === '')) models.unshift({ id: '', name: '', description: undefined })
  const canDefault = Boolean(status?.enabled && status.running && ready)
  const codex = id === 'codex' ? status as CodexAgentStatus | null : null
  const currentModel = codex?.modelOptions?.find(model => selectedModel ? model.id === selectedModel : model.isDefault)
  const efforts = codex ? currentModel?.supportedReasoningEfforts?.map(option => option.reasoningEffort) || []
    : status && 'reasoningEfforts' in status ? status.reasoningEfforts || [] : []
  const selectedEffort = operation?.action === 'reasoning' ? String(operation.value) : status?.reasoningEffort || ''
  const effortName = (effort: string) => t(`settings.textApi.accounts.effortLevels.${effort}`, { defaultValue: effort })
  const detailsId = React.useId()
  const [detailsOpen, setDetailsOpen] = React.useState(false)
  return <div data-account-panel={id}>
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <h3 className="text-body-sm font-semibold text-oxlyc-ink">{id === 'workbuddy' ? 'WorkBuddy / CodeBuddy' : name}</h3>
        <div className="mt-1 flex items-center gap-2 text-caption text-oxlyc-ink-60">
          <span aria-hidden="true" className={cn('size-1.5 shrink-0 rounded-pill', state === 'on' || state === 'ready' ? 'bg-workbench-success' : state === 'error' ? 'bg-workbench-danger' : 'bg-oxlyc-ink-40')} />
          <span>{t(`settings.textApi.accounts.status.${state}`)}</span>
        </div>
        {state === 'enabling' || state === 'disabling' ? <div className="max-w-40"><AccountDetectionProgress label={t(`settings.textApi.accounts.status.${state}`)} /></div> : null}
      </div>
      <div className="flex shrink-0 flex-col items-end gap-2">
      <label className="flex shrink-0 items-center gap-2 text-caption text-oxlyc-ink-60">
        <span>{t('settings.textApi.accounts.enable')}</span>
        <DesignSwitch checked={operation?.action === 'enable' ? operation.value === true : Boolean(status?.enabled)} disabled={busy || !api || !status || (id === 'doubao' && !ready && !status?.enabled)}
          aria-label={t('settings.textApi.accounts.enableProvider', { name })} onChange={event => onAction('enable', event.currentTarget.checked)} />
      </label>
      {id !== 'doubao' ? <NativeAccountNetworkSwitch provider={id} name={name} /> : <span className="text-micro text-oxlyc-ink-60">{t('settings.textApi.doubao.network')}</span>}
      </div>
    </div>
    <p className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60">{t(id === 'doubao' ? 'settings.textApi.doubao.hint' : id === 'workbuddy' ? 'settings.textApi.workbuddy.hint' : id === 'antigravity' ? 'settings.textApi.accounts.antigravityHint' : id === 'codex' ? 'settings.textApi.accounts.codexHint' : 'settings.textApi.accounts.nativeHint', { name })}</p>
    <div data-account-actions className="mt-3 flex flex-wrap items-center gap-2">
        {doubaoPicker && !status?.installed ? <>
          {doubaoPicker}
          <a className={accountButton} href={canvasAgentDownloadUrl('doubao')} target="_blank" rel="noreferrer">{t('settings.connections.canvasAgents.download')}</a>
        </> : <button type="button" className={accountButton} disabled={busy || !api} onClick={onRefresh}>
          <IconRefresh size={14} stroke={1.5} className={connection.checking ? 'animate-spin motion-reduce:animate-none' : ''} aria-hidden="true" />{t(`settings.textApi.${id}.refresh`)}
        </button>}
        {status && !ready && (status.installed || id !== 'doubao') ? <button type="button" className={cn(accountButton, 'border-oxlyc-accent text-oxlyc-accent')} disabled={busy || !api} onClick={() => onAction('login')}>{t(status.installed ? `settings.textApi.${id}.loginAction` : 'settings.textApi.accounts.installAndLogin')}</button> : null}
        {status && !status.installed && api && 'chooseExecutable' in api ? <button type="button" className={accountButton} disabled={busy} onClick={() => onAction('choose-path')}>{t(`settings.textApi.${id}.choosePath`)}</button> : null}
        <button type="button" className="inline-flex min-h-8 items-center gap-1 rounded-oxlyc-sm px-2 text-caption text-oxlyc-accent hover:bg-oxlyc-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-oxlyc-accent" title={t('settings.textApi.accounts.codexRoleScope')} onClick={onOpenRoles}>
          {t('settings.textApi.accounts.openRoles')}<IconArrowRight size={14} stroke={1.5} aria-hidden="true" />
        </button>
    </div>
    {doubaoPicker && status?.installed && !ready && <p className="mt-2 text-caption text-oxlyc-ink-60">{t('settings.connections.canvasAgents.doubaoConnectHint')}</p>}
    <div className="mt-4 flex flex-wrap gap-3">
      <div className="min-w-0 flex-[2_1_260px]">
      <label htmlFor={`${id}-model-select`} className="mb-2 block text-caption font-medium text-oxlyc-ink">{t(`settings.textApi.${id}.model`)}</label>
      <select id={`${id}-model-select`} className="h-9 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 text-body-sm text-oxlyc-ink disabled:opacity-50" value={selectedModel}
        disabled={busy || !ready || !api?.configure || !modelOptions.length} onChange={event => onAction('model', event.currentTarget.value)}>
        {models.map(model => <option key={model.id} value={model.id} title={model.description}>
          {model.id.toLowerCase() === 'auto' || (cliOwnsDefault && model.id === '') ? t(`settings.textApi.${id}.autoModel`) : models.filter(other => other.name === model.name).length > 1 ? `${model.name} (${model.id})` : model.name}
        </option>)}
      </select>
      </div>
      {efforts.length > 1 || selectedEffort ? <div className="min-w-0 flex-[1_1_160px]">
        <label htmlFor={`${id}-reasoning-select`} className="mb-2 block text-caption font-medium text-oxlyc-ink">{t('settings.textApi.accounts.reasoning')}</label>
        <select id={`${id}-reasoning-select`} className="h-9 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-3 text-body-sm text-oxlyc-ink disabled:opacity-50"
          value={selectedEffort} disabled={busy || !ready || !api?.configure} onChange={event => onAction('reasoning', event.currentTarget.value)}>
          <option value="">{currentModel?.defaultReasoningEffort ? t('settings.textApi.accounts.reasoningRecommended', { level: effortName(currentModel.defaultReasoningEffort) }) : t('settings.textApi.accounts.reasoningAuto')}</option>
          {selectedEffort && !efforts.includes(selectedEffort) ? <option disabled value={selectedEffort}>{effortName(selectedEffort)} — {t('settings.textApi.accounts.reasoningUnavailable')}</option> : null}
          {efforts.map(effort => <option key={effort} value={effort}>{effortName(effort)}</option>)}
        </select>
      </div> : efforts.length === 1 ? <p className="text-caption text-oxlyc-ink-60">{t('settings.textApi.accounts.reasoning')} · {effortName(efforts[0])}</p> : null}
    </div>
    {!efforts.length && ready && !busy ? <p className="mt-2 text-caption leading-relaxed text-oxlyc-ink-60">{t(id === 'doubao' ? 'settings.textApi.doubao.reasoning' : id === 'antigravity' ? 'settings.textApi.accounts.antigravityReasoningUnsupported' : 'settings.textApi.accounts.reasoningUnsupported')}</p> : null}
    {connection.modelError ? <p role="status" className="mt-2 text-caption text-workbench-danger">{connection.modelError}</p> : null}
    {modelWarning ? <p role="status" className={cn('mt-2 text-caption', id === 'workbuddy' ? 'text-oxlyc-ink-60' : 'text-workbench-danger')}>{modelWarning}</p> : null}
    <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-oxlyc-line-soft pt-4">
      <button type="button" className={cn(accountButton, isDefault ? 'text-oxlyc-accent disabled:opacity-100' : 'border-oxlyc-accent bg-oxlyc-accent text-oxlyc-paper hover:bg-oxlyc-accent/90')}
        disabled={busy || !canDefault || isDefault} onClick={() => onAction('default')}>
        {isDefault ? <IconCheck size={14} stroke={1.5} aria-hidden="true" /> : null}
        {t(isDefault ? 'settings.textApi.accounts.currentDefault' : 'settings.textApi.accounts.makeDefault')}
      </button>
      <span className="text-caption text-oxlyc-ink-60">{t(canDefault ? 'settings.textApi.accounts.defaultScope' : 'settings.textApi.accounts.enableFirst')}</span>
    </div>
    {id !== 'doubao' ? <NativeMediaSettings provider={id} loggedIn={ready} /> : null}
    <div className="mt-4">
      <button type="button" className="inline-flex items-center gap-1.5 rounded-oxlyc-sm bg-transparent py-1 text-caption text-oxlyc-ink-60 hover:text-oxlyc-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-oxlyc-accent"
        aria-expanded={detailsOpen} aria-controls={detailsId} onClick={() => setDetailsOpen(value => !value)}>
        <IconChevronDown size={14} stroke={1.5} className={detailsOpen ? 'rotate-180' : ''} aria-hidden="true" />{t('settings.textApi.accounts.advanced')}
      </button>
      {detailsOpen ? <div id={detailsId} className="mt-2 space-y-2 rounded-oxlyc-sm bg-oxlyc-bg p-3">
        <p className="text-caption leading-relaxed text-oxlyc-ink-60">{t(`settings.textApi.${id}.modelHint`)}</p>
        <p className="text-caption leading-relaxed text-oxlyc-ink-60">{t(id === 'codex' ? 'settings.textApi.accounts.reasoningHint' : 'settings.textApi.accounts.nativeReasoningHint')}</p>
        <div className="text-caption text-oxlyc-ink-60">{t(`settings.textApi.${id}.installation`)}</div>
        {doubaoPicker && status?.installed ? <div className="flex flex-wrap gap-2">{doubaoPicker}</div> :
          <div className="break-all text-caption text-oxlyc-ink">{status?.resolvedPath || status?.executablePath || t(`settings.textApi.${id}.pathMissing`)}</div>}
        <div className="flex flex-wrap gap-2">
          {api && 'chooseExecutable' in api ? <button type="button" className={accountButton} disabled={busy || !api.chooseExecutable} onClick={() => onAction('choose-path')}>{t(`settings.textApi.${id}.choosePath`)}</button> : null}
          {!doubaoPicker && status?.executablePath ? <button type="button" className={accountButton} disabled={busy || !api?.configure} onClick={() => onAction('auto-path')}>{t(`settings.textApi.${id}.autoPath`)}</button> : null}
        </div>
        {status?.running && status.baseUrl ? <div className="break-all font-mono text-micro text-oxlyc-ink-40">{status.baseUrl}</div> : null}
      </div> : null}
    </div>
    <div role="status" className={cn('mt-2 min-h-4 break-words text-caption', error ? 'text-workbench-danger' : 'text-oxlyc-ink-60')}>{error || message
      || (busy && (operation?.action === 'model' || operation?.action === 'reasoning') ? t('settings.textApi.accounts.saving') : '')
      || status?.message || (status && !status.installed ? t(`settings.textApi.${id}.pathMissing`) : '')}</div>
  </div>
}
