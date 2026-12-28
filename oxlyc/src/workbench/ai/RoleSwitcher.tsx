import React from 'react'
import { IconCheck, IconChevronDown, IconPlus, IconTrash } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { confirmDialog } from '../../design'
import { ConversationHistoryPopover } from './ConversationHistoryPopover'
import { applyAssistantRoleProfiles, getAssistantRole, listAssistantRoles, type AssistantArea, type AssistantRoleDefinition, type AssistantRoleId } from './assistantRoles'
import { useAssistantRoleId } from './assistantRolePreference'
import { switchAssistantRole } from './conversationPersistence'
import { readWindowUrlParam } from '../windowUrlParam'

function roleLabel(role: AssistantRoleDefinition, field: 'name' | 'department' | 'description', t: (key: string) => string): string {
  const direct = role[field]
  if (direct) return direct
  const key = field === 'name' ? role.nameKey : field === 'department' ? role.departmentKey : role.descriptionKey
  return t(key)
}

export function RoleSwitcher({
  area,
  onBeforeChange,
  leadingLabel,
}: {
  area: AssistantArea
  onBeforeChange?: () => void
  leadingLabel?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const selectedId = useAssistantRoleId(area)
  const selected = getAssistantRole(selectedId)
  const anchorRef = React.useRef<HTMLButtonElement>(null)
  const [open, setOpen] = React.useState(false)
  const [roles, setRoles] = React.useState<readonly AssistantRoleDefinition[]>(() => listAssistantRoles())
  const [adding, setAdding] = React.useState(false)
  const [name, setName] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState('')
  const projectId = readWindowUrlParam('projectId')

  const applyProfiles = React.useCallback((value: unknown) => {
    setRoles(applyAssistantRoleProfiles(value))
  }, [])

  React.useEffect(() => {
    if (!projectId || !window.oxlycDesktop?.roleProfiles) return
    void window.oxlycDesktop.roleProfiles.list(projectId).then((result) => applyProfiles(result.roles)).catch(() => {})
  }, [applyProfiles, projectId])

  const select = (roleId: AssistantRoleId) => {
    if (roleId === selectedId) {
      setOpen(false)
      return
    }
    onBeforeChange?.()
    switchAssistantRole(area, roleId)
    setOpen(false)
  }

  const createRole = async () => {
    const trimmed = name.trim()
    if (!trimmed || !projectId || !window.oxlycDesktop?.roleProfiles) return
    setBusy(true)
    setError('')
    try {
      const result = await window.oxlycDesktop.roleProfiles.create(projectId, trimmed)
      applyProfiles(result.roles)
      const created = result.role as { id?: string }
      if (created?.id) select(created.id)
      setName('')
      setAdding(false)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('assistantRoles.addFailed'))
    } finally {
      setBusy(false)
    }
  }

  const deleteRole = async (role: AssistantRoleDefinition) => {
    if (!projectId || !window.oxlycDesktop?.roleProfiles?.delete) return
    const roleName = roleLabel(role, 'name', t)
    // 5 个默认岗位（导演/编剧/摄影/灯光/美术）是核心班底，不可删除；只有自定义角色可删。
    if (role.builtIn) return
    const confirmed = await confirmDialog({
      title: t('assistantRoles.deleteTitle', { name: roleName }),
      message: t('assistantRoles.deleteCustomMessage'),
      confirmLabel: t('common.delete'),
      cancelLabel: t('common.cancel'),
      danger: true,
    })
    if (!confirmed) return
    const result = await window.oxlycDesktop.roleProfiles.delete(projectId, role.id)
    applyProfiles(result.roles)
    if (role.id === selectedId) switchAssistantRole(area, 'director')
  }

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={t('assistantRoles.switchAria')}
        title={roleLabel(selected, 'description', t)}
        onClick={() => setOpen((value) => !value)}
        className="inline-flex h-7 min-w-0 shrink items-center gap-1.5 rounded-full bg-oxlyc-ink-05 px-2 text-caption font-medium text-oxlyc-ink-80 transition-colors hover:bg-oxlyc-ink-10"
      >
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-oxlyc-ink text-micro font-semibold text-oxlyc-paper">
          {selected.avatarText}
        </span>
        <span className="max-w-[110px] truncate">
          {leadingLabel ? `${leadingLabel} · ` : ''}{roleLabel(selected, 'name', t)}
        </span>
        <IconChevronDown size={13} stroke={1.6} className="shrink-0 opacity-60" />
      </button>

      {open ? (
        <ConversationHistoryPopover anchorRef={anchorRef} onClose={() => setOpen(false)}>
          <div className="w-[280px] rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-1.5 text-body-sm text-oxlyc-ink shadow-oxlyc-lg" role="menu">
            <div className="px-2 pb-2 pt-1 text-caption text-oxlyc-ink-60">{t('assistantRoles.choose')}</div>
            {roles.map((role) => {
              const isSelected = role.id === selectedId
              return (
                <div
                  key={role.id}
                  role="menuitemradio"
                  aria-checked={isSelected}
                  className={`flex w-full items-start gap-2.5 rounded-oxlyc-sm px-2.5 py-2 text-left transition-colors ${isSelected ? 'bg-oxlyc-accent-soft text-oxlyc-accent' : 'hover:bg-oxlyc-ink-05'}`}
                >
                  <button type="button" onClick={() => select(role.id)} className="contents">
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-oxlyc-ink text-caption font-semibold text-oxlyc-paper">
                    {role.avatarText}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-medium">
                      {roleLabel(role, 'name', t)}
                      <span className="text-micro font-normal text-oxlyc-ink-40">{roleLabel(role, 'department', t)}</span>
                    </span>
                    <span className="mt-0.5 block text-micro leading-snug text-oxlyc-ink-60">
                      {roleLabel(role, 'description', t)}
                    </span>
                  </span>
                  {isSelected ? <IconCheck size={15} stroke={1.8} className="mt-1 shrink-0" /> : null}
                  </button>
                  {!role.builtIn ? (
                    <button type="button" onClick={() => void deleteRole(role)} className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full text-workbench-danger hover:bg-workbench-danger-soft" aria-label={t('assistantRoles.deleteNamed', { name: roleLabel(role, 'name', t) })} title={t('assistantRoles.deleteNamed', { name: roleLabel(role, 'name', t) })}><IconTrash size={14} /></button>
                  ) : null}
                </div>
              )
            })}
            <div className="mt-1 border-t border-oxlyc-line pt-1">
              {adding ? (
                <div className="space-y-1.5 p-2">
                  <input
                    autoFocus
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') void createRole() }}
                    placeholder={t('assistantRoles.addPlaceholder')}
                    className="h-8 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper px-2 text-body-sm text-oxlyc-ink outline-none focus:border-oxlyc-accent"
                  />
                  {error ? <div className="text-micro text-oxlyc-danger">{error}</div> : null}
                  <div className="flex justify-end gap-1">
                    <button type="button" onClick={() => setAdding(false)} className="h-7 rounded-oxlyc-sm px-2 text-caption text-oxlyc-ink-60 hover:bg-oxlyc-ink-05">{t('common.cancel')}</button>
                    <button type="button" disabled={busy || !name.trim()} onClick={() => void createRole()} className="h-7 rounded-oxlyc-sm bg-oxlyc-accent px-2 text-caption text-oxlyc-paper disabled:opacity-40">{busy ? t('assistantRoles.generating') : t('assistantRoles.confirmAdd')}</button>
                  </div>
                </div>
              ) : (
                <button type="button" onClick={() => setAdding(true)} className="flex h-9 w-full items-center gap-2 rounded-oxlyc-sm px-2.5 text-left text-body-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink">
                  <IconPlus size={15} /> {t('assistantRoles.add')}
                </button>
              )}
            </div>
          </div>
        </ConversationHistoryPopover>
      ) : null}
    </>
  )
}
