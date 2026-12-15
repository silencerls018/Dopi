import { useBlockingAssistantTask, blockingTaskVideo, type BlockingAssistantTask } from '../../dramaAssets/blockingAssistantTask'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { ShotBlockingModelPicker } from './ShotBlockingModelPicker'

type Props = {
  task: BlockingAssistantTask
  assistant: string
  disabled: boolean
  send(task: BlockingAssistantTask): boolean
}

export function BlockingAssistantTaskCard({ task, assistant, disabled, send }: Props) {
  const { shot } = task
  const video = useGenerationCanvasStore(state => shot && blockingTaskVideo(state.nodes, shot.nodeId))
  const issue = !shot ? '' : !video ? '原视频节点已移除，请重新选择镜头。'
    : video.locked ? '请先解锁视频节点。' : !video.prompt?.trim() ? '请先补充本镜的提示词。' : ''
  function clear() {
    if (useBlockingAssistantTask.getState().pending === task) useBlockingAssistantTask.setState({ pending: null })
  }
  return <section className={shot ? 'canvas-assistant__shot-task' : 'canvas-assistant__blocking-task'}
    aria-label={shot ? '待发送的本镜站位任务' : '待发送的全剧站位任务'}>
    {shot ? <>
      <strong>为本镜画站位图</strong>
      {video && <div>{video.title || '未命名视频节点'}</div>}
      {issue ? <small role="status">{issue}</small> : <>
        <small>按本镜提示词绘制或复用站位图，并关联到「素材引用」。</small>
        <ShotBlockingModelPicker draft={task.text} onChange={text => useBlockingAssistantTask.setState({ pending: { ...task, text } })} />
      </>}
    </> : <div><strong>补全全剧站位</strong><small>沿用已存结果，只准备缺失的提示词和图片草稿。</small></div>}
    <button type="button" disabled={disabled || !!issue} onClick={() => {
      if (useBlockingAssistantTask.getState().pending === task && send(task)) clear()
    }}>发送给{assistant}</button>
    <button type="button" onClick={clear}>取消</button>
  </section>
}
