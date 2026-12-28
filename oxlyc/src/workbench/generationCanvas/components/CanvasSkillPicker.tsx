import { chatText } from '../../../../electron/shared/canvasChatCopy'
import React from 'react'
import { IconArrowLeft, IconFilePlus, IconFolderPlus, IconPlus, IconPuzzle, IconSearch, IconStarFilled, IconX } from '@tabler/icons-react'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'
import { canvasSkillName } from '../agent/messageWritingSkill'
import { CanvasSkillNameEditor } from './CanvasSkillNameEditor'
import { CanvasSkillOption } from './CanvasSkillOption'
import { placeCanvasSkillMenu } from './canvasSkillPlacement'
import { useCanvasSkillFavorites } from './canvasSkillFavorites'
import { getDesktopBridge } from '../../../desktop/bridge'
import '../styles/canvasSkillPicker.css'

type SkillProps = {
  skills: NativeCanvasSkill[]
  skillId: string
  disabled: boolean
  onSkillChange: (id: string) => void
}

export type SkillImporter = {
  importSkill: (kind: 'file' | 'directory') => Promise<NativeCanvasSkill | null>
  importing: boolean
  importError: string
}

type PickerProps = SkillProps & {
  importer?: SkillImporter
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

export function CanvasSelectedSkill({ skills, skillId, disabled, onSkillChange }: SkillProps): React.JSX.Element | null {
  const skill = React.useMemo(() => skillId ? skillLabels(skills).find(row => row.id === skillId) : undefined, [skills, skillId])
  if (!skillId) return null
  const label = skill?.label
  return <div className="canvas-assistant__skill-chips" aria-label={chatText('已选择的 Skill', 'Selected skill')}>
    <span title={chatText('{1} · 仅用于下一条消息\n{2}', '{1} · Next message only\n{2}', label || chatText('此 Skill 已不可用', 'This skill is unavailable'), skill?.description || '')}>
      {skill && <small>{chatText('仅本条', 'Next only')}</small>}
      <span>{label || chatText('不可用的 Skill', 'Unavailable skill')}</span>
      <button type="button" aria-label={chatText('移除 Skill {1}', 'Remove skill {1}', label || skillId)} disabled={disabled} onClick={() => onSkillChange('')}>
        <IconX size={13} aria-hidden="true" />
      </button>
    </span>
  </div>
}

export function SkillMenu({ skills, skillId, onSkillChange, onDeleteSkill, onRenameSkill, close, id, storyboard, importer }: Pick<PickerProps, 'importer' | 'skills' | 'skillId' | 'onSkillChange' | 'onDeleteSkill'> & {
  onRenameSkill?: PickerProps['onRenameSkill']
  storyboard?: { upload: (kind: 'file' | 'directory') => void; importing: boolean; error?: string }
  close: () => void
  id: string
}) {
  const [query, setQuery] = React.useState('')
  const [searching, setSearching] = React.useState(false)
  const { favorites, pinned, toggle } = useCanvasSkillFavorites()
  const [onlyFavorites, setOnlyFavorites] = React.useState(false)
  const [expandedId, setExpandedId] = React.useState('')
  const [showImport, setShowImport] = React.useState(false)
  const [importedId, setImportedId] = React.useState('')
  const [resultHeight, setResultHeight] = React.useState<number>()
  const search = React.useRef<HTMLInputElement>(null)
  const list = React.useRef<HTMLDivElement>(null)
  const [editingId, setEditingId] = React.useState('')
  const editing = skills.find(row => row.id === editingId)
  const reveal = React.useRef(skillId)
  const items = React.useMemo(() => skillLabels(skills), [skills])
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const favoritesCount = items.filter(skill => favorites.has(skill.id)).length
  const filterActive = onlyFavorites && favoritesCount > 0
  const matches = items.filter(skill => {
    if (filterActive && !favorites.has(skill.id)) return false
    if (!terms.length) return true
    const text = [skill.label, skill.name, skill.description, skill.hasScripts ? chatText('含脚本', 'Includes scripts') : ''].join(' ').toLowerCase()
    return terms.every(term => text.includes(term))
  })
  // Do not reorder rows while the pointer is on a star. Apply the new order on the next open.
  const ordered = [...matches.filter(row => pinned.has(row.id)), ...matches.filter(row => !pinned.has(row.id))]
  const groups = [
    { title: chatText('我的 Skill', 'My skills'), rows: ordered.filter(skill => skill.source === 'user') },
    { title: chatText('预设', 'Presets'), rows: ordered.filter(skill => skill.source === 'builtin') },
  ].filter(group => group.rows.length)
  const firstMatch = terms.length ? groups[0]?.rows[0]?.id : undefined

  const compact = skills.length <= 3 && !storyboard && !searching &&
    skills.every(skill => skill.source === skills[0].source)
  const focusMenu = () => (search.current ?? list.current)?.focus({ preventScroll: true })

  React.useLayoutEffect(() => {
    if (editing) return
    focusMenu()
    if (reveal.current) {
      const radios = list.current?.querySelectorAll<HTMLInputElement>('input[type=radio]') ?? []
      const target = Array.from(radios).find(radio => radio.value === reveal.current)
      target?.closest('label')?.scrollIntoView({ block: 'center' })
    }
  }, [editing, importedId, compact])

  const changeQuery = (text: string) => {
    // Keep the search box still while the list above the composer shrinks.
    if (text && !query && !filterActive && !compact) setResultHeight(list.current?.clientHeight)
    setExpandedId('')
    setQuery(text)
    if (list.current) list.current.scrollTop = 0
  }
  const importFrom = async (kind: 'file' | 'directory') => {
    if (!importer || importer.importing) return
    const skill = await importer.importSkill(kind)
    if (!skill) {
      focusMenu()
      return
    }
    changeQuery('')
    setSearching(false)
    setOnlyFavorites(false)
    setShowImport(false)
    reveal.current = skill.id
    setImportedId(skill.id)
  }
  if (editing && onRenameSkill) return <div ref={placeCanvasSkillMenu} className="canvas-assistant__skill-menu" id={id} role="dialog" aria-label={chatText('重命名 Skill', 'Rename skill')} data-canvas-wheel-lock="true">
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
      if (showImport) {
        setShowImport(false)
        focusMenu()
      } else close()
      return
    }
    const target = event.target as HTMLElement
    const radio = target instanceof HTMLInputElement && target.type === 'radio'
    if (!radio && target !== search.current && target !== list.current) return
    if (target === list.current && skills.length && compact && event.key.length === 1 &&
        !event.metaKey && !event.altKey && !event.ctrlKey && event.key !== ' ') {
      event.preventDefault()
      setSearching(true)
      changeQuery(event.key)
      return
    }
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
    const next = options[index] ?? search.current ?? list.current
    next?.focus({ preventScroll: true })
    if (options[index]) next?.closest('label')?.scrollIntoView({ block: 'nearest' })
  }

  const filterLabel = filterActive ? chatText('显示全部', 'Show all') : chatText('只看收藏', 'Favorites only')
  const favoriteFilter = favoritesCount > 0 && <button type="button" className="canvas-assistant__skill-filter"
    aria-pressed={filterActive} aria-label={filterLabel} title={filterLabel}
    onClick={() => {
      if (!filterActive && !query && !compact) setResultHeight(list.current?.clientHeight)
      setOnlyFavorites(!filterActive)
      changeQuery(query)
      focusMenu()
    }}>
    <IconStarFilled size={12} aria-hidden="true" /><span>{filterLabel}</span>
  </button>
  const searchLabel = chatText('搜索 Skill', 'Search skills')
  const nextOnly = chatText('仅用于下一条消息', 'Next message only')
  const importChoices = importer && (showImport || !skills.length)
  const importButton = importer && <button type="button" className="canvas-assistant__skill-import"
    aria-label={chatText('导入 Skill', 'Import skill')} aria-expanded={showImport} onClick={() => setShowImport(!showImport)}>
    <IconPlus size={15} aria-hidden="true" />{chatText('导入', 'Import')}
  </button>
  return <div ref={placeCanvasSkillMenu} className="canvas-assistant__skill-menu" id={id} role="dialog" aria-label={storyboard ? chatText('选择分镜 Skill', 'Choose a storyboard skill') : chatText('选择 Skill', 'Choose skill')}
    data-canvas-wheel-lock="true" data-small-library={compact || undefined} onKeyDown={keyDown}>
    <div className="canvas-assistant__skill-search">
      {compact ? <>
        <h3>{groups[0]?.title || 'Skill'}{!!skills.length && <span title={nextOnly}>{chatText('仅本条', 'Next only')}</span>}</h3>
        {favoriteFilter}
        {!!skills.length && <button type="button" title={searchLabel} aria-label={searchLabel} onClick={() => setSearching(true)}>
          <IconSearch size={16} aria-hidden="true" />
        </button>}
        {!!skills.length && importButton}
      </> : <label>
        <IconSearch size={16} aria-hidden="true" />
        <input ref={search} type="search" aria-label={searchLabel}
          placeholder={chatText('搜索 Skill 名称或说明', 'Search by skill name or description')} value={query}
          autoComplete="off" onChange={event => changeQuery(event.target.value)} />
      </label>}
      <button type="button" aria-label={chatText('关闭 Skill 列表', 'Close skill list')} title={chatText('关闭 (Esc)', 'Close (Esc)')} onClick={close}><IconX size={17} aria-hidden="true" /></button>
    </div>
    {storyboard && <strong className="canvas-assistant__skill-send-note">{chatText('拆分镜 · 选中后立即发送', 'Storyboard · Selecting a skill sends immediately')}</strong>}
    <div className="canvas-assistant__skill-results" ref={list} tabIndex={-1} style={{ height: !compact && (query || filterActive) ? resultHeight : undefined }}>
      {groups.map(({ title, rows }, index) => <section key={title} aria-label={title}>
        {!compact && <h3>{title}<span>{rows.length}</span>{index === 0 && favoriteFilter}</h3>}
        {rows.map(skill => <CanvasSkillOption key={skill.id} skill={skill} groupId={id}
          selected={skillId === skill.id} match={skill.id === firstMatch} imported={skill.id === importedId}
          originalMatch={!!skill.displayName && terms.some(term => skill.name.toLowerCase().includes(term) && !skill.label.toLowerCase().includes(term))}
          favorite={favorites.has(skill.id)} expanded={expandedId === skill.id}
          onChoose={() => onSkillChange(skill.id)} onExpand={() => setExpandedId(expandedId === skill.id ? '' : skill.id)}
          onFavorite={() => {
            toggle(skill.id)
            if (filterActive) focusMenu()
            if (filterActive && favoritesCount === 1) setOnlyFavorites(false)
          }}
          onRename={skill.source === 'user' && onRenameSkill ? () => setEditingId(skill.id) : undefined}
          onDelete={skill.source === 'user' && onDeleteSkill ? () => onDeleteSkill(skill.id) : undefined}
        />)}
      </section>)}
      {!matches.length && <div className="canvas-assistant__skill-empty" role="status">
        {skills.length ? <><strong>{chatText('没找到匹配的 Skill', 'No matching skills')}</strong>
          {filterActive && <button type="button" onClick={() => { setOnlyFavorites(false); focusMenu() }}>{chatText('搜索全部 Skill', 'Search all skills')}</button>}
          <button type="button" onClick={() => { changeQuery(''); focusMenu() }}>{chatText('清空搜索', 'Clear search')}</button></>
          : <><strong>{chatText('还没有 Skill', 'No skills yet')}</strong><span>{importer ? chatText('导入文件或文件夹，添加你的第一套创作规则。', 'Import a file or folder to add your first skill.') : storyboard ? chatText('上传分镜 Skill 后，在这里选择它。', 'Upload a storyboard skill, then select it here.') : chatText('点击加号上传文件，再告诉助手“安装这个 Skill”。', 'Use + to upload files, then tell the assistant “Install this skill”.')}</span></>}
      </div>}
    </div>
    {storyboard ? <>
      {storyboard.error && <div role="alert" className="canvas-assistant__native-error">{storyboard.error}</div>}
      <div className="canvas-assistant__skill-upload">
        <button type="button" disabled={storyboard.importing} onClick={() => { setOnlyFavorites(false); changeQuery(''); storyboard.upload('file') }}>
          <IconPlus size={14} />{storyboard.importing ? chatText('正在导入…', 'Importing…') : chatText('上传 Skill', 'Upload skill')}</button>
        <button type="button" disabled={storyboard.importing} onClick={() => { setOnlyFavorites(false); changeQuery(''); storyboard.upload('directory') }}>{chatText('选择文件夹', 'Choose folder')}</button>
      </div>
    </> : <>
      {importer?.importError && <div role="alert" className="canvas-assistant__native-error">{importer.importError}</div>}
      {(!compact || importChoices) && <div className="canvas-assistant__skill-hint">
        {importChoices ? <>
          {!!skills.length && <button type="button" aria-label={chatText('返回 Skill 列表', 'Back to skills')}
            onClick={() => { setShowImport(false); focusMenu() }}><IconArrowLeft size={15} /></button>}
          <button type="button" disabled={importer.importing} onClick={() => void importFrom('file')}>
            <IconFilePlus size={15} />{chatText('文件或压缩包', 'File or ZIP')}</button>
          <button type="button" disabled={importer.importing} onClick={() => void importFrom('directory')}>
            <IconFolderPlus size={15} />{chatText('文件夹', 'Folder')}</button>
        </> : <>
          <span>{nextOnly}</span>
          {importButton}
        </>}
      </div>}
    </>}
  </div>
}

