import { chatText } from '../../../../electron/shared/canvasChatCopy'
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
  const issue = !shot ? '' : !video ? chatText('原视频节点已移除，请重新选择镜头。', 'This video node was removed. Select a shot again.')
    : video.locked ? chatText('请先解锁视频节点。', 'Unlock the video node first.') : !video.prompt?.trim() ? chatText('请先补充本镜的提示词。', 'Add a prompt for this shot first.') : ''
  function clear() {
    if (useBlockingAssistantTask.getState().pending === task) useBlockingAssistantTask.setState({ pending: null })
  }
  return <section className={shot ? 'canvas-assistant__shot-task' : 'canvas-assistant__blocking-task'}
    aria-label={shot ? chatText('待发送的本镜站位任务', 'Pending blocking task for this shot') : chatText('待发送的全剧站位任务', 'Pending blocking task for all scenes')}>
    {shot ? <>
      <strong>{chatText('为本镜画站位图', 'Create a blocking diagram for this shot')}</strong>
      {video && <div>{video.title || chatText('未命名视频节点', 'Untitled video node')}</div>}
      {issue ? <small role="status">{issue}</small> : <>
        <small>{chatText('按本镜提示词绘制或复用站位图，并关联到「素材引用」。', 'Draw or reuse a diagram based on this shot’s prompt, then link it under asset references.')}</small>
        <ShotBlockingModelPicker draft={task.text} onChange={text => useBlockingAssistantTask.setState({ pending: { ...task, text } })} />
      </>}
    </> : <div><strong>{chatText('补全全剧站位', 'Complete blocking for all scenes')}</strong><small>{chatText('沿用已存结果，只准备缺失的提示词和图片草稿。', 'Keep saved results and prepare only missing prompts and image drafts.')}</small></div>}
    <button type="button" disabled={disabled || !!issue} onClick={() => {
      if (useBlockingAssistantTask.getState().pending === task && send(task)) clear()
    }}>{chatText('发送给', 'Send to ')}{assistant}</button>
    <button type="button" onClick={clear}>{chatText('取消', 'Cancel')}</button>
  </section>
}
