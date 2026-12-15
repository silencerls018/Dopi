import { useEffect, useState } from 'react'
import { describeFrame, type BlockingShotUsage } from '../../../electron/shared/blockingShot'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { getDesktopBridge } from '../../desktop/bridge'
import { blockingLineArtPrompt } from '../../../electron/shared/blockingLineArt'
import { blockingGenerationNodeId, missingBlockingScript, type BlockingGenerationJob, type BlockingGenerationSlot as Slot, type BlockingGenerationRequest } from '../../../electron/shared/blockingGeneration'
import { isFirstBlockingDescription, type SceneBlockingRecord, type SceneBlockingSnapshot } from '../../../electron/shared/sceneBlocking'
import { mintSpendGrant } from '../api/taskApi'
import { useBlockingImageModel } from './BlockingImageModelPicker'

const partNames = { A: '开场站位', B: '走位后' }
const imageNames = { A: '开场图', B: '走位后图' }
const alt = { A: 'A · 起始站位已存图', B: 'B · 调度后已存图' }
type Draft = Pick<SceneBlockingRecord, 'movement' | 'A' | 'B'>
type Props = {
  projectId: string; sceneId: string; draft: Draft; snapshot: SceneBlockingSnapshot; dirty: boolean
  preparing: boolean; prepareError: string; act(work: () => Promise<unknown>): Promise<void>
  save(): Promise<SceneBlockingSnapshot>; onDrawing(running: boolean): void; reload(): void
  onPrompt(slot: Slot, text: string): void
  onDescription(slot: Slot, text: string): void
  onAssignFrame(slot: Slot): void
  shots: GenerationCanvasNode[]; usageByShot: ReadonlyMap<string, BlockingShotUsage>
}

