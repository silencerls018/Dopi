import React from 'react'
import { IconCheck, IconPlug, IconRefresh, IconSparkles } from '@tabler/icons-react'
import type { NativeCanvasAgent, NativeCanvasModels } from '../../../electron/shared/nativeCanvas'
import type { CanvasAssistantPreferences } from '../generationCanvas/agent/canvasAssistantPreferences'
import { nativeCanvasAgentChoices } from '../generationCanvas/agent/nativeCanvasAgents'
import { listNativeCanvasModels } from '../generationCanvas/agent/nativeCanvasClient'
import { useHermesCanvasModel } from '../generationCanvas/components/useHermesCanvasModel'
import { textApiId } from '../settings/textApiState'
import { canvasExecutionChoice, directExecutionChoice, directModelMissing, dramaExecutionLabel, type DramaExecutionSelection } from './dramaExecutionSelection'
import { StudioPickerRow } from './StudioPickerRow'
import { useDramaExecutionSources } from './useDramaExecutionSources'
import './DramaExecutionPicker.css'

type Agent = NativeCanvasAgent | 'hermes'
type Props = {
  purpose?: '拆解' | '写词' | '复核'
  inlineModels?: boolean
  studio?: boolean
  compactWhenReady?: boolean
  projectId: string
  value: DramaExecutionSelection | null
  onChange: (selection: DramaExecutionSelection) => void
  onResolveDefault?: (selection: DramaExecutionSelection) => void
  preferences: CanvasAssistantPreferences
  disabled: boolean
  onAvailabilityChange: (available: boolean) => void
}
const agents: { id: Agent; name: string; logo?: string; source?: string }[] = [
  ...nativeCanvasAgentChoices,
  { id: 'hermes', name: 'Hermes', source: '文本模型助手' },
]
const sourceLabels = { catalog: '模型目录', role: '项目角色', music: '音乐分析', bot: 'Hermes BOT' } as const

type ModelChoice = { id: string; name: string; unavailable?: string }
function ExecutionModelOptions({ label, choices, current, choose, disabled, inline }: {
  label: string; choices: ModelChoice[]; current: string; choose: (id: string) => void; disabled: boolean; inline: boolean
}) {
  const missing = !!current && !choices.some(choice => choice.id === current)
  if (inline) return <div className="drama-direct-models" role="group" aria-label={label}>
    <h4>{label}</h4>
    <div className="drama-direct-model-chips">
      {missing && <button type="button" disabled>{current} · 已不可用</button>}
      {choices.map(({ id, name, unavailable }) => <button key={id} type="button" aria-pressed={id === current}
        disabled={disabled || !!unavailable} title={unavailable || name} onClick={() => choose(id)}>
        {id === current && <IconCheck size={13} aria-hidden="true" />}{name}
      </button>)}
    </div>
  </div>
  return <label className="drama-execution-model">{label}
    <select value={current} disabled={disabled} onChange={event => choose(event.target.value)}>
      {!current && <option value="">选择模型</option>}
      {missing && <option value={current} disabled>{current} · 已不可用</option>}
      {choices.map(({ id, name, unavailable }) => <option key={id} value={id} disabled={!!unavailable}>
        {name}{unavailable ? ' · ' + unavailable : ''}
      </option>)}
    </select>
  </label>
}

function useSelectedNativeModels(agent: NativeCanvasAgent | undefined, refreshKey: number) {
  const [result, setResult] = React.useState<{ agent: NativeCanvasAgent; data?: NativeCanvasModels; error?: string }>()
  React.useEffect(() => {
    if (!agent) return
    let live = true
    void Promise.resolve().then(() => listNativeCanvasModels(agent, refreshKey > 0)).then(data => {
      if (live) setResult({ agent, data })
    }).catch(e => {
      if (live) setResult({ agent, error: e instanceof Error ? e.message : String(e) })
    })
    return () => { live = false }
  }, [agent, refreshKey])
  return result?.agent === agent ? result : undefined
}

