import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconHistory, IconPlus, IconTrash, IconUsers, IconX } from '@tabler/icons-react'
import type { AgentChat } from './useAgentChat'
import { useAssistantStrings } from './strings'

type Props = {
  chat: AgentChat
  onCrew: () => void
  onClose?: () => void
  onChange: () => void
}

export function AssistantHeader({ chat, onCrew, onClose, onChange }: Props) {
  const { t } = useTranslation()
  const ui = useAssistantStrings()
  const [show, setShow] = React.useState(false)
  const [remove, setRemove] = React.useState('')
  const header = React.useRef<HTMLElement>(null)
  const history = chat.history
  const disabled = !!chat.activity || !history.ready
  const close = () => { setShow(false); setRemove('') }
  React.useEffect(() => {
    if (!show) return
    const check = (e: PointerEvent) => { if (!header.current?.contains(e.target as Node)) close() }
    document.addEventListener('pointerdown', check)
    return () => document.removeEventListener('pointerdown', check)
  }, [show])
  return <header className="muse-header" ref={header} onKeyDown={e => { if (e.key === 'Escape') close() }}>
    <strong><svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">
      <path d="M1 12C9 10 10 8 12 0C14 8 15 10 23 12C15 14 14 16 12 24C10 16 9 14 1 12Z"/>
      <path d="M16 4L19 3L20 0L21 3L24 4L21 5L20 8L19 5Z" opacity=".76"/>
    </svg>Dopi</strong>
    <button type="button" className="muse-crew" onClick={() => { close(); onCrew() }}>
      <IconUsers size={15} stroke={1.6}/>{t('creationAi.studio.crew')}
    </button>
    <button type="button" aria-label={ui.freshChat} title={ui.freshChat} disabled={disabled}
      onClick={() => { if (history.start()) onChange(); close() }}><IconPlus size={18}/></button>
    <button type="button" aria-label={ui.history} title={ui.history} aria-expanded={show} disabled={disabled}
      onClick={() => show ? close() : setShow(true)}><IconHistory size={17}/></button>
    {onClose && <button type="button" aria-label={t('creationAi.studio.closeAssistant')} title={t('creationAi.studio.closeAssistant')}
      onClick={() => { close(); onClose() }}><IconX size={17}/></button>}
    {show && <div className="muse-history">
      <h3>{ui.history}</h3>
      {history.threads.map(row => remove === row.id
        ? <div key={row.id}><span>{ui.removeCheck}</span>
          <button type="button" onClick={() => setRemove('')}>{ui.cancel}</button>
          <button type="button" disabled={disabled} onClick={() => {
            if (row.id === history.threadId) {
              history.messages.forEach(msg => chat.interactions.delete(msg.id))
              onChange()
            }
            history.remove(row.id)
            setRemove('')
          }}>{ui.removeOk}</button>
        </div>
        : <div key={row.id} aria-current={row.id === history.threadId}>
          <button type="button" disabled={disabled} title={row.title} onClick={() => {
            if (row.id !== history.threadId && history.switchTo(row.id)) onChange()
            close()
          }}><span>{row.title || ui.freshChat}</span></button>
          <button type="button" disabled={disabled} aria-label={ui.remove} title={ui.remove} onClick={() => setRemove(row.id)}>
            <IconTrash size={15}/>
          </button>
        </div>)}
    </div>}
  </header>
}
