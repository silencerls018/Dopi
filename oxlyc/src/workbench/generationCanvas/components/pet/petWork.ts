import React from 'react'
import type { WorkbenchAiMessage } from '../../../ai/workbenchAiTypes'
import { shotQuestionSpec } from '../../agent/pendingShotModelQuestion'

const labels = {
  idle: ['陪你聊聊', 'Listening'], thinking: ['思考中', 'Thinking'],
  reading: ['查阅中', 'Reading'], writing: ['写回复', 'Writing'],
  creating: ['创作中', 'Creating'], working: ['处理中', 'Working'], waiting: ['等你选择', 'Your choice'],
  done: ['有新回复', 'New reply'], error: ['遇到问题了', 'Needs attention'],
} as const

export type PetWorkPhase = keyof typeof labels
export const petWorkLabel = (phase: PetWorkPhase, en: boolean) => labels[phase][en ? 1 : 0]
export const petWorking = (phase: PetWorkPhase) =>
  phase === 'thinking' || phase === 'reading' || phase === 'writing' || phase === 'creating' || phase === 'working'

const cues = {
  canvas: ['读取画布', 'Reading canvas'], models: ['查询模型', 'Checking models'],
  assets: ['核对素材', 'Checking assets'], attachment: ['读附件', 'Reading attachment'],
  skill: ['查阅技能', 'Reading skill'], find: ['查找节点', 'Finding nodes'],
  directory: ['查找工具', 'Finding tools'], generate: ['生成素材', 'Generating media'],
  imageNode: ['建图片节点', 'Adding image node'], videoNode: ['建视频节点', 'Adding video node'],
  blocking: ['处理站位', 'Scene blocking'], prompt: ['处理提示词', 'Working on prompts'],
  layout: ['整理画布', 'Arranging canvas'], connect: ['连接节点', 'Connecting nodes'],
  group: ['整理分组', 'Grouping assets'], nodes: ['添加节点', 'Adding nodes'],
  edit: ['编辑画布', 'Editing canvas'], remove: ['处理删除', 'Handling removal'],
  control: ['调整画布', 'Adjusting canvas'], scenes: ['管理场次', 'Managing scenes'],
  script: ['分析剧本', 'Analyzing script'], storyboard: ['规划分镜', 'Storyboarding'],
  camera: ['设计运镜', 'Camera planning'], check: ['核对范围', 'Checking scope'],
  install: ['安装技能', 'Installing skill'], count: ['统计字数', 'Counting characters'],
} as const
export type PetWorkCue = keyof typeof cues
export const petCueLabel = (cue: PetWorkCue, en: boolean) => cues[cue][en ? 1 : 0]

// Use the exact operation from the running receipt, never the prompt, translated
// label or an expected result. Adding an image node does not mean generating it.
const tools = new Map<string, [PetWorkPhase, PetWorkCue]>([
  ['oxlyc_read_canvas', ['reading', 'canvas']], ['read_canvas_state', ['reading', 'canvas']],
  ['oxlyc_list_models', ['reading', 'models']], ['oxlyc_video_asset_catalog', ['reading', 'assets']],
  ['oxlyc_read_chat_attachment', ['reading', 'attachment']], ['oxlyc_find_canvas_nodes', ['reading', 'find']],
  ['oxlyc_load_canvas_skill', ['reading', 'skill']], ['oxlyc_read_draft_skill', ['reading', 'skill']],
  ['oxlyc_read_skill_resource', ['reading', 'skill']], ['oxlyc_canvas_directory', ['reading', 'directory']],
  ['oxlyc_resolve_canvas_request', ['reading', 'check']], ['oxlyc_count_prompt_characters', ['reading', 'count']],
  ['oxlyc_drama_analysis', ['reading', 'script']], ['oxlyc_install_canvas_skill', ['working', 'install']],
  ['oxlyc_generate', ['creating', 'generate']], ['run_generation_batch', ['creating', 'generate']],
  ['oxlyc_create_image_node', ['creating', 'imageNode']], ['oxlyc_create_video_node', ['creating', 'videoNode']],
  ['oxlyc_scene_blocking', ['creating', 'blocking']], ['create_staging_reference', ['creating', 'blocking']],
  ['propose_storyboard_plan', ['creating', 'storyboard']], ['create_camera_move', ['creating', 'camera']],
  ['oxlyc_asset_prompt_rewrite', ['creating', 'prompt']], ['oxlyc_set_node_prompt', ['working', 'prompt']],
  ['set_node_prompt', ['working', 'prompt']], ['oxlyc_scene_canvas', ['working', 'scenes']],
  ['oxlyc_organize_canvas', ['working', 'layout']], ['tidy_canvas', ['working', 'layout']],
  ['oxlyc_connect_nodes', ['working', 'connect']], ['connect_canvas_edges', ['working', 'connect']],
  ['oxlyc_create_asset_groups', ['working', 'group']], ['oxlyc_edit_canvas', ['working', 'edit']],
  ['oxlyc_add_nodes', ['working', 'nodes']], ['create_canvas_nodes', ['working', 'nodes']],
  ['oxlyc_delete_nodes', ['working', 'remove']], ['delete_canvas_nodes', ['working', 'remove']],
  ['oxlyc_delete_subprojects', ['working', 'remove']], ['oxlyc_canvas_control', ['working', 'control']],
])