export function SceneBlockingGeneration({ projectId, sceneId, draft, snapshot, dirty, preparing, prepareError, act, save, onDrawing, reload, onPrompt, onDescription, onAssignFrame, shots, usageByShot }: Props) {
  const api = getDesktopBridge()?.blockingGeneration
  const [job, setJob] = useState<BlockingGenerationJob>()
  const [jobError, setJobError] = useState('')
  const [listVersion, setListVersion] = useState(0)
  const [loaded, setLoaded] = useState(false)
  const [replace, setReplace] = useState<BlockingGenerationRequest['replace']>()
  const [useNewPrompt, setUseNewPrompt] = useState(true)
  const [previewIssue, setPreviewIssue] = useState('')
  useEffect(() => {
    if (!api) return
    let mounted = true, received = false
    const unsubscribe = api.onChanged(value => {
      if (value.projectId !== projectId || value.sceneId !== sceneId) return
      received = true; setJob(value); setLoaded(true); setJobError('')
    })
    void api.list({ projectId }).then(list => {
      if (mounted && !received) { setJob(list.find(value => value.sceneId === sceneId)); setLoaded(true); setJobError('') }
    }).catch(error => { if (mounted && !received) setJobError(error instanceof Error ? error.message : String(error)) })
    return () => { mounted = false; unsubscribe() }
  }, [api, projectId, sceneId, listVersion])
  const running = !!job && ['queued', 'preparing', 'running'].includes(job.status)
  useEffect(() => { onDrawing(running) }, [running, onDrawing])

  const slots: Slot[] = draft.movement.trim() ? ['A', 'B'] : ['A']
  const changedFrame = (part: Slot) => {
    const previous = snapshot.record?.[part]
    if (!dirty || previous && isFirstBlockingDescription(previous, draft[part])) return false
    return JSON.stringify(draft[part]) !== JSON.stringify(previous)
  }
  const aChanged = changedFrame('A')
  const dependsOnA = !!snapshot.record?.B.image?.referenceImageKey
  const ready = { A: snapshot.readyA && !aChanged, B: snapshot.readyB && !(dependsOnA && aChanged) && !changedFrame('B') && draft.movement === snapshot.record?.movement }
  const missing = slots.filter(part => !ready[part])
  const replacement = replace && !dirty && ready[replace.slot] && snapshot.record?.[replace.slot].image?.mediaKey === replace.mediaKey ? replace : undefined
  const { model, modelInputs, picker } = useBlockingImageModel(replacement ? [replacement.slot] : missing)
  const hasPrompts = missing.every(part => draft[part].prompt.trim())
  const recoverable = job?.status === 'recoverable'
  const missingScript = prepareError === missingBlockingScript
  const issue = jobError || (!missingScript && prepareError) || ((!running && job?.error) || '')
  const status = preparing || job?.status === 'preparing' ? '正在根据本场剧本准备绘图提示词…'
    : running ? (job?.slot ? '正在生成' + partNames[job.slot] + '图…' : '站位图已排队…')
    : recoverable ? '上次任务的结果待取回。' : !missing.length ? '本场站位图已保存。'
    : !api ? '当前桌面端未连接生图服务，可手动调整或导入图片。' : ''
  async function previewReplacement(slot: Slot, mediaKey: string) {
    const target: NonNullable<BlockingGenerationRequest['replace']> = { slot, mediaKey }
    setPreviewIssue(''); setUseNewPrompt(true)
    if (api?.previewLocalDraft && draft[slot].promptOrigin === 'local') {
      try {
        const preview = await api.previewLocalDraft({ projectId, sceneId })
        if (preview.revision !== snapshot.record?.revision) throw new Error('本场已有更新，请重新打开。')
        const frame = preview[slot]
        if (frame && (frame.prompt !== draft[slot].prompt || frame.description !== draft[slot].description)) {
          const colors = Object.fromEntries((preview.roleIds || []).flatMap(id => preview.colors?.[id] ? [[id, preview.colors[id]]] : []))
          target.draft = { ...frame, revision: preview.revision, colors }
        }
      } catch (error) {
        const detail = (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (?:Error: )?/u, '')
        setPreviewIssue('未能更新提示词，可用原提示词重绘。' + detail)
      }
    }
    setReplace(target)
  }
  async function submit() {
    if (!api || running) return
    if (recoverable) { setJob(await api.recover({ projectId, sceneId })); return }
    if (!model?.vendor || !modelInputs) return
    const current = dirty ? await save() : snapshot
    if (current.sourceIssue) throw new Error(current.sourceIssue)
    const targets = replacement ? [replacement.slot] : missing.filter(part => part === 'A' ? !current.readyA : current.record?.movement && !current.readyB)
    if (!targets.length) return
    const grantId = await mintSpendGrant(targets.map(part => blockingGenerationNodeId(sceneId, part)), 1)
    const selection = replacement && (useNewPrompt ? replacement : { slot: replacement.slot, mediaKey: replacement.mediaKey })
    setJob(await api.start({ projectId, sceneId, vendor: model.vendor, modelKey: model.value, modelInputs, slots: targets, grantId, ...(selection && { replace: selection }) }))
    setReplace(undefined)
  }
  return <section className="blocking-generation" aria-label="生成本场站位图">
    {missingScript ? <p role="status">未找到本场剧本。可以直接填写绘图提示词，或切换到「手动排位与导入」。</p> :
      !preparing && <p>本场的镜头可以共用同一套人物位置。{slots.length === 2 ? '先画开场，再参考开场图画出人物移动后的位置。' : '人物位置有变化时，可在「手动排位与导入」中添加走位。'}</p>}
    <div className="blocking-frame-list">
      {slots.map(part => {
        const frame = draft[part]
        const image = snapshot.record?.[part].image
        const description = describeFrame(frame)
        const prior = snapshot.record?.[part]
        const needsDescription = !prior || !describeFrame(prior)
        const inProgress = running && job?.slot === part
        const assigned = shots.flatMap(shot => {
          const points = usageByShot.get(shot.id)?.endpoints
          if (!points) return []
          const sides = (['start', 'end'] as const).filter(side => !points[side].unavailable && points[side].slot === part)
          return sides.length ? [{ id: shot.id, name: (shot.title || shot.id) + ' · ' + sides.map(side => side === 'start' ? '开场' : '结尾').join('和') }] : []
        })
        return <section key={part} className="blocking-frame" aria-label={partNames[part]}>
          <div className="blocking-frame-heading"><h3>{partNames[part]}</h3><small>{inProgress ? '生成中' : ready[part] ? '已保存' : frame.prompt.trim() ? '待生成' : ''}</small></div>
          {image && (ready[part] || dirty || snapshot.sourceIssue) && <img alt={alt[part]} src={image.url} />}
          {description && !dirty && !snapshot.sourceIssue && <button type="button" className="blocking-use-frame"
            disabled={running || preparing} onClick={() => onAssignFrame(part)}>将站位文字用于镜头</button>}
          {!!assigned.length && <details className="blocking-frame-usage">
            <summary>用于 {assigned.length} 个视频节点</summary>
            <ul>{assigned.map(({ id, name }) => <li key={id}>{name}</li>)}</ul>
          </details>}
          {!needsDescription && description && (description.length <= 110 ? <p className="blocking-frame-description">{description}</p> :
            <details className="blocking-description"><summary>{description.slice(0, 86)}…</summary><p>{description}</p></details>)}
          <details className="blocking-prompt" open={!preparing && !ready[part] && !prior?.prompt.trim()}>
            <summary>{partNames[part]}图的提示词</summary>
            {frame.promptOrigin === 'local' && frame.prompt === snapshot.record?.[part].prompt && <small>根据本场剧本和站位资料整理，可直接修改。</small>}
            <textarea aria-label={partNames[part] + '绘图提示词'} rows={5} maxLength={100000} value={frame.prompt}
              disabled={preparing || running || recoverable}
              placeholder={preparing ? '正在准备本场提示词…' : '例如：餐厅里，小林站在门口面向圆桌，阿远坐在桌子右侧。'}
              onChange={e => onPrompt(part, e.target.value)} />
            {frame.prompt.trim() && blockingLineArtPrompt(frame.prompt) !== frame.prompt && <details className="blocking-request-preview">
              <summary>查看实际出图提示词（全图线稿）</summary>
              <p>{blockingLineArtPrompt(frame.prompt)}</p>
            </details>}
          </details>
          {needsDescription && !preparing && <label>视频站位说明{!ready[part] && '（选填）'}
            <textarea rows={2} aria-label={partNames[part] + '视频站位说明'} maxLength={16000} value={frame.description}
              disabled={running || recoverable} placeholder="写下人物的位置和朝向，保存后可用于视频镜头。"
              onChange={e => onDescription(part, e.target.value)} />
          </label>}
          {ready[part] && image && !!frame.prompt.trim() && api && !dirty && !running && !recoverable && !replacement &&
            <button type="button" className="blocking-replace" onClick={() => void act(() => previewReplacement(part, image.mediaKey))}>重新生成{imageNames[part]}</button>}
        </section>
      })}
    </div>
    {issue && <div className="blocking-generation-issue"><p role="alert">{issue}</p>
      {jobError && <button type="button" onClick={() => setListVersion(value => value + 1)}>重新查询任务</button>}
      {prepareError && !hasPrompts && <button type="button" onClick={reload}>重新准备提示词</button>}
    </div>}
    {status && <p role="status">{status}{running && ' 关闭窗口后可回来查看。'}</p>}
    {missingScript && !hasPrompts && <button type="button" className="blocking-retry" onClick={reload}>重新读取剧本</button>}
    {replacement && !running && !recoverable && <>
      {previewIssue && <p role="status">{previewIssue}</p>}
      {replacement.draft && <div className="blocking-replace-prompt">
        <label><input type="checkbox" checked={useNewPrompt} onChange={event => setUseNewPrompt(event.target.checked)} />使用按本场剧本更新的提示词</label>
        <details><summary>查看更新后的提示词</summary><p>{blockingLineArtPrompt(replacement.draft.prompt)}</p></details>
      </div>}
      <small>{replacement.slot === 'A' && dependsOnA ? '开场图更新后，需要用新图补生成走位后图。' : '新图生成成功后会替换这张图。'}</small>
    </>}
    {(missing.length > 0 || recoverable || running || replacement) && <div className="blocking-draw-controls">
      {!recoverable && !running && api && picker}
      <div className="blocking-draw-actions">
      {replacement && !running && !recoverable && <button type="button" onClick={() => setReplace(undefined)}>取消重绘</button>}
      <button type="button" className="blocking-draw" onClick={() => void act(submit)}
        disabled={!api || !loaded || running || preparing || !!snapshot.sourceIssue || (!recoverable && (!model || !replacement && (!hasPrompts || !!prepareError && !dirty)))}>
        {recoverable ? '取回上次生成结果' : running ? '生成中…' : preparing ? '正在准备…'
          : replacement ? '确认重新生成' + imageNames[replacement.slot] + '（1 张）'
          : missing.length < slots.length ? '补生成' + partNames[missing[0]] + '图（1 张）' : '生成本场站位图（' + missing.length + ' 张）'}
      </button>
      </div>
    </div>}
  </section>
}
