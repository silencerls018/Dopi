import React from 'react'
import { IconCheck, IconCode, IconFileText, IconPencil, IconPlus, IconPuzzle, IconSearch, IconTrash, IconX } from '@tabler/icons-react'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'
import { canvasSkillName } from '../agent/messageWritingSkill'
import { CanvasSkillNameEditor } from './CanvasSkillNameEditor'
import '../styles/canvasSkillPicker.css'

type SkillProps = {
  skills: NativeCanvasSkill[]
  skillId: string
  disabled: boolean
  onSkillChange: (id: string) => void
}

type PickerProps = SkillProps & {
  onAddFiles: () => void
  onFocusInput: () => void
  onRenameSkill: (id: string, displayName: string) => Promise<void>
  onDeleteSkill?: (id: string) => void
  filesDisabled?: boolean
}

// Number duplicate imports before filtering. Only the original id is sent to the assistant.
function skillLabels(skills: NativeCanvasSkill[]) {
  const totals = new Map<string, number>()
  const positions = new Map<string, number>()
  for (const skill of skills) {
    const title = canvasSkillName(skill)
    totals.set(title, (totals.get(title) ?? 0) + 1)
  }
  return skills.map(skill => {
    const title = canvasSkillName(skill)
    const number = totals.get(title) === 1 ? 0 : (positions.get(title) ?? 0) + 1
    positions.set(title, number)
    return { ...skill, title, number, label: number ? `${title} · #${number}` : title }
  })
}

export function CanvasSelectedSkill({ skills, skillId, disabled, onSkillChange }: SkillProps): JSX.Element | null {
  const skill = React.useMemo(() => skillId ? skillLabels(skills).find(row => row.id === skillId) : undefined, [skills, skillId])
  if (!skillId) return null
  const label = skill?.label
  return <div className="canvas-assistant__skill-chips" aria-label="已选择的 Skill">
    <span title={`${label || '此 Skill 已不可用'} · 仅用于下一条消息\n${skill?.description || ''}`}>
      <span>{label || '不可用的 Skill'}</span>
      <button type="button" aria-label={`移除 Skill ${label || skillId}`} disabled={disabled} onClick={() => onSkillChange('')}>
        <IconX size={13} aria-hidden="true" />
      </button>
    </span>
  </div>
}

