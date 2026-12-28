import { useTranslation } from 'react-i18next'
import { flowLabel } from './assetFlowLabels'
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { IconCheck, IconFilePlus, IconFolder, IconFolderPlus, IconLink, IconTrash } from '@tabler/icons-react'
import './writingSkillCards.css'

export type WritingSkillCard = {
  id: string
  name: string
  source: string
  icon: typeof IconFolder
  description: string
  ariaLabel?: string
  builtIn?: boolean
  shared?: boolean
  hasPrompt?: boolean
}

export function PromptReadiness({ saved }: { saved: boolean }) {
  return <span className="writing-prompt-status" data-saved={saved}>
    {saved && <IconCheck size={15} stroke={3} aria-hidden="true" />}
    {saved ? flowLabel('已有提示词') : flowLabel('暂无提示词')}
  </span>
}

export function WritingSkillCards({ label, value, cards, onSelect, onCommit, onAdd, onRemove, projectDefault, onFollowProject,
  followingProject, resetToDefault, loaded, disabled, busy, missing, directory, error }: {
  label: string; value: string; cards: WritingSkillCard[]
  onSelect: (id: string) => void; onAdd: (kind: 'file' | 'directory') => void
  onCommit?: () => void
  onRemove: (id: string) => Promise<boolean>; projectDefault?: string; onFollowProject?: () => void
  followingProject: boolean; resetToDefault?: boolean; loaded: boolean; disabled?: boolean; busy: boolean; missing: boolean
  directory: ReactNode; error: string
}) {
  useTranslation()
  const group = useId()
  const [pending, setPending] = useState<string>()
  const choices = useRef<HTMLDivElement>(null)
  const keyboardChoice = useRef<HTMLInputElement | null>(null)
  const confirmCancel = useRef<HTMLButtonElement>(null)
  const deleteTrigger = useRef<HTMLButtonElement | null>(null)
  const locked = disabled || busy
  // Arrow-key navigation also dispatches a click. Keep the selector open until
  // the user commits with a pointer, Enter or Space.
  const commit = onCommit && {
    onClick: (event: MouseEvent<HTMLInputElement>) => { if (event.detail) onCommit() },
    onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.currentTarget.click()
      onCommit()
    },
  }
  useEffect(() => {
    if (pending) confirmCancel.current?.focus()
  }, [pending])
  const selectedId = followingProject ? projectDefault : value
  const selectedIndex = cards.findIndex(card => card.id === selectedId)
  const defaultTitle = flowLabel('项目默认 · ') + (cards.find(card => card.id === projectDefault)?.name || flowLabel('先前选择的 Skill 不可用'))
  // A dossier choice is saved immediately. Disabling the group during that save
  // clears native radio focus. Restore it only if the user hasn't moved on.
  useLayoutEffect(() => {
    if (locked || !loaded) return
    const input = keyboardChoice.current
    keyboardChoice.current = null
    if (input?.isConnected && input.checked && input.ownerDocument.activeElement === input.ownerDocument.body) {
      input.focus({ preventScroll: true })
    }
  }, [locked, loaded, selectedId])
  useLayoutEffect(() => {
    const list = choices.current
    const row = list?.children[selectedIndex]
    const host = list?.ownerDocument.defaultView
    if (!list || !row || !host) return
    const reveal = () => {
      if (list.querySelector('.writing-skill-confirm')) return
      const bounds = list.getBoundingClientRect()
      const current = row.getBoundingClientRect()
      if (current.top < bounds.top || current.height > bounds.height) list.scrollTop += current.top - bounds.top
      else if (current.bottom > bounds.bottom) list.scrollTop += current.bottom - bounds.bottom
    }
    reveal()
    // The parent dialog is still closed on mount. It can also shrink on resize or directory expansion.
    const observer = new host.ResizeObserver(reveal)
    observer.observe(list)
    return () => observer.disconnect()
  }, [selectedId, selectedIndex])
  return <fieldset className="writing-skill-cards" aria-label={label}>
    <div className="writing-source-heading">
      <strong>{onCommit ? flowLabel('写词方式') : flowLabel('本次提示词来源')}</strong>
      {onFollowProject && (resetToDefault ? <button type="button" className="writing-source-follow" title={defaultTitle}
        disabled={locked || !loaded || value === projectDefault} onClick={() => { onFollowProject(); onCommit?.() }}>
        <IconLink size={13} aria-hidden="true" />{flowLabel('恢复项目默认')}
      </button> : <label className="writing-source-follow" title={defaultTitle}>
        <input type="radio" {...commit} name={group} aria-label={flowLabel('跟随项目')} checked={followingProject} disabled={locked || !loaded}
          onChange={() => { setPending(undefined); onFollowProject() }} />
        <IconLink size={13} aria-hidden="true" />{followingProject ? flowLabel('已跟随项目') : flowLabel('恢复项目默认')}
      </label>)}
    </div>
    <div className="writing-skill-choices" ref={choices}>
      {cards.map((card, index) => {
        const Icon = card.icon
        const selected = value === card.id
        const inherits = followingProject && card.id === projectDefault
        return <div key={card.id} data-skill-id={card.id} className="writing-skill-row" data-selected={selected || inherits || undefined}>
          <label className="writing-skill-card" title={[card.name, card.description].filter(Boolean).join(' · ')}>
            <input type="radio" {...commit} aria-label={card.ariaLabel ?? card.name} aria-describedby={group + '-source-' + index} name={group} checked={selected} disabled={locked || !loaded}
              onChange={event => {
                if (onCommit && event.currentTarget.matches(':focus-visible')) keyboardChoice.current = event.currentTarget
                setPending(undefined)
                onSelect(card.id)
              }} />
            <span className="writing-skill-symbol"><Icon size={18} stroke={1.65} aria-hidden="true" /></span>
            <span className="writing-skill-identity"><strong>{card.name}</strong>
              <small id={group + '-source-' + index} title={card.source}>
                {card.hasPrompt !== undefined && <><PromptReadiness saved={card.hasPrompt} /> · </>}
                {card.id === projectDefault && flowLabel('项目默认 · ')}{!card.builtIn && 'Skill · '}{card.source}
              </small>
            </span>
            {!resetToDefault && (selected || inherits) && <IconCheck className="writing-skill-check" size={16} aria-label={flowLabel('本批使用')} />}
          </label>
          {!card.builtIn && <button className="writing-skill-delete" type="button" title={flowLabel('删除 ') + card.name} aria-label={flowLabel('删除 ') + card.name}
            disabled={locked} aria-expanded={pending === card.id}
            onClick={event => { deleteTrigger.current = event.currentTarget; setPending(pending === card.id ? undefined : card.id) }}><IconTrash size={15} aria-hidden="true" /></button>}
          {pending === card.id && <div className="writing-skill-confirm" role="group" aria-label={flowLabel('确认删除 ') + card.name}>
            <p>{card.shared ? flowLabel('将「') + card.name + flowLabel('」移出写词列表？') : flowLabel('将「') + card.name + flowLabel('」移入写词目录的回收文件夹？')}
              {card.id === projectDefault && flowLabel(' 本项目将清除这项默认设置。')}</p>
            <div><button type="button" ref={confirmCancel} disabled={busy} onClick={() => { setPending(undefined); deleteTrigger.current?.focus() }}>{flowLabel('取消')}</button>
              <button type="button" className="writing-skill-confirm-delete" disabled={locked} onClick={async () => {
                if (await onRemove(card.id)) setPending(undefined)
              }}>{flowLabel('确认删除')}</button></div>
          </div>}
        </div>
      })}
    </div>
    <div className="writing-skill-add">
      <button type="button" aria-label={flowLabel('添加 Skill 文件')} title={flowLabel('添加 Markdown、.skill 或压缩包')} disabled={locked}
        onClick={() => { setPending(undefined); onAdd('file') }}><IconFilePlus size={15} aria-hidden="true" />{flowLabel('添加文件 / 压缩包')}</button>
      <button type="button" aria-label={flowLabel('添加 Skill 文件夹')} disabled={locked}
        onClick={() => { setPending(undefined); onAdd('directory') }}><IconFolderPlus size={15} aria-hidden="true" />{flowLabel('添加文件夹')}</button>
    </div>
    {missing && loaded && <small role="alert">{flowLabel('所选写词 Skill 已不可用，请重新选择。')}</small>}
    {directory}
    {error && <small role="alert">{error}</small>}
  </fieldset>
}