export function CanvasSkillPicker({ importer, skills, skillId, disabled, filesDisabled = disabled, onSkillChange, onAddFiles, onFocusInput, onDeleteSkill, onRenameSkill }: PickerProps): React.JSX.Element {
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
    <button type="button" aria-label={chatText('添加文件', 'Add files')} title={chatText('添加文件，包括图片、文档和压缩包', 'Add files, including images, documents and archives')} disabled={filesDisabled || importer?.importing}
      onClick={() => { setOpen(false); onAddFiles() }}><IconPlus size={18} stroke={1.8} aria-hidden="true" /></button>
    <button ref={trigger} type="button" aria-label="Skill" title={skillId ? chatText('更换或取消已选 Skill', 'Change or remove the selected skill') : chatText('选择下一条消息的 Skill', 'Choose a skill for the next message')}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined}
      data-selected={!!skillId} disabled={disabled || importer?.importing} onClick={() => setOpen(value => !value)}>
      <IconPuzzle className="canvas-assistant__skill-icon" size={17} aria-hidden="true" />
      <span>Skill</span>
    </button>
    {open && !disabled && <SkillMenu id={id} importer={getDesktopBridge()?.nativeCanvas?.importSkill ? importer : undefined}
      skills={skills} skillId={skillId} onSkillChange={choose} onDeleteSkill={onDeleteSkill} onRenameSkill={onRenameSkill} close={close} />}
  </div>
}
