import React from 'react'
import { IconBrain, IconChevronDown, IconPlus, IconPin, IconPinFilled, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { readWindowUrlParam } from '../windowUrlParam'
import { getAssistantRole, type AssistantRoleId } from './assistantRoles'
import {
  addRoleKnowledgeEntry,
  fetchRoleKnowledge,
  removeRoleKnowledgeEntry,
  updateRoleKnowledgeEntry,
  type RoleKnowledgeEntryView,
} from './roleKnowledgeClient'

function roleLabel(roleId: AssistantRoleId, t: (key: string) => string): string {
  const role = getAssistantRole(roleId)
  return role.name || (role.nameKey ? t(role.nameKey) : role.id)
}

export function RoleKnowledgeFold({ roleId }: { roleId: AssistantRoleId }): JSX.Element | null {
  const { t } = useTranslation()
  const projectId = readWindowUrlParam('projectId')
  const [open, setOpen] = React.useState(false)
  const [entries, setEntries] = React.useState<RoleKnowledgeEntryView[]>([])
  const [newText, setNewText] = React.useState('')
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState('')

  React.useEffect(() => {
    let alive = true
    void fetchRoleKnowledge(projectId, roleId).then((next) => {
      if (alive) setEntries(next)
    })
    return () => {
      alive = false
    }
  }, [open, projectId, roleId])

  if (!projectId) return null

  const commitEdit = async (entry: RoleKnowledgeEntryView) => {
    setEditingId(null)
    const text = draft.trim()
    if (!text || text === entry.text) return
    setEntries(await updateRoleKnowledgeEntry(projectId, roleId, entry.id, { text }))
  }

  const addEntry = async () => {
    const text = newText.trim()
    if (!text) return
    setEntries(await addRoleKnowledgeEntry(projectId, roleId, text))
    setNewText('')
  }

  return (
    <div className={cn('border-b border-oxlyc-line-soft bg-oxlyc-paper')} data-role-knowledge-fold={roleId}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className={cn(
          'flex w-full items-center gap-1 px-3 py-1',
          'text-micro text-oxlyc-ink-40 hover:text-oxlyc-ink-60 cursor-pointer',
        )}
        aria-expanded={open}
        aria-label={t('generationCommon.roleKnowledge.aria')}
      >
        <IconBrain size={13} stroke={1.8} />
        {t('generationCommon.roleKnowledge.count', {
          role: roleLabel(roleId, t),
          count: entries.length,
        })}
        <IconChevronDown size={11} className={cn('ml-0.5 transition-transform', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className={cn('flex flex-col gap-1.5 px-3 pb-2')}>
          <div className={cn('flex items-center gap-1')}>
            <input
              className={cn(
                'flex-1 min-w-0 h-7 px-2 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper',
                'text-micro text-oxlyc-ink outline-none focus:border-oxlyc-accent',
              )}
              value={newText}
              maxLength={2000}
              placeholder={t('generationCommon.roleKnowledge.placeholder')}
              onChange={(event) => setNewText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) void addEntry()
              }}
            />
            <button
              type="button"
              className={cn(
                'inline-grid size-7 shrink-0 place-items-center rounded-oxlyc-sm border border-oxlyc-line',
                'bg-oxlyc-paper text-oxlyc-ink-60 hover:text-oxlyc-ink cursor-pointer disabled:opacity-40',
              )}
              disabled={!newText.trim()}
              aria-label={t('generationCommon.roleKnowledge.add')}
              onClick={() => void addEntry()}
            >
              <IconPlus size={13} stroke={1.8} />
            </button>
          </div>
          {entries.length === 0 ? (
            <p className={cn('m-0 text-micro text-oxlyc-ink-40')}>{t('generationCommon.roleKnowledge.empty')}</p>
          ) : (
            <ul className={cn('flex flex-col gap-1 list-none p-0 m-0')}>
              {entries.map((entry) => (
                <li key={entry.id} className={cn('flex items-start gap-1 group')}>
                  {editingId === entry.id ? (
                    <input
                      className={cn(
                        'flex-1 min-w-0 h-6 px-1 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper',
                        'text-micro text-oxlyc-ink outline-none focus:border-oxlyc-accent',
                      )}
                      value={draft}
                      autoFocus
                      onChange={(event) => setDraft(event.target.value)}
                      onBlur={() => void commitEdit(entry)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' && !event.nativeEvent.isComposing) void commitEdit(entry)
                        if (event.key === 'Escape') setEditingId(null)
                      }}
                    />
                  ) : (
                    <span
                      className={cn('flex-1 min-w-0 text-micro text-oxlyc-ink-80 cursor-text')}
                      title={t('generationCommon.roleKnowledge.editHint')}
                      onDoubleClick={() => {
                        setEditingId(entry.id)
                        setDraft(entry.text)
                      }}
                    >
                      {entry.text}
                    </span>
                  )}
                  <button
                    type="button"
                    className={cn(
                      'shrink-0 inline-grid place-items-center size-5 border-0 bg-transparent p-0 cursor-pointer',
                      entry.pinned
                        ? 'text-oxlyc-accent'
                        : 'text-oxlyc-ink-30 opacity-0 group-hover:opacity-100 hover:text-oxlyc-ink-60',
                    )}
                    aria-label={entry.pinned ? t('generationCommon.memory.unpin') : t('generationCommon.memory.pin')}
                    onClick={async () =>
                      setEntries(await updateRoleKnowledgeEntry(projectId, roleId, entry.id, { pinned: !entry.pinned }))
                    }
                  >
                    {entry.pinned ? <IconPinFilled size={12} /> : <IconPin size={12} stroke={1.8} />}
                  </button>
                  <button
                    type="button"
                    className={cn(
                      'shrink-0 inline-grid place-items-center size-5 border-0 bg-transparent p-0 cursor-pointer',
                      'text-oxlyc-ink-30 opacity-0 group-hover:opacity-100 hover:text-oxlyc-ink-60',
                    )}
                    aria-label={t('generationCommon.roleKnowledge.delete')}
                    onClick={async () => setEntries(await removeRoleKnowledgeEntry(projectId, roleId, entry.id))}
                  >
                    <IconX size={12} stroke={1.8} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  )
}
