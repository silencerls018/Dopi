import { useLayoutEffect, useRef, useState } from 'react'
import { IconSparkles } from '@tabler/icons-react'
import { useCanvasAssistantPreferences } from '../../generationCanvas/agent/canvasAssistantPreferences'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { composeStudioText, structuredWriter, type StudioText } from '../../../../electron/shared/drama/studioPrompt'
import { mergeVisualProfile } from '../../../../electron/shared/drama/visualProfile'
import { DramaExecutionPicker } from '../DramaExecutionPicker'
import { canvasExecutionChoice, type DramaExecutionSelection } from '../dramaExecutionSelection'
import { PromptRevisionContext, useRevisionController } from '../PromptRevisionContext'
import { PromptRevisionBar } from '../PromptRevisionBar'
import { prepareDramaImageWriting } from '../generationWriting'
import { imagePromptBody } from '../imagePromptBody'
import { cleanDramaErrorText, type DramaReferenceOverrides } from '../generation'
import type { LibraryDocument, LibrarySession } from '../librarySession'
import type { DramaAsset } from '../model'
import type { DramaImageTarget } from '../promptRewrite'
import { existing, templateSource } from '../assetPromptSources'
import { saveStudioText, studioWriterAsset } from './recipe'

type Props = {
  asset: DramaAsset; session: LibrarySession; doc: LibraryDocument; initial: StudioText
  target?: DramaImageTarget; referenceOverrides?: DramaReferenceOverrides
  defaultSkill: string; missing: boolean; ai: boolean; close: () => void
}

export function StudioEditor({ asset, session, doc, initial, target, referenceOverrides, defaultSkill, missing, ai, close }: Props) {
  const modal = useRef<HTMLDialogElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const active = useRef<AbortController>()
  const [origin] = useState(asset)
  const [draft, setDraft] = useState(initial)
  const [original, setOriginal] = useState<StudioText>()
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [available, setAvailable] = useState(false)
  const [writer, setWriter] = useState<DramaExecutionSelection>()
  const [showWriter, setShowWriter] = useState(ai)
  const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
  const projectId = session.projectId
  const { preferences } = useCanvasAssistantPreferences(projectId, canvasId)
  const execution = writer ?? canvasExecutionChoice(preferences)
  const revision = useRevisionController({ projectId, canvasId, preferences, execution, setExecution: setWriter })
  const profile = mergeVisualProfile(doc.library.visualProfile, asset.visualProfile)
  const composed = composeStudioText(asset, draft, profile)
  const standalone = [existing.value, templateSource].includes(initial.skill)
  const variant = draft.state || asset.variant
  const skillId = standalone ? defaultSkill : initial.skill
  const locked = running || saving || revision.blocked
  useLayoutEffect(() => {
    const dialog = modal.current!
    dialog.showModal()
    return () => { active.current?.abort(); dialog.close() }
  }, [])
  const edit = (text: string) => setDraft(current => ({ ...current, text }))
  async function write() {
    if (active.current) return
    const task = new AbortController()
    active.current = task
    setRunning(true)
    setNotice('正在按当前造型写词…')
    try {
      const subject = studioWriterAsset(asset, draft)
      const result = await prepareDramaImageWriting({ assets: [subject], projectId, canvasId, preferences, doc, referenceOverrides,
        promptSkillId: skillId, writingExecution: execution, imageTarget: target, signal: task.signal,
        forceRewrite: true, onStatus: setNotice })
      task.signal.throwIfAborted()
      const generated = result.get(asset.id)
      if (!generated?.prompt.trim()) throw new Error('未收到提示词，请检查写词模型。')
      setOriginal(draft)
      setDraft({ ...draft, skill: skillId, text: generated.prompt, negative: generated.negativePrompt,
        label: generated.profile.source || initial.label, structured: structuredWriter(skillId, generated.profile.source) })
      setNotice('已生成草稿。核对后保存到该 Skill，不会自动生图。')
    } catch (error) {
      setNotice(task.signal.aborted ? '已停止写词' : cleanDramaErrorText(error instanceof Error ? error.message : String(error)))
    } finally {
      active.current = undefined
      setRunning(false)
    }
  }
  async function save() {
    setSaving(true)
    try { await saveStudioText(session, origin, draft.state, draft.skill, draft); close() }
    catch (error) { setNotice(error instanceof Error ? error.message : String(error)); setSaving(false) }
  }
  return <dialog ref={modal} className="drama-studio-editor" aria-label="编辑资产提示词"
    onCancel={event => { event.preventDefault(); event.stopPropagation() }}
    onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation() }}>
    <div className="drama-studio-line">
      <strong>{asset.name}{variant && !asset.name.includes(variant) && ' · ' + variant}</strong><small>{draft.label}</small>
      <button disabled={locked} aria-pressed={showWriter} onClick={() => setShowWriter(!showWriter)}>写词模型</button>
    </div>
    {showWriter && <>
      <DramaExecutionPicker purpose="写词" inlineModels studio projectId={projectId} preferences={preferences} value={execution}
        onAvailabilityChange={setAvailable} onChange={setWriter} onResolveDefault={setWriter} disabled={locked} />
      <div className="drama-studio-line">
        <small>{standalone ? '使用项目默认 Skill 另写一份，保留原文。' : missing ? '请先安装此 Skill。' : '按当前 Skill 和剧本重新写词。'}</small>
        {original && <button disabled={locked} onClick={() => { setDraft(original); setOriginal(undefined); setNotice('') }}>恢复改写前</button>}
        {running ? <button onClick={() => active.current?.abort()}>停止写词</button> :
          <button disabled={locked || missing || !available} onClick={write}><IconSparkles size={16} />开始写词</button>}
      </div>
    </>}
    <label className="drama-studio-line">
      <input type="checkbox" checked={draft.structured} disabled={locked} onChange={e => setDraft({ ...draft, structured: e.target.checked })} />
      应用视觉设定与配色 <small>{draft.structured ? '编辑主体，完整提示词随设定更新' : '纯文本，保留原文'}</small>
    </label>
    <textarea aria-label="主体提示词" ref={field} value={draft.text} disabled={running || saving}
      placeholder="输入提示词，或选择写词模型。选中一段文字即可单独改写。" onChange={e => edit(e.target.value)} />
    <PromptRevisionContext.Provider value={revision.value}>
      <PromptRevisionBar scopeKey={JSON.stringify([asset.id, draft.state, draft.skill])} field={field}
        text={draft.text} onEdit={edit} disabled={running || saving} />
    </PromptRevisionContext.Provider>
    <details open={!!draft.negative || undefined}><summary>负向提示词</summary>
      <textarea aria-label="负向提示词" value={draft.negative || ''} disabled={locked}
        onChange={e => setDraft({ ...draft, negative: e.target.value })} /></details>
    {draft.structured && <details><summary>预览完整提示词</summary><p>{imagePromptBody({ prompt: composed, negativePrompt: draft.negative })}</p></details>}
    {notice && <small role="status">{notice}</small>}
    <div className="drama-studio-line">
      <button onClick={close} disabled={running || saving}>取消</button>
      <button className="primary" disabled={locked || !draft.text.trim()} onClick={save}>保存提示词</button>
    </div>
  </dialog>
}
