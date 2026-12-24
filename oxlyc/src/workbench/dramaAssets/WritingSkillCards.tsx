import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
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
}
export function WritingSkillCards({ label, value, cards, onSelect, onCommit, onAdd, onRemove, projectDefault, onFollowProject,
  followingProject, loaded, disabled, busy, missing, directory, error }: {
  label: string; value: string; cards: WritingSkillCard[]
  onSelect: (id: string) => void; onAdd: (kind: 'file' | 'directory') => void
  onCommit?: () => void
  onRemove: (id: string) => Promise<boolean>; projectDefault?: string; onFollowProject?: () => void
  followingProject: boolean; loaded: boolean; disabled?: boolean; busy: boolean; missing: boolean
  directory: ReactNode; error: string
}) {
  const group = useId()
  const [pending, setPending] = useState<string>()
  const choices = useRef<HTMLDivElement>(null)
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
  useEffect(() => {
    const list = choices.current
    const row = list?.children[selectedIndex]
    if (!list || !row) return
    const bounds = list.getBoundingClientRect()
    const current = row.getBoundingClientRect()
    if (current.bottom > bounds.bottom) list.scrollTop += current.bottom - bounds.bottom
    else if (current.top < bounds.top) list.scrollTop -= bounds.top - current.top
  }, [selectedId, selectedIndex])
  return <fieldset className="writing-skill-cards" aria-label={label}>
    <div className="writing-source-heading">
      <strong>{onCommit ? '写词方式' : '本次提示词来源'}</strong>
      {onFollowProject && <label className="writing-source-follow" title={'项目默认 · ' + (cards.find(card => card.id === projectDefault)?.name || '先前选择的 Skill 不可用')}>
        <input type="radio" {...commit} name={group} aria-label="跟随项目" checked={followingProject} disabled={locked || !loaded}
          onChange={() => { setPending(undefined); onFollowProject() }} />
        <IconLink size={13} aria-hidden="true" />{followingProject ? '已跟随项目' : '恢复项目默认'}
      </label>}
    </div>
    <div className="writing-skill-choices" ref={choices}>
      {cards.map((card, index) => {
        const Icon = card.icon
        const selected = value === card.id
        const inherits = followingProject && card.id === projectDefault
        return <div key={card.id} data-skill-id={card.id} className="writing-skill-row" data-selected={selected || inherits || undefined}>
          <label className="writing-skill-card" title={[card.name, card.description].filter(Boolean).join(' · ')}>
            <input type="radio" {...commit} aria-label={card.ariaLabel ?? card.name} aria-describedby={group + '-source-' + index} name={group} checked={selected} disabled={locked || !loaded}
              onChange={() => { setPending(undefined); onSelect(card.id) }} />
            <span className="writing-skill-symbol"><Icon size={18} stroke={1.65} aria-hidden="true" /></span>
            <span className="writing-skill-identity"><strong>{card.name}</strong>
              <small id={group + '-source-' + index} title={card.source}>{card.id === projectDefault && '项目默认 · '}{!card.builtIn && 'Skill · '}{card.source}</small>
            </span>
            {(selected || inherits) && <IconCheck className="writing-skill-check" size={16} aria-label="本批使用" />}
          </label>
          {!card.builtIn && <button className="writing-skill-delete" type="button" title={'删除 ' + card.name} aria-label={'删除 ' + card.name}
            disabled={locked} aria-expanded={pending === card.id}
            onClick={event => { deleteTrigger.current = event.currentTarget; setPending(pending === card.id ? undefined : card.id) }}><IconTrash size={15} aria-hidden="true" /></button>}
          {pending === card.id && <div className="writing-skill-confirm" role="group" aria-label={'确认删除 ' + card.name}>
            <p>{card.shared ? '将「' + card.name + '」移出写词列表？' : '将「' + card.name + '」移入写词目录的回收文件夹？'}
              {card.id === projectDefault && ' 本项目将清除这项默认设置。'}</p>
            <div><button type="button" ref={confirmCancel} disabled={busy} onClick={() => { setPending(undefined); deleteTrigger.current?.focus() }}>取消</button>
              <button type="button" className="writing-skill-confirm-delete" disabled={locked} onClick={async () => {
                if (await onRemove(card.id)) setPending(undefined)
              }}>确认删除</button></div>
          </div>}
        </div>
      })}
    </div>
    <div className="writing-skill-add">
      <button type="button" aria-label="添加 Skill 文件" title="添加 Markdown、.skill 或压缩包" disabled={locked}
        onClick={() => { setPending(undefined); onAdd('file') }}><IconFilePlus size={15} aria-hidden="true" />添加文件 / 压缩包</button>
      <button type="button" aria-label="添加 Skill 文件夹" disabled={locked}
        onClick={() => { setPending(undefined); onAdd('directory') }}><IconFolderPlus size={15} aria-hidden="true" />添加文件夹</button>
    </div>
    {missing && loaded && <small role="alert">所选写词 Skill 已不可用，请重新选择。</small>}
    {directory}
    {error && <small role="alert">{error}</small>}
  </fieldset>
}
