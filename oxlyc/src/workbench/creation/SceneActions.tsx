import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconArrowUpRight, IconChevronDown, IconChevronUp, IconListDetails, IconArrowBarToUp, IconArrowBackUp } from '@tabler/icons-react'
import { toast } from '../../ui/toast'
import { requestCanvasDraft } from '../generationCanvas/agent/dramaAnalysisContinuation'
import { normalizeSceneCode, type ScriptScene } from './scriptOutline'
import { collectSceneClues } from './sceneClues'
import { isCreationProjectReady } from './creationBackgroundTurn'

type Props = {
  projectId: string
  text: string
  scene: ScriptScene | null
  scenes: ScriptScene[]
  onMerge: () => void
  onUndo?: () => void
}

export default function SceneActions({ projectId, text, scene, scenes, onMerge, onUndo }: Props) {
  const { t } = useTranslation()
  const [open, setOpen] = React.useState(false)
  const clues = React.useMemo(() => {
    if (!scene || !open) return null
    const lines = text.split('\n').slice(scene.startLine, scene.endLine + 1)
    if (!scene.inferred) lines[0] = ''
    return collectSceneClues(lines.join('\n'))
  }, [open, scene, text])
  if (!scene && !onUndo) return null
  const index = scene ? scenes.indexOf(scene) : -1
  const previous = scenes[index - 1]
  const request = () => {
    if (!scene || !isCreationProjectReady(projectId)) return
    const code = normalizeSceneCode(scene.code)
    if (scenes.filter(s => normalizeSceneCode(s.code) === code).length !== 1) {
      toast(t('creationAi.studio.duplicate'), 'warning')
      return
    }
    try {
      const label = code.includes('-') ? code : t('creationAi.studio.numberedScene', { code })
      requestCanvasDraft(projectId, t('creationAi.studio.askScene', { code: label }), 'scene')
    } catch { toast(t('creationAi.studio.stale'), 'warning') }
  }
  return <div className="scene-actions">
    <div className="scene-actions-bar">
      {scene && <>
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          <IconListDetails size={16} />{t('creationAi.studio.notes')}
          {open ? <IconChevronUp size={13}/> : <IconChevronDown size={13}/>}
        </button>
        {scene.reason && <span className="scene-reason">{t('creationAi.studio.inference.' + scene.reason)}</span>}
        {previous && scene.episode === previous.episode &&
          <button onClick={onMerge} aria-label={t('creationAi.studio.merge')} title={t('creationAi.studio.merge')}>
            <IconArrowBarToUp size={16} /><span>{t('creationAi.studio.merge')}</span>
          </button>}
      </>}
      {onUndo && <button onClick={onUndo} aria-label={t('creationAi.studio.undoBreak')} title={t('creationAi.studio.undoBreak')}>
        <IconArrowBackUp size={16}/><span>{t('creationAi.studio.undoBreak')}</span></button>}
      {scene && <button className="scene-draft-action" onClick={request} title={t('creationAi.studio.canvasDraft')}>
        {t('creationAi.studio.writeScene')}<IconArrowUpRight size={15} /></button>}
    </div>
    {scene && clues && <div className="scene-notes">
      {(['lines', 'props', 'cues'] as const).map(key => clues[key].length > 0 && <div className="scene-note-group" key={key}>
        <strong>{t('creationAi.studio.' + key)}</strong>
        <div>{clues[key].map(item => <button key={item.line + '-' + item.name}
          title={t('creationAi.studio.sourceLine', { line: scene.startLine + item.line + 1 })}
          onClick={() => window.dispatchEvent(new CustomEvent('oxlyc:creation-focus-scene', { detail: { line: item.line } }))}>
          {item.name}</button>)}</div>
      </div>)}
      {!clues.lines.length && !clues.cues.length && !clues.props.length && <p>{t('creationAi.studio.noCues')}</p>}
    </div>}
  </div>
}
