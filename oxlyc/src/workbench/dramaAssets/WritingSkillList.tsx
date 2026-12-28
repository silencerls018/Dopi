import { useTranslation } from 'react-i18next'
import { flowLabel } from './assetFlowLabels'
import { useId, useLayoutEffect, useRef } from 'react'
import { IconCheck, IconFilePlus, IconFolder, IconFolderPlus } from '@tabler/icons-react'
import './writingSkillList.css'

export type WritingSkillChoice = {
  id: string
  name: string
  icon: typeof IconFolder
  detail?: string
  description?: string
  disabled?: boolean
}

type Props = {
  label: string
  value: string
  groups: { name?: string; choices: WritingSkillChoice[] }[]
  disabled: boolean
  onChange: (value: string) => void
  onImport: (kind: 'file' | 'directory') => void
}

export function WritingSkillList({ label, value, groups, disabled, onChange, onImport }: Props) {
  useTranslation()
  const groupId = useId()
  const viewport = useRef<HTMLDivElement>(null)
  const selected = useRef<HTMLLabelElement>(null)
  useLayoutEffect(() => {
    const list = viewport.current
    if (!list) return
    function revealSelection() {
      const row = selected.current
      if (!row || !list?.clientHeight) return
      const bounds = list.getBoundingClientRect()
      const current = row.getBoundingClientRect()
      if (current.bottom > bounds.bottom) list.scrollTop += current.bottom - bounds.bottom
      else if (current.top < bounds.top) list.scrollTop += current.top - bounds.top
    }
    revealSelection()
    const observer = new ResizeObserver(revealSelection)
    observer.observe(list)
    return () => observer.disconnect()
  }, [value])
  return <div className="drama-skill-list">
    <strong className="drama-skill-list-title" id={groupId}>{label}</strong>
    <div className="drama-skill-list-frame">
      <div ref={viewport} className="drama-skill-list-scroll" role="radiogroup" aria-labelledby={groupId}>
        {groups.filter(group => group.choices.length).map(group => <div key={group.name ?? 'rules'} className="drama-skill-section"
          role={group.name ? 'group' : undefined} aria-label={group.name}>
          {group.name && <div className="drama-skill-section-title" aria-hidden="true">{group.name}</div>}
          {group.choices.map(({ id, name, icon: Icon, detail, description, disabled: unavailable }) => <label
            key={id} ref={value === id ? selected : undefined} className="drama-skill-choice" title={[name, detail, description].filter(Boolean).join(' · ')}>
            <input type="radio" name={groupId} value={id} checked={value === id} disabled={disabled || unavailable}
              onChange={() => onChange(id)} />
            <Icon size={16} stroke={1.6} aria-hidden="true" />
            <span className="drama-skill-choice-copy"><span>{name}</span>{detail && <small>{detail}</small>}</span>
            {value === id && <IconCheck className="drama-skill-choice-check" size={16} aria-hidden="true" />}
          </label>)}
        </div>)}
      </div>
      <div className="drama-skill-import">
        <button type="button" disabled={disabled} onClick={() => onImport('file')}><IconFilePlus size={15} aria-hidden="true" />{flowLabel('导入文件')}</button>
        <button type="button" disabled={disabled} onClick={() => onImport('directory')}><IconFolderPlus size={15} aria-hidden="true" />{flowLabel('导入文件夹')}</button>
      </div>
    </div>
  </div>
}
