import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconFolderOpen } from '@tabler/icons-react'
import { DesignModal, WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'

type Props = {
  onCancel: () => void
  onCreate: (name: string, parentPath: string) => void
}

export function NewProjectDialog({ onCancel, onCreate }: Props) {
  const { t } = useTranslation()
  const [name, setName] = React.useState('')
  const [defaultPath, setDefaultPath] = React.useState<string | null>(null)
  const [chosenPath, setChosenPath] = React.useState('')
  const [picking, setPicking] = React.useState(false)
  const [error, setError] = React.useState('')
  const parentPath = chosenPath || defaultPath
  const canCreate = !!name.trim() && !!parentPath && !picking

  React.useEffect(() => {
    let active = true
    async function loadDefault() {
      const result = await getDesktopBridge()?.settings?.projectLocation.get()
      if (active) setDefaultPath(result?.ok ? result.location.path : '')
    }
    void loadDefault().catch(() => { if (active) setDefaultPath('') })
    return () => { active = false }
  }, [])

  async function changeLocation() {
    setPicking(true)
    try {
      const selected = await getDesktopBridge()?.workspace.selectFolder('project-parent')
      if (!selected || selected.canceled) return
      if ('rejected' in selected) {
        setError(selected.reason)
        return
      }
      setChosenPath(selected.rootPath)
      setError('')
    } catch {
      setError(t('studio.projectLocationPickFailed'))
    } finally {
      setPicking(false)
    }
  }

  return (
    <DesignModal opened centered size="md" zIndex={10000} title={t('library.newBlankProject')}
      closeButtonProps={{ 'aria-label': t('common.close') }} onClose={onCancel}>
      <form className="oxlyc-confirm" data-new-project-dialog onSubmit={event => {
        event.preventDefault()
        if (!canCreate || !parentPath) return
        try { onCreate(name.trim(), parentPath) }
        catch { setError(t('studio.newProjectFailed')) }
      }}>
        <label className="flex flex-col gap-2 text-body-sm font-medium">
          {t('studio.projectFolderName')}
          <input className="oxlyc-confirm__input" data-autofocus autoFocus value={name} maxLength={90}
            onChange={event => setName(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault()
            }} />
        </label>
        <div className="flex min-w-0 flex-col gap-2">
          <div className="text-body-sm font-medium">{t('studio.projectSaveLocation')}</div>
          <div className="flex min-w-0 items-center gap-2">
            <div className="min-w-0 flex-1 select-text rounded-oxlyc-sm bg-oxlyc-ink-05 px-3 py-2 text-body-sm text-oxlyc-ink-80 [overflow-wrap:anywhere]"
              data-project-parent title={parentPath || undefined}>
              {parentPath ?? t('settings.file.projectLocationLoading')}
              {parentPath === '' && t('studio.projectLocationUnavailable')}
            </div>
            <WorkbenchButton className="oxlyc-feedback__button shrink-0" data-change-project-parent disabled={picking}
              onClick={() => void changeLocation()}>
              <IconFolderOpen size={16} aria-hidden />
              {t('settings.file.projectLocationChange')}
            </WorkbenchButton>
          </div>
          <div className="text-caption text-oxlyc-ink-60">{t('studio.projectLocationHint')}</div>
        </div>
        {error && <div role="alert" className="text-body-sm text-oxlyc-danger">{error}</div>}
        <div className="oxlyc-confirm__actions">
          <WorkbenchButton className="oxlyc-feedback__button" onClick={onCancel}>{t('common.cancel')}</WorkbenchButton>
          <WorkbenchButton className="oxlyc-feedback__button oxlyc-feedback__button--primary" type="submit" disabled={!canCreate}>
            {t('common.create')}
          </WorkbenchButton>
        </div>
      </form>
    </DesignModal>
  )
}
