import React from 'react'
import { IconCheck, IconCode, IconDots, IconFileText, IconPencil, IconPuzzle, IconStar, IconStarFilled, IconTrash } from '@tabler/icons-react'
import { chatText } from '../../../../electron/shared/canvasChatCopy'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'

type SkillOptionProps = {
  skill: NativeCanvasSkill & { title: string; label: string; number: number }
  groupId: string
  selected: boolean
  match: boolean
  imported: boolean
  originalMatch: boolean
  favorite: boolean
  expanded: boolean
  onChoose: () => void
  onExpand: () => void
  onFavorite: () => void
  onRename?: () => void
  onDelete?: () => void
}

export function CanvasSkillOption({ skill, groupId, selected, match, imported, originalMatch, favorite, expanded,
  onChoose, onExpand, onFavorite, onRename, onDelete }: SkillOptionProps) {
  const [confirm, setConfirm] = React.useState(false)
  const cancel = React.useRef<HTMLButtonElement>(null)
  const row = React.useRef<HTMLDivElement>(null)
  const more = React.useRef<HTMLButtonElement>(null)
  const name = skill.label
  const descriptionId = `${groupId}-${skill.id}`
  const Icon = skill.hasScripts ? IconCode : skill.source === 'user' ? IconPuzzle : IconFileText
  const favoriteLabel = favorite ? chatText('取消收藏 {1}', 'Unfavorite {1}', name) : chatText('收藏 {1}', 'Favorite {1}', name)
  const original = chatText('原名 {1}', 'Original name: {1}', skill.name)
  React.useLayoutEffect(() => {
    if (!expanded) { setConfirm(false); return }
    row.current?.scrollIntoView({ block: 'nearest' })
    if (confirm) cancel.current?.focus()
  }, [expanded, confirm])

  return <div className="canvas-assistant__skill-option" ref={row}
    data-selected={selected || undefined} data-match={match || undefined} data-expanded={expanded || undefined}
    onKeyDown={event => {
      if (event.key !== 'Escape' || !expanded) return
      event.stopPropagation()
      event.preventDefault()
      if (confirm) setConfirm(false)
      else onExpand()
      more.current?.focus({ preventScroll: true })
    }}>
    <label>
      <span className="canvas-assistant__skill-mark" data-script={skill.hasScripts || undefined}>
        <input type="radio" name={groupId} value={skill.id} checked={selected} readOnly
          aria-label={name} aria-describedby={descriptionId} onClick={onChoose} />
        {selected ? <IconCheck size={17} stroke={2.4} aria-hidden="true" /> : <Icon size={17} stroke={1.7} aria-hidden="true" />}
      </span>
      <span className="canvas-assistant__skill-copy">
        <span className="canvas-assistant__skill-title-row">
          <strong className="canvas-assistant__skill-title" title={skill.displayName ? name + '\n' + original : name}>{skill.title}</strong>
          {!!skill.number && <span className="canvas-assistant__skill-number" title={chatText('同名 Skill 的列表编号', 'List number for skills with the same name')}>#{skill.number}</span>}
        </span>
        {!expanded && <span className="canvas-assistant__skill-description" id={descriptionId} title={skill.description}>
          {imported && <span className="canvas-assistant__skill-script" role="status">{chatText('刚导入', 'Imported')}</span>}
          {skill.hasScripts && <span className="canvas-assistant__skill-script">{chatText('含脚本', 'Includes scripts')}</span>}
          {originalMatch ? original : skill.description || chatText('暂无说明', 'No description')}
        </span>}
      </span>
    </label>
    <div className="canvas-assistant__skill-actions">
      <button type="button" aria-label={favoriteLabel} aria-pressed={favorite} title={favoriteLabel} onClick={onFavorite}>
        {favorite ? <IconStarFilled size={16} aria-hidden="true" /> : <IconStar size={16} aria-hidden="true" />}
      </button>
      <button type="button" ref={more} aria-label={chatText('Skill 详情 {1}', 'Skill details for {1}', name)} aria-expanded={expanded}
        title={expanded ? chatText('收起详情', 'Hide details') : chatText('查看详情', 'Show details')} onClick={onExpand}>
        <IconDots size={17} aria-hidden="true" />
      </button>
    </div>
    {expanded && <div className="canvas-assistant__skill-details">
      <p id={descriptionId}>
        {skill.hasScripts && <span className="canvas-assistant__skill-script">{chatText('含脚本', 'Includes scripts')}</span>}
        {skill.description || chatText('暂无说明', 'No description')}
      </p>
      {skill.displayName && <p>{original}</p>}
      {confirm ? <>
        <p role="alert">{chatText('从技能库移除？源文件和历史记录会保留。', 'Remove from the library? Source files and history will be kept.')}</p>
        <button type="button" ref={cancel} onClick={() => { setConfirm(false); more.current?.focus() }}>{chatText('取消', 'Cancel')}</button>
        <button type="button" className="canvas-assistant__skill-delete" onClick={onDelete}>{chatText('确认删除', 'Confirm deletion')}</button>
      </> : <>
        {onRename && <button type="button" aria-label={chatText('重命名 Skill {1}', 'Rename skill {1}', name)} onClick={onRename}>
          <IconPencil size={14} aria-hidden="true" />{chatText('重命名', 'Rename')}
        </button>}
        {onDelete && <button type="button" className="canvas-assistant__skill-delete" aria-label={chatText('删除 Skill {1}', 'Delete skill {1}', name)} onClick={() => setConfirm(true)}>
          <IconTrash size={14} aria-hidden="true" />{chatText('删除', 'Delete')}
        </button>}
      </>}
    </div>}
  </div>
}
