import { assertReviewedCanvasAction, readCanvasRequestIntent } from '../../../../electron/shared/canvasRequestIntent'
import { planCanvasLayout } from '../../../../electron/shared/canvasWorkflowLayout'
import { canvasLayoutReport, organizeCanvasTool } from '../../../../electron/shared/organizeCanvasTool'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { requestTidyViewportCheck } from '../../capability/liveCanvasView'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { isWorkbenchProjectPersistenceReady } from '../../project/workbenchProjectSession'
import { withCanvasGestureContext } from '../events/canvasGestureContext'
import { canvasLayoutMetrics } from '../store/canvasLayoutMetrics'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { TidyLayoutMode } from '../store/tidyCanvasLayout'
import type { LocalTask } from './canvasLibraryTask'
import type { TaskInput } from './canvasTaskHistory'

// Match entire commands only. A selection alone does not narrow “整理画布”.
// Anything specifying a subset, a question, a constraint or a second task
// stays on the ordinary assistant path.
const scope = /^(?:当前的?|这张|整个|整张)?画布(?:上?的?全部节点|上的所有节点|布局)?$/u
const action = /^(?:重新|一键)?(?:整理|排版|排列)(?:一下|下|好)?/u
const ordering = /^(?:按照?)(?:素材)?(类别|类型|分类|制作流程|流程)(?:分区)?/u

export function requestedCanvasLayout(text: string): TidyLayoutMode | undefined {
  if (text.length > 100) return
  let command = text.replace(/\s+/gu, '').replace(/[。！!]+$/u, '')
    .replace(/^(?:麻烦你?|请你?)?(?:帮我|帮忙|给我|替我)?/u, '')
  const first = ordering.exec(command)
  if (first) command = command.slice(first[0].length)
  let method = first?.[1]
  if (/^[把将]/u.test(command)) {
    const parts = command.slice(1).match(/^(.*?画布)(.*)$/u)
    if (!parts || !scope.test(parts[1])) return
    let rest = parts[2]
    const second = ordering.exec(rest)
    if (second) {
      if (method) return
      method = second[1]
      rest = rest.slice(second[0].length)
    }
    if (action.exec(rest)?.[0] !== rest) return
  } else {
    const verb = action.exec(command)
    if (!verb) return
    const [canvas, suffix, ...more] = command.slice(verb[0].length).split(/[，,]/u)
    if (more.length || !scope.test(canvas)) return
    if (suffix !== undefined) {
      const second = ordering.exec(suffix)
      if (method || !second || !/^(?:排列|整理|排版)?$/u.test(suffix.slice(second[0].length))) return
      method = second[1]
    }
  }
  return method && !method.endsWith('流程') ? 'type' : 'flow'
}

function active(projectId: string, canvasId: string) {
  const project = useProjectCanvasStore.getState()
  return !!projectId && !!canvasId && getDesktopActiveProjectId() === projectId && project.projectId === projectId &&
    project.activeCanvasId === canvasId && isWorkbenchProjectPersistenceReady(projectId)
}

export function canvasLayoutTask(input: TaskInput): LocalTask | undefined {
  if (input.choice || input.attachedId || input.attachments?.length || !(input.allowLocalLayout ?? !input.fresh)) return
  const mode = requestedCanvasLayout(input.text)
  if (!mode) return
  const { projectId, canvasId, text } = input
  return async ({ report, cancelled }) => {
    if (cancelled()) return ''
    if (!active(projectId, canvasId)) throw new Error('请回到原项目，等画布加载完成后再整理。本次未移动节点。')
    const review = readCanvasRequestIntent({ userQuote: text, target: '当前整张画布', effects: ['layout'] }, text)
    assertReviewedCanvasAction(review, organizeCanvasTool.method, organizeCanvasTool.build({ projectId, mode }))
    const state = useGenerationCanvasStore.getState()
    const { nodes, edges, groups } = state
    const capabilityLayout = canvasLayoutMetrics(nodes, canvasId)
    const { positions, summary } = planCanvasLayout({ nodes, edges, groups, capabilityLayout }, { mode })
    const id = crypto.randomUUID()
    const startedAt = Date.now()
    if (cancelled()) return ''
    if (!active(projectId, canvasId) || useGenerationCanvasStore.getState() !== state)
      throw new Error('画布已有变化，请重新整理。本次未移动节点。')
    if (summary.movedCount) {
      withCanvasGestureContext({ source: 'agent', txnId: id }, () => state.applyLayoutPositions(positions))
      const current = useGenerationCanvasStore.getState()
      if (cancelled()) return ''
      if (!active(projectId, canvasId) || current.nodes.length !== nodes.length || current.nodes.some(node => {
        const point = positions.get(node.id)
        return !point || point.x !== node.position.x || point.y !== node.position.y
      })) throw new Error('排版后画布已有变化，未能确认整理结果。请查看原画布。')
      requestTidyViewportCheck(projectId, canvasId)
    }
    const label = mode === 'type' ? '按类型整理画布' : '按制作流程整理画布'
    const message = nodes.length ? canvasLayoutReport(summary) : '当前画布没有节点，无需整理。'
    if (!message) throw new Error('未能核对整理结果，请查看当前画布。')
    report({ id, toolName: organizeCanvasTool.name, targetCanvasId: canvasId, label,
      status: 'done', startedAt, finishedAt: Date.now(), message })
    return message
  }
}
