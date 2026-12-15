import React from 'react'
import { IconArrowBackUp, IconPencil } from '@tabler/icons-react'
import type { NativeCanvasSkill } from '../agent/nativeCanvasClient'

export function CanvasSkillNameEditor({ skill, skills, save, finish }: {
  skill: NativeCanvasSkill
  skills: NativeCanvasSkill[]
  save: (id: string, displayName: string) => Promise<void>
  finish: (saved: boolean) => void
}) {
  const [name, setName] = React.useState(skill.displayName || skill.name)
  const [saving, setSaving] = React.useState(false)
  const [error, setError] = React.useState('')
  const input = React.useRef<HTMLInputElement>(null)
  const trimmed = name.trim()
  const duplicate = skills.some(other => other.id !== skill.id && (other.displayName === trimmed || other.name === trimmed))
  React.useLayoutEffect(() => { input.current?.select() }, [])
  const submit = async (value: string) => {
    if (saving) return
    setSaving(true)
    setError('')
    try {
      await save(skill.id, value === skill.name ? '' : value)
      finish(true)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '保存失败，请重试')
      setSaving(false)
    }
  }
  return <div className="canvas-assistant__skill-editor" onKeyDown={event => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing || event.keyCode === 229) return
    if (event.key === 'Escape') {
      event.preventDefault()
      if (!saving) finish(false)
    } else if (event.key === 'Enter' && event.target === input.current) {
      event.preventDefault()
      if (trimmed && !event.repeat) void submit(trimmed)
    }
  }}>
    <h3><IconPencil size={16} aria-hidden="true" />重命名 Skill</h3>
    <label>自定义名称
      <input ref={input} value={name} maxLength={120} autoComplete="off" readOnly={saving}
        placeholder="输入方便记忆的名字" onChange={event => { setName(event.target.value); setError('') }} />
    </label>
    <p>原名 {skill.name}</p>
    {duplicate && <p>已有同名 Skill。可以保存，使用时请从列表中选择。</p>}
    {error && <p role="alert">{error}</p>}
    <div>
      {skill.displayName && <button type="button" disabled={saving} onClick={() => void submit('')}>
        <IconArrowBackUp size={14} aria-hidden="true" />恢复原名
      </button>}
      <button type="button" disabled={saving} onClick={() => finish(false)}>取消</button>
      <button type="button" disabled={saving || !trimmed} onClick={() => void submit(trimmed)}>{saving ? '保存中…' : '保存'}</button>
    </div>
  </div>
}
