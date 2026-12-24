import type { CreationCanvasAction, CreationCanvasProposal } from '../../../../electron/shared/creationAgent'
import type { GenerationCanvasState } from '../../generationCanvas/store/canvasStoreTypes'
import type { CanvasPreview } from './canvasAgent'
import { canvasNodeLabel, canvasText as t } from './canvasLanguage'

type NodeKind = 'image' | 'video' | 'text'
type Current = () => { canvasId: string; canvas: GenerationCanvasState }
type Preview = (proposal: CreationCanvasProposal) => CanvasPreview
type LocalResponse = { text: string; preview?: CanvasPreview }

const kinds: Record<string, NodeKind> = {
  文本: 'text', 文字: 'text', 图片: 'image', 图像: 'image', 视频: 'video',
  text: 'text', image: 'image', video: 'video',
}

const countZh = /^(?:请问|帮我数一下|看一下)?(?:当前|这个)?画布(?:上|中|里)?(?:现在|目前|一共|总共)?有?(?:多少个?|几个)(文本|文字|图片|图像|视频)?节点[?？。!！]?$/u
const countEn = /^how many (?:(text|image|video) )?nodes (?:are (?:there )?)?(?:on|in) (?:the |this |my )?(?:current )?canvas\??$/iu
const addZh = /^(?:请)?(?:帮我|给我)?(?:在(?:当前)?画布(?:上|里|中)?)?(?:新建|创建|添加|新增)(?:一个|个|1个)?(?:空白的?|空的?)?(文本|文字|图片|图像|视频)节点(?:[，,。\s]*(?:内容|正文|提示词)\s*(?:是|为|[：:])\s*([\s\S]+)|[。!！]?)$/u
const addEn = /^(?:please )?(?:create|add|make) (?:an? |one )?(?:blank |empty )?(text|image|video) node(?: on (?:the |my |this )?(?:current )?canvas)?(?:[,\s]+(?:with )?(?:prompt|content|text)\s*[:=]\s*([\s\S]+)|[.!]?)$/iu
const replaceSelected = /^(?:请)?(?:帮我)?(?:把|将)(?:当前)?选中(?:的)?节点(?:的)?(?:提示词|内容)(?:改成|改为|换成|替换为)[：:]?\s*([\s\S]+)$/u
const focusSelected = /^(?:请)?(?:帮我)?(?:定位到?|跳转到|找到)(?:画布上)?(?:当前)?选中(?:的)?节点[。!！]?$/u
const replaceSelectedEn = /^(?:please )?(?:change|replace|set) (?:the )?selected node(?:'s)? (?:prompt|text|content) (?:to|with)\s+([\s\S]+)$/iu
const focusSelectedEn = /^(?:please )?(?:show|focus on|locate) (?:the )?selected node(?: on the canvas)?[.!]?$/iu

/** Only whole, explicit commands run locally. Unmatched conversation never opens the canvas. */
export function localCanvasCommand(message: string, current: Current, preview: Preview): LocalResponse | undefined {
  const text = message.trim()
  const count = countZh.exec(text) ?? countEn.exec(text)
  if (count) {
    const { canvas } = current()
    const kind = kinds[count[1]?.toLowerCase()]
    const n = kind ? canvas.nodes.filter(node => node.kind === kind).length : canvas.nodes.length
    const label = kind ? canvasNodeLabel(kind) : t('节点', 'node')
    return { text: t('当前画布有 ' + n + ' 个' + label + '。', 'The current canvas has ' + n + ' ' + label + (n === 1 ? '.' : 's.')) }
  }

  const add = addZh.exec(text) ?? addEn.exec(text)
  const replace = replaceSelected.exec(text) ?? replaceSelectedEn.exec(text)
  const focus = focusSelected.test(text) || focusSelectedEn.test(text)
  if (!add && !replace && !focus) return
  const { canvasId, canvas } = current()
  let action: CreationCanvasAction
  if (add) {
    const kind = kinds[add[1].toLowerCase()]
    action = { type: 'create', kind, title: canvasNodeLabel(kind), prompt: add[2]?.trim() ?? '' }
  } else {
    if (canvas.selectedNodeIds.length !== 1) {
      return { text: t('请先在画布选中一个节点。', 'Select a single canvas node first.') }
    }
    const nodeId = canvas.selectedNodeIds[0]
    action = replace ? { type: 'update', nodeId, prompt: replace[1].trim() } : { type: 'focus', nodeId }
  }
  return {
    text: focus ? t('确认后会打开画布并定位到选中的节点。', 'Confirm to show the selected node on the canvas.')
      : t('确认后会更新画布，不会启动生成任务。', 'Confirm to update the canvas. No generation will run.'),
    preview: preview({ canvasId, actions: [action] }),
  }
}