function workSignal(message: WorkbenchAiMessage | undefined, busy: boolean, choice: boolean): [PetWorkPhase, PetWorkCue?] {
  if (choice) return ['waiting']
  if (busy) {
    if (message?.role !== 'assistant' || message.status === 'cancelled' || message.status === 'error' || message.status === 'done') {
      return ['thinking']
    }
    const activities = message.canvasActivity
    if (activities) for (let i = activities.length - 1; i >= 0; i--) {
      const row = activities[i]
      if (!row.kind && row.status === 'running') return tools.get(row.toolName) ?? ['working']
    }
    return [(message.status === 'streaming' || message.status === 'pending') && message.content.trim() ? 'writing' : 'thinking']
  }
  if (message?.status === 'error' || message?.truncated) return ['error']
  return [message?.status === 'done' ? 'done' : 'idle']
}

export function petWorkPhase(message: WorkbenchAiMessage | undefined, busy: boolean, choice: boolean): PetWorkPhase {
  return workSignal(message, busy, choice)[0]
}

export function petWorkCue(message: WorkbenchAiMessage | undefined, busy: boolean, choice: boolean): PetWorkCue | undefined {
  return workSignal(message, busy, choice)[1]
}

export function petQuestions(messages: WorkbenchAiMessage[], after: number, canvasId: string, scoped = false) {
  const request = messages[after]
  const requestedCanvas = request?.role === 'user' ? request.canvasRequest?.canvasId : undefined
  return messages.slice(after + 1).flatMap(message => {
    if (message.role !== 'assistant' || message.status === 'cancelled' || message.status === 'error') return []
    return (message.canvasActivity ?? []).flatMap(activity => {
      const q = activity.kind === 'question' && activity.question
      if (!q || q.answer || shotQuestionSpec(q) || activity.status !== 'done') return []
      const origin = q.originCanvasId ?? q.directionCanvasId ?? activity.targetCanvasId ?? requestedCanvas
      // Legacy Hermes threads are shared across canvases. Without an origin
      // only a canvas-specific thread or a live, scoped turn can claim it.
      return (origin ? origin === canvasId : scoped) ? [{ message, question: q }] : []
    })
  })
}

// Results are one-shot notifications. Unanswered questions belong to the
// active conversation even when its live turn has already ended.
export function usePetDelivery({ enabled, scope, last, busy, choiceKey, collapsed, floating, onWork }: {
  enabled: boolean; scope: string; last?: WorkbenchAiMessage; busy: boolean; choiceKey?: string
  collapsed: boolean; floating: boolean; onWork?: (phase: PetWorkPhase, cue?: PetWorkCue) => void
}) {
  const [delivery, setDelivery] = React.useState<{ scope: string; id: string; read?: boolean }>()
  const [choiceView, setChoiceView] = React.useState<{ key: string; minimized: boolean }>()
  const track = React.useCallback((scope: string, id: string) => setDelivery({ scope, id }), [])
  const read = React.useCallback(() => setDelivery(d => d && !d.read ? { ...d, read: true } : d), [])
  const current = enabled && delivery?.scope === scope && delivery.id === last?.id
  const id = last?.id
  // A manual dismissal belongs only to the current presentation. Switching
  // between chat, sidebar and canvas brings back any unanswered tickets.
  const question = enabled && choiceKey ? JSON.stringify([scope, choiceKey, collapsed, floating]) : undefined
  const activeView = choiceView?.key === question ? choiceView : undefined
  const minimized = !!activeView?.minimized
  const [phase, cue] = enabled && (busy || current || question) ? workSignal(last, busy, !!question) : ['idle'] as const
  const settled = phase === 'done' || phase === 'error'
  React.useLayoutEffect(() => {
    if (!enabled || (delivery && scope !== delivery.scope)) setDelivery(undefined)
    if (enabled && busy && id && !current) track(scope, id)
    if (current && !collapsed && settled) read()
    if (choiceView && !activeView) setChoiceView(undefined)
  }, [enabled, scope, busy, id, current, collapsed, settled, delivery, track, read, choiceView, activeView])
  const close = React.useCallback(() => {
    if (question) setChoiceView({ key: question, minimized: true })
    else read()
  }, [question, read])
  const action = minimized && collapsed ? 'idle' : phase
  React.useLayoutEffect(() => { onWork?.(action, cue) }, [onWork, action, cue])
  const restore = () => { if (question) setChoiceView({ key: question, minimized: false }) }
  return { phase, cue, track, close, minimized, restore, restored: activeView?.minimized === false,
    present: !!question || (collapsed && current && !delivery?.read && settled) }
}
