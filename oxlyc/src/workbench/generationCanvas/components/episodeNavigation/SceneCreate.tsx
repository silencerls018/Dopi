import { useEffect, useRef, useState } from 'react'
import { IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../../../desktop/bridge'
import { canvasEpisodeNumber, canvasSceneNumber, nextCanvasSceneName, type CanvasEpisode } from '../../../project/canvasEpisodes'
import { createProjectCanvas, useProjectCanvasStore } from '../../../project/projectCanvasStore'
import type { ProjectGenerationCanvasEntry } from '../../../project/projectRecordSchema'
import { validCanvasName } from '../../../project/validCanvasName'

function taken(canvases: ProjectGenerationCanvasEntry[], name: string) {
  const base = { name }
  const number = canvasSceneNumber(base)
  return canvases.some(entry => entry.name.toLowerCase() === name.toLowerCase() ||
    (number !== null && canvasEpisodeNumber(entry) === canvasEpisodeNumber(base) && canvasSceneNumber(entry) === number))
}

type Props = {
  group: CanvasEpisode | null
  onDismiss: () => void
  onCreated: () => void
}

export function SceneCreate({ group, onDismiss, onCreated }: Props) {
  const { t } = useTranslation()
  const projectId = useProjectCanvasStore(s => s.projectId)
  const canvases = useProjectCanvasStore(s => s.canvases)
  const [suggested] = useState(() => nextCanvasSceneName(canvases, group))
  const [edited, setEdited] = useState<string>()
  const [summary, setSummary] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const mounted = useRef(true)
  const name = (edited ?? suggested).trim()
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  async function submit() {
    if (busy || !name) return
    if (!validCanvasName(name)) return setError(t('generationCommon.canvas.scene.invalid'))
    if (taken(canvases, name)) return setError(t('generationCommon.canvas.scene.conflict'))
    setBusy(true)
    setError('')
    try {
      const folder = await getDesktopBridge()?.workspace?.ensureSceneFolder?.({ projectId, name })
      const state = useProjectCanvasStore.getState()
      if (!mounted.current || state.projectId !== projectId) return
      const actual = folder?.name || name
      if (taken(state.canvases, actual)) return setError(t('generationCommon.canvas.scene.conflict'))
      createProjectCanvas(actual, summary.trim() || undefined)
      onCreated()
    } catch {
      if (mounted.current) setError(t('generationCommon.canvas.scene.unavailable'))
    } finally {
      if (mounted.current) setBusy(false)
    }
  }

  return (
    <form className="scene-picker-create" onSubmit={event => { event.preventDefault(); void submit() }}>
      <header>
        <strong>{group ? t('generationCommon.canvas.scene.create') : t('generationCommon.canvas.scene.newEpisode')}</strong>
        <button type="button" aria-label={t('generationCommon.canvas.scene.cancel')} onClick={onDismiss}><IconX size={16} /></button>
      </header>
      {group ? <label>{t('generationCommon.canvas.scene.name')}
        <input name="name" disabled={busy} maxLength={90} value={edited ?? suggested} onChange={e => { setEdited(e.target.value); setError('') }}
          autoFocus={!suggested} required />
      </label> : <span>{t('generationCommon.canvas.scene.firstScene', { name: suggested })}</span>}
      <input name="summary" disabled={busy} aria-label={t('generationCommon.canvas.scene.summary')} placeholder={t('generationCommon.canvas.scene.summary')} autoFocus={!!suggested} maxLength={120}
        value={summary} onChange={e => setSummary(e.target.value)} />
      {error && <span role="alert">{error}</span>}
      <footer>
        <button type="button" onClick={onDismiss}>{t('generationCommon.canvas.scene.cancel')}</button>
        <button type="submit" disabled={busy || !name}>{t('generationCommon.canvas.scene.enter')}</button>
      </footer>
    </form>
  )
}
