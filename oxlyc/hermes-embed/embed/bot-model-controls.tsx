import { REASONING_EFFORT_VALUES, DEFAULT_REASONING_EFFORT, type ModelOptionsResult } from '@hermes/shared'
import { useStore } from '@nanostores/react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useMemo, useEffect, useRef, useState, type ReactNode } from 'react'
import { ModelPickerDialog, surfaceModelSwitchConfirm } from './upstream-model-picker'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Button } from '@/components/ui/button'
import { Codicon } from '@/components/ui/codicon'
import { modelOptionsQueryKey } from '@/lib/model-options'
import { notify, notifyError } from '@/store/notifications'
import { $desktopOnboarding, closeManualOnboarding } from '@/store/onboarding'
import { $modelPickerOpen, setModelPickerOpen } from '@/store/session'
import { requestParent } from './parent-bridge'
import type { NativeChatSession, BotModelSyncStatus } from './native-chat-session'

type Capability = { reasoning?: boolean; efforts?: string[]; can_disable_reasoning?: boolean; reasoningMode?: 'model'; actualModel?: string }
type Inventory = ModelOptionsResult & { currentEffort?: string; currentCatalogProvider?: string; nativeAccountWarnings?: string[] }
type SwitchResult = { confirm_required?: boolean; confirm_message?: string; deferred?: boolean; modelSync?: BotModelSyncStatus }
type Selection = { provider: string; model: string }
const PREFIX = 'oxlyc-catalog:'
const EFFORT_NAMES: Record<string, string> = { none: '关闭', minimal: '最小', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高', ultra: '超高' }

/** Official components own search, keyboard navigation, current markers and
 * confirmation UI. This adapter supplies Oxlyc's catalog and profile routing. */
function botModelRequest(chat: NativeChatSession) {
  return async <T,>(method: string, params: Record<string, unknown> = {}): Promise<T> => {
    if (method === 'model.options') return requestParent('bots', { ...params, kind: 'catalog-models', profile: chat.profile, model: chat.view.$model.get(), provider: chat.view.$provider.get() }) as Promise<T>
    if (method === 'config.set' && params.key === 'model') await chat.waitForModelReady()
    return chat.gateway.request<T>(method, params)
  }
}

export function BotModelControls({ chat, children }: { chat: NativeChatSession; children: (controls: { menu: ReactNode; reasoningMenu: ReactNode; status: ReactNode; request: ReturnType<typeof botModelRequest> }) => ReactNode }) {
  const open = useStore($modelPickerOpen)
  const model = useStore(chat.view.$model)
  const provider = useStore(chat.view.$provider)
  const runtime = useStore(chat.$runtime)
  const busy = useStore(chat.view.$busy)
  const liveEffort = useStore(chat.view.$reasoningEffort)
  const sync = useStore(chat.$modelSync)
  const queryClient = useQueryClient()
  const request = useMemo(() => botModelRequest(chat), [chat])
  const key = useMemo(() => modelOptionsQueryKey(chat.profile, runtime), [chat.profile, runtime])
  // Share the official picker's one-minute cache. A focus change must not force
  // another catalog probe; real settings changes below explicitly invalidate it.
  const inventory = useQuery({ queryKey: key, queryFn: () => request<Inventory>('model.options', { session_id: runtime }), staleTime: 60_000, retry: false })
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState<(Selection & { runtime: string }) | null>(null)
  const [message, setMessage] = useState('')
  const operation = useRef(false)
  const mounted = useRef(true)
  const revision = useRef(0)
  const wasBusy = useRef(busy)
  useEffect(() => { setPending(null); setMessage('') }, [sync?.selectionId])
  useEffect(() => { mounted.current = true; operation.current = false; setSaving(false); setPending(null); setMessage(''); return () => { mounted.current = false; revision.current += 1 } }, [chat, runtime])
  const currentOperation = (epoch: number) => mounted.current && epoch === revision.current && chat.$runtime.get() === runtime
  useEffect(() => {
    // The official "Add provider" action opens Oxlyc's existing settings,
    // rather than starting a second credential/onboarding UI in the iframe.
    return $desktopOnboarding.subscribe(value => {
      if (!value.manual || !value.requested) return
      closeManualOnboarding()
      void requestParent('bots', { kind: 'open-model-settings' }).catch(error => notifyError(error, '打开模型设置失败'))
    })
  }, [])
  useEffect(() => {
    const refresh = () => void queryClient.invalidateQueries({ queryKey: key }, { cancelRefetch: false })
    const parentRefresh = (event: MessageEvent) => {
      if (event.source === window.parent && event.data?.channel === 'oxlyc-hermes-capabilities' && event.data.kind === 'model-catalog-changed') refresh()
    }
    window.addEventListener('oxlyc-model-catalog-changed', refresh)
    window.addEventListener('message', parentRefresh)
    return () => { window.removeEventListener('oxlyc-model-catalog-changed', refresh); window.removeEventListener('message', parentRefresh) }
  }, [queryClient, key])
  useEffect(() => {
    if (pending && pending.runtime === runtime && model === pending.model && provider === pending.provider && busy && !wasBusy.current) { setPending(null); setMessage(`已切换到 ${model}`) }
    wasBusy.current = busy
  }, [busy, model, provider, pending, runtime])

  const options = inventory.data
  const currentProvider = provider || options?.provider || ''
  const owner = options?.providers.find(row => row.models?.includes(model) && (row.slug === currentProvider || row.aliases?.includes(currentProvider)))
  const caps = owner?.capabilities?.[model] as Capability | undefined
  const effort = sync?.actual.reasoningEffort !== undefined ? (sync.actual.reasoningEffort === 'default' ? '' : sync.actual.reasoningEffort) : liveEffort || options?.currentEffort || ''
  const levels = caps?.efforts ?? REASONING_EFFORT_VALUES
  const rows = [...new Set([...(caps?.can_disable_reasoning === true ? ['none'] : []), ...levels])].filter(value => value !== 'none' || caps?.can_disable_reasoning !== false)

  const changeModel = async (selection: Selection) => {
    if (operation.current || !runtime) return
    operation.current = true
    setSaving(true); setMessage('正在切换模型…')
    const epoch = ++revision.current
    const previousSelectionId = chat.$modelSync.get()?.selectionId
    let previous = { model: chat.view.$model.get(), provider: chat.view.$provider.get() }
    const isStale = () => !mounted.current || epoch !== revision.current || chat.$runtime.get() !== runtime
      || chat.$modelSync.get()?.selectionId !== previousSelectionId
      || chat.view.$model.get() !== previous.model || chat.view.$provider.get() !== previous.provider
    try {
      await chat.waitForModelReady()
      if (!mounted.current || epoch !== revision.current || chat.$runtime.get() !== runtime) throw new Error('对话已变化，请重新选择模型')
      previous = { model: chat.view.$model.get(), provider: chat.view.$provider.get() }
      const target = selection.provider.startsWith(PREFIX)
        ? await requestParent('bots', { kind: 'prepare-catalog-model', profile: chat.profile, vendorKey: selection.provider.slice(PREFIX.length), modelKey: selection.model }) as Selection
        : selection
      if (isStale()) throw new Error('对话或模型已变化，请在当前对话中重新选择')
      const switchNow = (confirmed = false) => requestParent('bots', { kind: 'switch-bot-model', profile: chat.profile,
        session_id: runtime, ...target, ...(confirmed ? { confirm_expensive_model: true } : {}) }) as Promise<SwitchResult>
      let result = await switchNow()
      if (!currentOperation(epoch)) return
      if (result?.confirm_required) {
        setModelPickerOpen(false)
        const accepted = await surfaceModelSwitchConfirm({ model: target.model, confirmMessage: result.confirm_message, failureMessage: '模型切换失败，当前模型保持不变',
          isStale, requestConfirmed: async () => { result = await switchNow(true); return result } })
        if (!accepted) { if (currentOperation(epoch)) { setMessage('当前模型保持不变'); setModelPickerOpen(true) }; return }
      }
      if (!currentOperation(epoch)) return
      if (result.modelSync) chat.acceptModelSync(result.modelSync)
      if (result?.deferred) {
        setPending({ ...target, runtime })
        setMessage(`已选择 ${target.model}，将在下一轮回复开始时生效`)
      } else {
        // A new session is not persisted until its first turn; resuming its
        // stored id here can fail even though the gateway confirmed the switch.
        chat.update(state => ({ ...state, model: target.model, provider: target.provider }))
        setPending(null); setMessage(`已切换到 ${target.model}`)
      }
      await queryClient.invalidateQueries({ queryKey: key })
      if (currentOperation(epoch)) setModelPickerOpen(false)
    } catch (error) {
      if (currentOperation(epoch)) { setMessage(error instanceof Error ? error.message : String(error)); setModelPickerOpen(true); notifyError(error, '模型切换失败') }
    } finally {
      if (currentOperation(epoch)) { operation.current = false; setSaving(false) }
    }
  }

  const saveDefault = async () => {
    if (operation.current || !owner) return
    operation.current = true; setSaving(true)
    const epoch = ++revision.current
    try {
      await chat.waitForModelReady()
      if (!currentOperation(epoch)) return
      if (owner.slug.startsWith(PREFIX)) {
        await requestParent('bots', { kind: 'save-bot-model-default', profile: chat.profile, vendorKey: owner.slug.slice(PREFIX.length), modelKey: model })
      } else {
        const persist = (confirmed = false) => requestParent('bots', { kind: 'save-bot-model-default', profile: chat.profile, session_id: runtime, provider: currentProvider, modelKey: model, ...(confirmed ? { confirm_expensive_model: true } : {}) }) as Promise<SwitchResult>
        let result = await persist()
        if (!currentOperation(epoch)) return
        if (result?.confirm_required) {
          const accepted = await surfaceModelSwitchConfirm({ model, confirmMessage: result.confirm_message, failureMessage: '保存默认模型失败',
            isStale: () => !currentOperation(epoch) || chat.view.$model.get() !== model || chat.view.$provider.get() !== provider,
            requestConfirmed: async () => { result = await persist(true); return result } })
          if (!accepted) return
        }
        if (!currentOperation(epoch)) return
        if (result?.deferred) { setMessage('默认模型变更已交给 Hermes，将在下一轮回复开始时生效'); return }
      }
      if (!currentOperation(epoch)) return
      setMessage('已保存为此机器人默认模型'); notify({ kind: 'info', message: '已保存为此机器人默认模型' })
      await queryClient.invalidateQueries({ queryKey: key })
    } catch (error) { if (currentOperation(epoch)) notifyError(error, '保存默认模型失败') }
    finally { if (currentOperation(epoch)) { operation.current = false; setSaving(false) } }
  }
  const changeEffort = async (next: string) => {
    if (operation.current || !owner) return
    operation.current = true; setSaving(true)
    const epoch = ++revision.current
    const previousSelectionId = chat.$modelSync.get()?.selectionId
    try {
      await chat.waitForModelReady()
      if (!currentOperation(epoch)) return
      if (chat.$modelSync.get()?.selectionId !== previousSelectionId) throw new Error('模型设置已变化，请重新选择档位')
      const result = await requestParent('bots', { kind: 'set-bot-reasoning', profile: chat.profile, provider: owner.slug, model, session_id: runtime, effort: next }) as SwitchResult
      if (!currentOperation(epoch)) return
      if (result.modelSync) chat.acceptModelSync(result.modelSync)
      else if (!result.deferred) chat.update(state => ({ ...state, reasoningEffort: next === 'default' ? '' : next }))
      await queryClient.invalidateQueries({ queryKey: key })
      if (!currentOperation(epoch)) return
      setMessage(result.deferred ? `推理强度将在下一轮设为${next === 'default' ? '默认' : EFFORT_NAMES[next] || next}` : next === 'default' ? '已恢复模型默认推理强度' : `推理强度已设为${EFFORT_NAMES[next] || next}`)
    } catch (error) { if (currentOperation(epoch)) notifyError(error, '设置推理强度失败') }
    finally { if (currentOperation(epoch)) { operation.current = false; setSaving(false) } }
  }

  const reasoningMenu = <>
          {caps?.actualModel ? <div className="px-3 py-2 text-xs text-muted-foreground">账号当前模型：{caps.actualModel}</div> : null}
          {!owner ? <div role="status" className="px-3 py-2 text-xs text-muted-foreground">{inventory.isFetching ? '正在读取模型能力…' : '请先选择明确的模型来源'}</div>
            : caps?.reasoningMode === 'model' ? <div className="px-3 py-2 text-xs text-muted-foreground">推理强度由账号所选模型决定</div>
            : caps?.reasoning === false ? <div className="px-3 py-2 text-xs text-muted-foreground">当前模型不提供独立推理强度</div>
            : <>
              <DropdownMenuItem disabled={saving} onSelect={() => void changeEffort('default')}>默认{!caps?.efforts ? `（${EFFORT_NAMES[DEFAULT_REASONING_EFFORT]}）` : ''}{!effort ? ' ✓' : ''}</DropdownMenuItem>
              {rows.map(value => <DropdownMenuItem key={value} disabled={saving} onSelect={() => void changeEffort(value)}>{EFFORT_NAMES[value] || value}{effort === value ? ' ✓' : ''}</DropdownMenuItem>)}
              {effort && !rows.includes(effort) ? <div role="status" className="px-3 py-2 text-xs text-muted-foreground">当前推理强度 {effort} 未列入接口能力，请重新选择</div> : null}
            </>}
  </>
  const menu = <DropdownMenu><DropdownMenuTrigger asChild><Button size="sm" variant="ghost" aria-label="机器人设置" title="机器人设置"><Codicon name="settings-gear" /><span>机器人设置</span></Button></DropdownMenuTrigger>
    <DropdownMenuContent align="end" className="min-w-60">
      <DropdownMenuItem disabled={saving || !owner || Boolean(pending || sync?.pending)} onSelect={() => void saveDefault()}>设为此机器人默认</DropdownMenuItem>
      <DropdownMenuItem onSelect={() => void inventory.refetch()}>刷新模型列表</DropdownMenuItem>
      {caps?.reasoning === false ? <div className="px-3 py-2 text-xs text-muted-foreground">当前模型不提供独立推理强度</div> : null}
      {options?.nativeAccountWarnings?.length ? <div role="status" className="px-3 py-2 text-xs text-muted-foreground">{options.nativeAccountWarnings.join('；')}（可刷新模型重试）</div> : null}
    </DropdownMenuContent>
  </DropdownMenu>
  const describe = (target: { model: string; reasoningEffort?: string }) => target.model + (target.reasoningEffort !== undefined ? ` · ${target.reasoningEffort === 'default' ? '默认' : EFFORT_NAMES[target.reasoningEffort] || target.reasoningEffort}` : '')
  const statusText = sync?.error || (sync?.pending ? `当前：${describe(sync.actual)}；下一轮使用：${describe(sync.pending)}` : message)
  return <>
    {children({ menu, reasoningMenu, request, status: statusText || inventory.error ? <span role="status" data-oxlyc-model-status className="min-w-0 truncate text-xs text-muted-foreground" title={statusText || '读取模型失败，请在机器人设置中刷新模型列表'}>{statusText || '读取模型失败，请在机器人设置中刷新模型列表'}</span> : null })}
    <ModelPickerDialog allowCustomModels={false} contentClassName="[&_[role=option].bg-primary_mark]:text-primary-foreground" open={open} onOpenChange={next => { if (!operation.current) setModelPickerOpen(next) }}
      currentModel={model} currentProvider={provider} profile={chat.profile} sessionId={runtime} request={request}
      onSelect={selection => void changeModel(selection)} />
  </>
}