export function SkillMenu({ skills, skillId, onSkillChange, onDeleteSkill, onRenameSkill, close, id, storyboard }: Pick<PickerProps, 'skills' | 'skillId' | 'onSkillChange' | 'onDeleteSkill'> & {
  onRenameSkill?: PickerProps['onRenameSkill']
  storyboard?: { upload: (kind: 'file' | 'directory') => void; importing: boolean; error?: string }
  close: () => void
  id: string
}) {
  const [query, setQuery] = React.useState('')
  const [resultHeight, setResultHeight] = React.useState<number>()
  const search = React.useRef<HTMLInputElement>(null)
  const list = React.useRef<HTMLDivElement>(null)
  const [editingId, setEditingId] = React.useState('')
  const editing = skills.find(row => row.id === editingId)
  const reveal = React.useRef(skillId)
  const items = React.useMemo(() => skillLabels(skills), [skills])
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = items.filter(skill => {
    if (!terms.length) return true
    const text = [skill.label, skill.name, skill.description, skill.hasScripts ? '含脚本' : ''].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
  const groups = [
    { title: '预设', rows: matches.filter(skill => skill.source === 'builtin') },
    { title: '我的 Skill', rows: matches.filter(skill => skill.source === 'user') },
  ]
  const firstMatch = terms.length ? groups.find(group => group.rows.length)?.rows[0]?.id : undefined

  React.useLayoutEffect(() => {
    if (editing) return
    search.current?.focus({ preventScroll: true })
    if (reveal.current) {
      const radios = list.current?.querySelectorAll<HTMLInputElement>('input[type=radio]') ?? []
      const target = Array.from(radios).find(radio => radio.value === reveal.current)
      target?.closest('label')?.scrollIntoView({ block: 'center' })
    }
  }, [editing])

  const changeQuery = (text: string) => {
    // Keep the search box still while the list above the composer shrinks.
    if (text && !query) setResultHeight(list.current?.clientHeight)
    setQuery(text)
    if (list.current) list.current.scrollTop = 0
  }
  if (editing && onRenameSkill) return <div className="canvas-assistant__skill-menu" id={id} role="dialog" aria-label="重命名 Skill" data-canvas-wheel-lock="true">
    <CanvasSkillNameEditor skill={editing} skills={skills} save={onRenameSkill} finish={saved => {
      reveal.current = editing.id
      if (saved) changeQuery('')
      setEditingId('')
    }} />
  </div>

  const keyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      close()
      return
    }
    const target = event.target as HTMLElement
    const radio = target instanceof HTMLInputElement && target.type === 'radio'
    if (!radio && target !== search.current) return
    if (event.key === 'Enter') {
      // This search lives inside the chat form. Enter must never submit its draft.
      event.preventDefault()
      const choice = radio ? target.value : firstMatch
      if (choice && !event.repeat) onSkillChange(choice)
      return
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key) && !(radio && ['ArrowLeft', 'ArrowRight'].includes(event.key))) return
    event.preventDefault()
    const options = Array.from(list.current?.querySelectorAll<HTMLInputElement>('input[type=radio]') ?? [])
    const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : -1
    const index = radio ? options.indexOf(target) + step : step === 1 ? 0 : options.length - 1
    const next = options[index] ?? search.current
    next?.focus({ preventScroll: true })
    if (options[index]) next?.closest('label')?.scrollIntoView({ block: 'nearest' })
  }

  return <div className="canvas-assistant__skill-menu" id={id} role="dialog" aria-label={storyboard ? '选择分镜 Skill' : '选择 Skill'}
    data-canvas-wheel-lock="true" onKeyDown={keyDown}>
    <div className="canvas-assistant__skill-search">
      <IconSearch size={16} aria-hidden="true" />
      <input ref={search} type="search" aria-label="搜索 Skill" placeholder={storyboard ? '选择分镜 Skill，选中后直接发送' : '搜索 Skill 名称或说明'} value={query}
        autoComplete="off" onChange={event => changeQuery(event.target.value)} />
      <button type="button" aria-label="关闭 Skill 列表" title="关闭 (Esc)" onClick={close}>Esc</button>
    </div>
    <div className="canvas-assistant__skill-results" ref={list} style={{ height: query ? resultHeight : undefined }}>
      {groups.map(({ title, rows }) => rows.length ? <section key={title} aria-label={title}>
        <h3>{title}<span>{rows.length}</span></h3>
        {rows.map(skill => {
          const name = skill.label
          const originalMatch = skill.displayName && terms.some(term => skill.name.toLowerCase().includes(term) && !name.toLowerCase().includes(term))
          const selected = skillId === skill.id
          const Icon = skill.hasScripts ? IconCode : IconFileText
          return <div className="canvas-assistant__skill-option" key={skill.id}
            data-selected={selected || undefined} data-match={skill.id === firstMatch || undefined}>
            <label>
              <span className="canvas-assistant__skill-mark" data-script={skill.hasScripts || undefined}
                title={skill.hasScripts ? '含脚本' : undefined}>
                <input type="radio" name={id} value={skill.id} checked={selected} readOnly
                  aria-label={name} aria-describedby={`${id}-${skill.id}`} onClick={() => onSkillChange(skill.id)} />
                {selected ? <IconCheck size={16} stroke={2.4} aria-hidden="true" /> : <Icon size={16} stroke={1.7} aria-hidden="true" />}
              </span>
              <span className="canvas-assistant__skill-copy">
                <span className="canvas-assistant__skill-title-row">
                  <strong className="canvas-assistant__skill-title" title={skill.displayName ? `${name}\n原名 ${skill.name}` : name}>{skill.title}</strong>
                  {!!skill.number && <span className="canvas-assistant__skill-number" title="同名 Skill 的列表编号">#{skill.number}</span>}
                </span>
                <span className="canvas-assistant__skill-description" id={`${id}-${skill.id}`} title={skill.description}>
                  {skill.hasScripts && <span className="canvas-assistant__skill-script">含脚本</span>}
                  {originalMatch ? `原名 ${skill.name}` : skill.description || '暂无说明'}
                </span>
              </span>
            </label>
            {skill.source === 'user' && onRenameSkill && <div className="canvas-assistant__skill-actions">
              <button type="button" aria-label={`重命名 Skill ${name}`} title="重命名" onClick={() => setEditingId(skill.id)}>
                <IconPencil size={14} aria-hidden="true" />
              </button>
              {onDeleteSkill && <button type="button" className="canvas-assistant__skill-delete"
                aria-label={`删除 Skill ${name}`} title={`删除「${name}」，保留源文件和历史记录`} onClick={() => onDeleteSkill(skill.id)}>
                <IconTrash size={14} aria-hidden="true" />
              </button>}
            </div>}
          </div>
        })}
      </section> : null)}
      {!matches.length && <div className="canvas-assistant__skill-empty" role="status">
        {skills.length ? <><strong>没找到匹配的 Skill</strong>
          <button type="button" onClick={() => { changeQuery(''); search.current?.focus() }}>清空搜索</button></>
          : <><strong>还没有 Skill</strong><span>{storyboard ? '上传分镜 Skill 后，在这里选择它。' : '点击加号上传文件，再告诉助手“安装这个 Skill”。'}</span></>}
      </div>}
    </div>
    {storyboard ? <>
      {storyboard.error && <div role="alert" className="canvas-assistant__native-error">{storyboard.error}</div>}
      <div className="canvas-assistant__skill-upload">
        <button type="button" disabled={storyboard.importing} onClick={() => { changeQuery(''); storyboard.upload('file') }}>
          <IconPlus size={14} />{storyboard.importing ? '正在导入…' : '上传 Skill'}</button>
        <button type="button" disabled={storyboard.importing} onClick={() => { changeQuery(''); storyboard.upload('directory') }}>选择文件夹</button>
      </div>
    </> : skills.length > 0 && <div className="canvas-assistant__skill-hint">仅用于下一条消息，发送后自动取消</div>}
  </div>
}

