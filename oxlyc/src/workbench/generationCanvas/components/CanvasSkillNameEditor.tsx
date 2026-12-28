import { chatText } from '../../../../electron/shared/canvasChatCopy'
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
      setError(failure instanceof Error ? failure.message : chatText('保存失败，请重试', 'Save failed. Try again.'))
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
    <h3><IconPencil size={16} aria-hidden="true" />{chatText('重命名 Skill', 'Rename skill')}</h3>
    <label>{chatText('自定义名称', 'Custom name')}<input ref={input} value={name} maxLength={120} autoComplete="off" readOnly={saving}
        placeholder={chatText('输入方便记忆的名字', 'Enter a memorable name')} onChange={event => { setName(event.target.value); setError('') }} />
    </label>
    <p>{chatText('原名 ', 'Original name: ')}{skill.name}</p>
    {duplicate && <p>{chatText('已有同名 Skill。可以保存，使用时请从列表中选择。', 'Another skill has this name. You can save it and choose it from the list.')}</p>}
    {error && <p role="alert">{error}</p>}
    <div>
      {skill.displayName && <button type="button" disabled={saving} onClick={() => void submit('')}>
        <IconArrowBackUp size={14} aria-hidden="true" />{chatText('恢复原名', 'Restore original name')}</button>}
      <button type="button" disabled={saving} onClick={() => finish(false)}>{chatText('取消', 'Cancel')}</button>
      <button type="button" disabled={saving || !trimmed} onClick={() => void submit(trimmed)}>{saving ? chatText('保存中…', 'Saving…') : chatText('保存', 'Save')}</button>
    </div>
  </div>
}
