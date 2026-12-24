import React from 'react'
import { useTranslation } from 'react-i18next'
import {
  IconArrowUp, IconCheck, IconChevronDown, IconFeather, IconFileText, IconListCheck, IconMessageCircle,
  IconPaperclip, IconSettings, IconSquare, IconWand, IconX,
} from '@tabler/icons-react'
import { OxlycSelect } from '../../../design'
import { loadProjectConversations } from '../../ai/conversationPersistence'
import { useWriterModels } from './useWriterModels'
import { useWorkbenchStore } from '../../workbenchStore'
import type { ScriptScene } from '../scriptOutline'
import { selectedPassage } from './writerEdit'
import { defaultWriterScope, modelId, type WriterMode } from './writerTask'
import { useAgentChat } from '../assistant/useAgentChat'
import { AssistantHeader } from '../assistant/AssistantHeader'
import { AssistantFeed, StudioWelcome } from '../assistant/AssistantFeed'
import { openModelSettings, useAssistantStrings } from '../assistant/strings'
import type { Source } from '../assistant/agentTurn'
import './writer.css'
import '../assistant/conversation.css'

interface WriterProps {
  projectId: string
  activeScene?: ScriptScene | null
  useSelection?: boolean
  asked: number
  onCrew: () => void
  onClose?: () => void
}

const modes = [
  ['polish', IconWand], ['dialogue', IconMessageCircle], ['continue', IconFeather], ['review', IconListCheck],
] as const