export function CanvasSkillPicker({ skills, skillId, disabled, filesDisabled = disabled, onSkillChange, onAddFiles, onFocusInput, onDeleteSkill, onRenameSkill }: PickerProps): JSX.Element {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const id = React.useId()
  React.useEffect(() => { if (disabled) setOpen(false) }, [disabled])
  React.useEffect(() => {
    if (!open) return
    const dismiss = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false) }
    window.addEventListener('pointerdown', dismiss, true)
    return () => window.removeEventListener('pointerdown', dismiss, true)
  }, [open])
  const close = () => { setOpen(false); trigger.current?.focus({ preventScroll: true }) }
  const choose = (next: string) => { onSkillChange(skillId === next ? '' : next); setOpen(false); onFocusInput() }
  return <div ref={ref} className="canvas-assistant__skill-picker"
    onKeyDown={event => { if (open && event.key === 'Escape') { event.stopPropagation(); close() } }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setOpen(false) }}>
    <button type="button" aria-label="添加文件" title="添加文件，包括图片、文档和压缩包" disabled={filesDisabled}
      onClick={() => { setOpen(false); onAddFiles() }}><IconPlus size={18} stroke={1.8} aria-hidden="true" /></button>
    <button ref={trigger} type="button" aria-label="Skill" title={skillId ? '更换或取消已选 Skill' : '选择下一条消息的 Skill'}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      data-selected={!!skillId} disabled={disabled} onClick={() => setOpen(value => !value)}>
      <IconPuzzle className="canvas-assistant__skill-icon" size={17} aria-hidden="true" />
      <span>Skill{skillId ? ' · 1' : ''}</span>
    </button>
    {open && !disabled && <SkillMenu id={id} skills={skills} skillId={skillId} onSkillChange={choose} onDeleteSkill={onDeleteSkill} onRenameSkill={onRenameSkill} close={close} />}
  </div>
}
