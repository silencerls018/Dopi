import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignModal, WorkbenchButton } from '../../design'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { getLibrarySession, useLibraryState } from '../dramaAssets/librarySession'
import { linkKnownCanvases } from '../../../electron/shared/drama/sceneCanvasLinks'

type Props = {
  title: string; sceneCode?: string; excerpt: string; initialCanvasId?: string
  existing?: (id: string) => boolean
  onCancel: () => void
  onConfirm: (projectId: string, canvasId: string) => void
}

export default function CanvasTargetDialog({ title, sceneCode, excerpt, initialCanvasId, existing, onCancel, onConfirm }: Props) {
  const { t } = useTranslation()
  const projectId = useProjectCanvasStore(s => s.projectId)
  const canvases = useProjectCanvasStore(s => s.canvases)
  const session = getLibrarySession(projectId)
  const library = useLibraryState(session)
  const [choice, setChoice] = React.useState('')
  const [error, setError] = React.useState('')
  React.useEffect(() => {
    if (sceneCode && projectId && session.snapshot().loading) void session.load()
  }, [projectId, sceneCode, session])
  const doc = library.document
  const linked = sceneCode && doc && doc.library.scenes.some(scene => scene.id === sceneCode)
    ? linkKnownCanvases(doc.library.scenes, canvases, doc.sceneCanvases)[sceneCode] : undefined
  const matching = canvases.filter(c => c.name === sceneCode)
  const suggested = linked ?? (matching.length === 1 ? matching[0].id : canvases.length === 1 ? canvases[0].id : '')
  const target = choice || initialCanvasId || (sceneCode && library.error ? '' : suggested)
  const valid = Boolean(target && canvases.some(c => c.id === target))
  const reuse = valid && existing?.(target)
  return <DesignModal opened onClose={onCancel} title={title} size={430} centered>
    <div className="creation-target">
      <p>{excerpt}</p>
      <label>{t('creationAi.studio.target')}
        <select value={valid ? target : ''} onChange={e => { setChoice(e.target.value); setError('') }} disabled={!!initialCanvasId}>
          <option value="" disabled>{t('creationAi.studio.selectTarget')}</option>
          {canvases.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <div className="creation-note">{t(sceneCode && library.loading ? 'creationAi.studio.loading' :
        reuse ? 'creationAi.studio.existing' : 'creationAi.studio.noCharge')}</div>
      {error && <div className="text-workbench-danger" role="alert">{error}</div>}
      <div className="creation-actions">
        <WorkbenchButton onClick={onCancel}>{t('common.cancel')}</WorkbenchButton>
        <WorkbenchButton variant="primary" disabled={!valid || Boolean(sceneCode && library.loading)} onClick={() => {
          try { onConfirm(projectId, target) }
          catch (e) { setError(e instanceof Error ? e.message : String(e)) }
        }}>{reuse ? t('creationAi.studio.locate') : title}</WorkbenchButton>
      </div>
    </div>
  </DesignModal>
}