export function DopiWriter({ projectId, activeScene = null, useSelection = true, asked, onCrew, onClose }: WriterProps) {
  const { i18n, t } = useTranslation()
  const ui = useAssistantStrings()
  const chat = useAgentChat(projectId)
  const { history, activity, error, setError } = chat
  const selected = selectedPassage(useWorkbenchStore(s => useSelection ? s.creationSelectionText : ''))
  const scene = useSelection ? activeScene : null
  const input = React.useRef<HTMLTextAreaElement>(null)
  const pop = React.useRef<HTMLDivElement>(null)
  const drafts = React.useRef(new Map<string, string>())
  const [value, setValue] = React.useState('')
  const [mode, setMode] = React.useState<WriterMode>()
  const [scope, setScope] = React.useState<Source>('auto')
  const [show, setShow] = React.useState(false)
  const [choice, setChoice] = React.useState('')
  const { models, preferred, loading, error: modelError } = useWriterModels()
  const model = models.find(item => modelId(item) === (choice || preferred))
  const [slow, setSlow] = React.useState(false)
  React.useEffect(() => {
    if (history.ready) { setSlow(false); return }
    const timer = setTimeout(() => setSlow(true), 3000)
    return () => clearTimeout(timer)
  }, [history.ready])
  const modelOptions = React.useMemo(() => {
    const short = models.map(m => m.label.replace(/\s+\([^()]*\)$/u, ''))
    return models.map((m, i) => ({
      label: short.indexOf(short[i]) === short.lastIndexOf(short[i]) ? short[i] : m.label, value: modelId(m),
    }))
  }, [models])
  const defaultSource = defaultWriterScope(selected, scene)
  const source = mode && scope === 'auto' ? defaultSource : scope
  const explicit = source !== 'auto' && source !== 'none'
  const label = (key: Source) => {
    if (key === 'scene' && scene) return scene.title || scene.code
    if (key === 'selection') return ui.selection + ' · ' + selected.length.toLocaleString() + ' ' + ui.count
    return key === 'none' ? ui.exclude : ui[key]
  }
  const options: Source[] = ['auto']
  if (selected) options.push('selection')
  if (scene) options.push('scene')
  if (useSelection) options.push('full')
  options.push('none')
  const focus = () => input.current?.focus({ preventScroll: true })
  const reset = () => { setMode(undefined); setShow(false); setScope('auto'); setError('') }
  React.useEffect(() => {
    setValue(drafts.current.get(history.threadId) || '')
  }, [history.threadId])
  React.useEffect(() => {
    setScope('auto')
    setMode(undefined)
    setShow(false)
  }, [selected, scene?.id, useSelection])
  React.useEffect(() => {
    if (asked) { setScope('selection'); setMode(undefined); focus() }
  }, [asked])
  React.useEffect(() => {
    if (!show) return
    const outside = (e: PointerEvent) => { if (!pop.current?.contains(e.target as Node)) setShow(false) }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [show])
  const edit = (content: string) => {
    setError('')
    setValue(content)
    if (content) drafts.current.set(history.threadId, content)
    else drafts.current.delete(history.threadId)
  }
  const send = () => {
    if (!mode && !value.trim()) return
    if (chat.send({
      projectId, source, scene, selected, mode, message: value.trim(), model, ui, hasChoices: !!models.length, language: i18n.language,
      sceneError: (key, code) => t('generationCommon.scriptScene.' + key, { scene: code }),
    })) {
      edit('')
      reset()
    }
    focus()
  }
  const caption = mode ? ui.submit : ui.send
  const warning = error || modelError || (choice && !model ? ui.modelLost : '')
  return <div className="dopi-writer" onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') setShow(false) }}>
    <AssistantHeader chat={chat} onCrew={onCrew} onClose={onClose} onChange={() => { reset(); focus() }}/>
    <AssistantFeed chat={chat} retry={msg => {
      reset()
      const key = modes.find(([k]) => k === msg.kind)?.[0]
      setMode(key)
      edit(key ? msg.content.split(' · ').slice(1).join(' · ') : msg.content)
      focus()
    }}>
      <StudioWelcome scene={scene?.code} selection={!!selected} suggest={(text, origin) => {
        reset(); edit([value.trim(), text].filter(Boolean).join('\n')); setScope(origin); focus()
      }}/>
    </AssistantFeed>
    <div className="muse-dock">
      {slow && !history.ready && <div className="muse-warning" role="alert">
        <span>{ui.unavailableHistory}</span>
        <button type="button" onClick={() => { void loadProjectConversations(projectId) }}>{ui.reload}</button>
      </div>}
      {warning && <div className="muse-warning" role="alert">
        <span>{warning}</span>
        {error && <button type="button" aria-label={ui.dismiss} onClick={() => setError('')}><IconX size={15}/></button>}
      </div>}
      <div role="group" className="muse-shortcuts" aria-label={ui.tabs}>
        {modes.map(([key, Icon]) => <button key={key} type="button" aria-pressed={mode === key}
          onClick={() => {
            setMode(mode === key ? undefined : key)
            setError('')
            focus()
          }}>
          <Icon size={15} stroke={1.65}/>{ui[key]}
        </button>)}
      </div>
      <div className="muse-input">
        {(explicit || mode || scope === 'none') && <div className="muse-chip">
          <button type="button" onClick={() => setShow(true)} title={mode ? ui.privacy : label(source)}>
            <IconFileText size={14}/><span>{mode && !explicit ? ui.attach : label(source)}</span><IconChevronDown size={13}/>
          </button>
          <button type="button" aria-label={ui.clear} onClick={() => { reset(); focus() }}><IconX size={13}/></button>
        </div>}
        <textarea ref={input} rows={1} value={value} aria-label={ui.chat} disabled={!history.ready}
          placeholder={mode ? (explicit ? ui.direction : ui.paste) : ui.placeholder}
          onChange={e => edit(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.keyCode !== 229 && !e.shiftKey) {
              e.preventDefault()
              if (!activity) send()
            }
          }}/>
        <div className="muse-bottom">
          <div ref={pop} className="muse-source">
            <button type="button" title={ui.attach} aria-label={ui.scope} aria-expanded={show}
              onClick={() => setShow(v => !v)}><IconPaperclip size={17} stroke={1.7}/></button>
            {show && <div className="muse-menu">
              <h3>{ui.scope}</h3>
              {options.map(key => <button type="button" key={key} aria-pressed={scope === key} onClick={() => {
                if (key === 'none') setMode(undefined)
                setScope(key); setShow(false); setError(''); focus()
              }}><span>{label(key)}</span>{scope === key && <IconCheck size={15}/>}</button>)}
              {selected && source === 'selection' && <p className="muse-excerpt" aria-label={ui.preview}>
                {selected.slice(0, 500)}{selected.length > 500 && '…'}
              </p>}
              <small>{ui.autoHint}</small>
            </div>}
          </div>
          {loading ? <small>{ui.loading}</small> : !models.length
            ? <button type="button" className="muse-connect" onClick={openModelSettings}><IconSettings size={15}/>{ui.config}</button>
            : <OxlycSelect value={model ? modelId(model) : ''} onChange={key => { setChoice(key); setError('') }}
              className="muse-model" ariaLabel={ui.chooseModel} position="top-start" title={[model?.label, ui.cost].filter(Boolean).join(' · ')}
              placeholder={ui.chooseModel} searchable options={modelOptions}
              footerActions={[{ label: ui.settings, onSelect: openModelSettings }]}/>}
          {activity ? <button type="button" className="muse-send" title={ui.stop} aria-label={ui.stop} onClick={chat.stop}>
            <IconSquare size={13} fill="currentColor"/>
          </button> : <button type="button" className="muse-send" title={caption + ' · ' + ui.cost} aria-label={caption}
            disabled={!history.ready || (!value.trim() && !(mode && explicit))} onClick={send}><IconArrowUp size={19} stroke={2.2}/></button>}
        </div>
      </div>
    </div>
  </div>
}
