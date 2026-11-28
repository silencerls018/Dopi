import React from 'react'
import { IconPlus, IconTrash, IconX } from '@tabler/icons-react'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'

export function CanvasSelectedSkill({ skills, skillId, disabled, onSkillChange }: {
  skills: NativeCanvasSkill[]; skillId: string; disabled: boolean; onSkillChange: (id: string) => void
}): JSX.Element | null {
  const skill = skills.find(row => row.id === skillId)
  return skillId ? <div className="canvas-assistant__skill-chips" aria-label="已选择的 Skill">
    <span title={`${skill?.description || '此 Skill 已不可用'} · 仅用于下一条消息`}><span>{skill?.name || '不可用的 Skill'}</span>
      <button type="button" aria-label={`移除 Skill ${skill?.name || skillId}`} disabled={disabled} onClick={() => onSkillChange('')}><IconX size={11} /></button></span>
  </div> : null
}

export function CanvasSkillPicker({ skills, skillId, disabled, filesDisabled = disabled, onSkillChange, onAddFiles, onFocusInput, onDeleteSkill }: {
  skills: NativeCanvasSkill[]; skillId: string; disabled: boolean
  onSkillChange: (id: string) => void
  onAddFiles: () => void; onFocusInput: () => void
  onDeleteSkill?: (id: string) => void
  filesDisabled?: boolean
}): JSX.Element {
  const [menu, setMenu] = React.useState<'skills' | null>(null)
  const ref = React.useRef<HTMLDivElement>(null)
  const radioName = React.useId()
  React.useEffect(() => { if (disabled) setMenu(null) }, [disabled])
  React.useEffect(() => {
    if (!menu) return
    const dismiss = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setMenu(null) }
    window.addEventListener('pointerdown', dismiss)
    return () => window.removeEventListener('pointerdown', dismiss)
  }, [menu])
  const choose = (id: string) => { onSkillChange(skillId === id ? '' : id); setMenu(null); onFocusInput() }
  return <div ref={ref} className="canvas-assistant__skill-picker" onKeyDown={event => { if (event.key === 'Escape') setMenu(null) }}
    onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget as Node)) setMenu(null) }}>
    <button type="button" aria-label="添加文件" title="添加文件，包括图片、文档和压缩包" disabled={filesDisabled} onClick={() => { setMenu(null); onAddFiles() }}><IconPlus size={15} /></button>
    <button type="button" aria-label="Skill" title={skills.find(row => row.id === skillId)?.name || '选择下一条消息的 Skill'} aria-expanded={menu === 'skills'} disabled={disabled} onClick={() => setMenu(menu === 'skills' ? null : 'skills')}>Skill{skillId ? ' · 1' : ''}</button>
    {menu === 'skills' ? <div className="canvas-assistant__skill-menu" role="dialog" aria-label="选择 Skill">
      <div className="canvas-assistant__skill-heading"><strong>下一条消息的 Skill</strong><button type="button" aria-label="关闭 Skill 列表" onClick={() => setMenu(null)}><IconX size={14} /></button></div>
      <p>一次选择一个，发送后自动取消。</p>
      {!skills.length ? <p>点击加号上传 Skill 文件，然后告诉助手“安装这个 Skill”。</p> : skills.map(skill => <div key={skill.id} className="canvas-assistant__skill-option"><label>
        <input type="radio" name={radioName} checked={skillId === skill.id} onClick={() => choose(skill.id)} onChange={() => {}} disabled={disabled} />
        <span className="canvas-assistant__skill-copy"><span className="canvas-assistant__skill-title-row"><strong className="canvas-assistant__skill-title" title={skill.name}>{skill.name}</strong><small>{skill.source === 'builtin' ? '预设' : '我的 Skill'}{skill.hasScripts ? ' · 含脚本' : ''}</small></span><span className="canvas-assistant__skill-description" title={skill.description}>{skill.description || '暂无说明'}</span></span>
      </label>{skill.source === 'user' && onDeleteSkill ? <button type="button" className="canvas-assistant__skill-delete" aria-label={`删除 Skill ${skill.name}`} title="从我的 Skill 中删除，保留源文件和历史记录" disabled={disabled} onClick={() => onDeleteSkill(skill.id)}><IconTrash size={13} /></button> : null}</div>)}
    </div> : null}
  </div>
}