export function DramaExecutionPicker({ projectId, value, onChange, onResolveDefault = onChange, preferences, disabled,
  onAvailabilityChange, studio = false, purpose = studio ? '写词' : '拆解', inlineModels = studio, compactWhenReady = false }: Props) {
  // Both breakdown and single-scene review reserve a project draft session.
  const allowsConcurrentCanvas = (agent?: Agent) => purpose !== '写词' && (agent === 'codex' || agent === 'hermes')
  const [search, setSearch] = React.useState('')
  const [editing, setEditing] = React.useState(false)
  const [refreshKey, refresh] = React.useReducer((v: number) => v + 1, 0)
  const [separateAgent, setSeparateAgent] = React.useState<Agent>()
  const { apis, activity, installations } = useDramaExecutionSources(projectId, refreshKey)
  const agent = value?.kind === 'native' ? value.agent : value?.kind === 'hermes' ? 'hermes' : undefined
  const canvasBusy = (id: Agent) => activity?.rows.some(row => row.purpose === 'canvas' && row.agent === id)
  const draftBusy = (id: Agent) => !allowsConcurrentCanvas(id) && activity?.rows.some(row => row.purpose === 'drama' && row.agent === id)
  const busy = agent && canvasBusy(agent)
  const native = useSelectedNativeModels(value?.kind === 'native' ? value.agent : undefined, refreshKey)
  const hermes = useHermesCanvasModel(value?.kind === 'hermes', value?.kind === 'hermes' ? value.model : undefined)
  const resolvingDirect = preferences.mode === 'direct' && value?.kind === 'api' && !value.id
  const direct = useHermesCanvasModel(resolvingDirect, preferences.directModel, false, true)
  const canvasApiId = preferences.mode === 'direct' ? directExecutionChoice(preferences.directModel ?? direct.choice).id : undefined
  const hermesModels = hermes.data?.choices.filter(row => row.configured ?? row.available) ?? []
  const hermesId = value?.kind === 'hermes' ? textApiId(value.model || hermes.choice) : ''
  const hermesSelection = hermesModels.find(row => textApiId(row) === hermesId)
  const nativeModels = native?.data?.models || []
  const pinnedModel = value?.kind === 'native' ? value.model : undefined
  const nativeModel = pinnedModel ? nativeModels.find(m => m.id === pinnedModel)
    : nativeModels.find(m => m.isDefault && !m.unavailableReason) || nativeModels.find(m => !m.unavailableReason)
  const apiChoice = value?.kind === 'api' ? apis?.choices.find(row => row.id === value.id) : undefined
  const query = search.trim().toLowerCase()
  const filteredAgents = agents.filter(row => [row.name, row.source].join(' ').toLowerCase().includes(query))
  const filteredApis = apis?.choices.filter(row =>
    [row.label, row.vendorKey, row.modelKey, row.modelAlias, sourceLabels[row.source]].join(' ').toLowerCase().includes(query),
  ) || []
  const showAgentModels = !studio || filteredAgents.some(row => row.id === agent)

  React.useEffect(() => {
    if (!busy || separateAgent !== agent) setSeparateAgent(undefined)
  }, [agent, busy, separateAgent])
  // Pin the resolved default to the task, including a resume following a settings change.
  React.useEffect(() => {
    if (disabled) return
    if (resolvingDirect && direct.choice) {
      onResolveDefault(directExecutionChoice(direct.choice))
    } else if (value?.kind === 'native' && !value.model && nativeModel && native?.data?.loggedIn) {
      onResolveDefault(canvasExecutionChoice({ ...preferences, mode: 'native', agent: value.agent,
        modelsByAgent: { ...preferences.modelsByAgent, [value.agent]: nativeModel.id } }))
    } else if (value?.kind === 'hermes' && !value.model && hermes.ready && hermes.choice && hermesSelection?.available) {
      onResolveDefault({ kind: 'hermes', model: hermes.choice })
    }
  }, [disabled, value, resolvingDirect, direct.choice, nativeModel, native?.data?.loggedIn, preferences, hermes.ready, hermes.choice, hermesSelection?.available, onResolveDefault])

  let reason = ''
  if (!value) reason = `请选择本次${purpose}使用的智能体或文本模型。`
  else if (value.kind === 'api') {
    if (resolvingDirect) reason = direct.loading || direct.choice ? '正在读取文本模型…' : direct.error || directModelMissing
    else if (!apis) reason = '正在读取文本模型…'
    else if (!apiChoice?.available) reason = apiChoice?.reason || apis.error || '上次选择的连接已不可用，请选择其他模型。'
  } else if (!activity) reason = '正在读取智能体运行状态…'
  else if (activity.error) reason = activity.error
  else if (agent && draftBusy(agent)) reason = '这个智能体正在执行拆解，可选择其他来源或等它空闲。'
  else if (busy && !allowsConcurrentCanvas(agent)) reason = '这个智能体正在处理画布任务，可选择其他来源或等它空闲。'
  else if (busy && separateAgent !== agent) reason = `画布正在使用这个智能体。可以另开${purpose}会话，或选择其他来源。`
  else if (value.kind === 'native') {
    if (!native) reason = '正在读取所选智能体的模型…'
    else if (native.error || !native.data?.installed || !native.data.loggedIn) reason = native.error || native.data?.message || '请在模型与服务中连接这个智能体。'
    else if (!nativeModel || nativeModel.unavailableReason) reason = nativeModel?.unavailableReason || '所选模型当前不可用，请刷新或选择其他模型。'
    else if (!value.model) reason = `正在确认本次${purpose}的模型…`
  } else if (hermes.data && !hermesModels.length) {
    reason = 'Hermes 还没有已配置的文本模型。'
  } else if (hermes.data && value.model && !hermesSelection?.available) {
    reason = 'Hermes 原先选择的连接已不可用，请重新选择。'
  } else if (hermes.data && !hermesSelection?.available) {
    reason = '请选择 Hermes 本次使用的文本模型。'
  } else if (!hermes.ready || !value.model) {
    reason = hermes.error || (!hermes.data || hermes.choice ? '正在读取 Hermes 的模型…' : '请在模型与服务中配置 Hermes 的文本模型。')
  }
  const available = !reason
  React.useLayoutEffect(() => { onAvailabilityChange(available) }, [available, onAvailabilityChange])

  const chooseAgent = (id: Agent) => {
    if (compactWhenReady) setEditing(true)
    setSeparateAgent(canvasBusy(id) ? id : undefined)
    if (id === agent) return
    onChange(id === 'hermes' ? { kind: 'hermes', model: preferences.hermesModel }
      : canvasExecutionChoice({ ...preferences, mode: 'native', agent: id }))
  }
  const reload = () => {
    refresh()
    if (agent === 'hermes') void hermes.refresh()
  }
  if (!studio && compactWhenReady && available && !editing) return (
    <section className="drama-execution-current" aria-label={`选择本次${purpose}方式`}>
      <div><span>当前{purpose}方式</span><strong>{dramaExecutionLabel(value)}</strong></div>
      <button type="button" disabled={disabled} aria-expanded={false} onClick={() => setEditing(true)}>更换{purpose}方式</button>
    </section>
  )
  const picker = (choose = onChange) => (
    <section className={'drama-execution-picker' + (inlineModels ? ' is-direct' : '')} aria-label={`选择本次${purpose}方式`}>
      <div className="drama-execution-heading"><h3>{studio ? '写词模型' : purpose === '写词' ? '写词智能体与模型' : purpose + '方式'}</h3>
        {!studio && compactWhenReady && available && <button type="button" aria-expanded={true} onClick={() => setEditing(false)}>收起</button>}
        {inlineModels && <input type="search" aria-label={`搜索${purpose}方式`} placeholder="搜索智能体或 API" value={search}
          onChange={event => setSearch(event.target.value)} />}
        <button type="button" className="drama-script-link" disabled={disabled} onClick={reload}>
          <IconRefresh size={14} />刷新连接
        </button>
      </div>
      {!inlineModels && <input type="search" aria-label={`搜索${purpose}方式`} placeholder="搜索智能体、连接或模型" value={search}
        onChange={event => setSearch(event.target.value)} />}
      <div className="drama-execution-sources" data-has-apis={!!apis?.choices.length}><div className="drama-execution-source-group">
      <h4>智能体</h4>
      <div className="drama-execution-agents" role="group" aria-label={purpose + '智能体'}>
        {filteredAgents.map(row => {
          const inUse = canvasBusy(row.id)
          const drafting = draftBusy(row.id)
          const installation = row.id === 'hermes' ? undefined : installations[row.id]
          const selected = row.id === agent
          const pressed = selected && (!inUse || separateAgent === row.id) && !drafting
          const isCanvasChoice = row.id === (preferences.mode === 'native' ? preferences.agent : preferences.mode === 'hermes' ? 'hermes' : undefined)
          const checked = selected && row.id !== 'hermes' ? native?.data : undefined
          let state = isCanvasChoice ? '画布当前选择' : row.source || (installation?.installed ? '已安装' : '本机客户端')
          if (row.id === 'doubao') state = '桌面账号 · 文字'
          if (checked && !checked.loggedIn) state = '登录或连接待检查'
          if ((checked?.installed ?? installation?.installed) === false) state = '未检测到客户端'
          if (drafting) state = '拆解使用中 · 等待空闲'
          if (inUse) state = allowsConcurrentCanvas(row.id) ? '画布使用中 · 另开会话' : '画布使用中 · 等待空闲'
          if (inUse && pressed) state = `已选独立${purpose}会话`
          return <button key={row.id} type="button" className="drama-execution-agent" data-busy={!!(inUse || drafting)}
            aria-pressed={!!pressed} title={[row.name, row.source, state].filter(Boolean).join(' · ')}
            disabled={disabled || drafting || (!!inUse && !allowsConcurrentCanvas(row.id)) || (inlineModels && (checked?.installed ?? installation?.installed) === false)} onClick={() => chooseAgent(row.id)}>
            <span className="drama-execution-icon">{row.logo ? <img src={row.logo} alt="" /> : <IconSparkles size={19} />}</span>
            <span className="drama-execution-agent-text"><strong>{row.name}</strong><small>{state}</small></span>
            {pressed && <IconCheck size={13} aria-label="已选" />}
          </button>
        })}
      </div>
      {!filteredAgents.length && <small>没有匹配的智能体</small>}
      {showAgentModels && value?.kind === 'native' && !!nativeModels.length && (inlineModels || nativeModels.length > 1 || !nativeModel) && (
        <ExecutionModelOptions inline={inlineModels} label="本次智能体模型" current={value.model || nativeModel?.id || ''}
          disabled={disabled} choices={nativeModels.map(m => ({ id: m.id, name: m.name, unavailable: m.unavailableReason }))}
          choose={model => choose(canvasExecutionChoice({ ...preferences, mode: 'native', agent: value.agent,
            modelsByAgent: { ...preferences.modelsByAgent, [value.agent]: model } }))} />
      )}
      {showAgentModels && value?.kind === 'hermes' && !!hermesModels.length && (
        <ExecutionModelOptions inline={inlineModels} label="Hermes 使用的文本模型" current={hermesSelection ? hermesId : ''}
          disabled={disabled} choices={hermesModels.map(m => ({ id: textApiId(m), name: m.label, unavailable: m.available ? undefined : '不可用' }))}
          choose={id => {
            const m = hermesModels.find(row => textApiId(row) === id)
            if (m?.available) choose({ kind: 'hermes', model: { vendorKey: m.vendorKey, modelKey: m.modelKey } })
          }} />
      )}
      </div>{!!apis?.choices.length && <div className="drama-execution-source-group">
      <h4>文本模型 API</h4>
      <div className="drama-execution-apis" role="group" aria-label="文本模型 API">
        {filteredApis.map(row => <button type="button" key={row.id} aria-pressed={apiChoice?.id === row.id} title={[row.label, row.reason].filter(Boolean).join(' · ')}
          disabled={disabled || !row.available} onClick={() => {
            if (compactWhenReady) setEditing(true)
            choose({ kind: 'api', id: row.id, label: row.label })
          }}>
          {inlineModels && <IconPlug size={16} aria-hidden="true" />}<span>{row.label}</span><small>{row.reason || (row.id === canvasApiId ? '画布当前选择' : sourceLabels[row.source])}</small>
          {studio && row.id === apiChoice?.id && <IconCheck size={14} aria-hidden="true" />}
        </button>)}
      </div>
      {!filteredApis.length && <small>没有匹配的 API 模型</small>}
      </div>}</div>
      {apis?.error && value?.kind !== 'api' && <small role="status">{apis.error}</small>}
      {(!inlineModels || reason) && <p className="drama-execution-summary" role="status">{reason || '本次使用 · ' + dramaExecutionLabel(value)}</p>}
    </section>
  )
  if (!studio) return picker()
  const selected = agents.find(row => row.id === agent)
  const model = value?.kind === 'hermes' ? hermesSelection?.label || value.model?.modelKey : nativeModel?.name || pinnedModel
  const title = !value ? '选择智能体或 API' : value.kind === 'api' ? apiChoice?.label || value.label
    : [selected?.name, model].filter(Boolean).join(' · ')
  const icon = value?.kind === 'api' ? <IconPlug size={18} aria-hidden="true" /> : selected?.logo
    ? <img src={selected.logo} alt="" /> : <IconSparkles size={18} aria-hidden="true" />
  const pending = value?.kind === 'api' ? !apis : !activity || (value?.kind === 'native'
    ? !native || (!value.model && native?.data?.loggedIn && nativeModel && !nativeModel.unavailableReason)
    : hermes.loading || (hermes.ready && !value?.model && hermesSelection?.available))
  const badge = !value || available ? undefined : busy || (agent && draftBusy(agent)) ? '使用中' : pending ? '连接中' : '不可用'
  return <StudioPickerRow label="写词模型" value={title} icon={icon} disabled={disabled} badge={badge}
    warning={reason} onDismiss={() => setSearch('')}>
    {dismiss => picker(next => { onChange(next); dismiss() })}
  </StudioPickerRow>
}
