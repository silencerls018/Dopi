import { CANVAS_INTENT_TOOL } from './canvasRequestIntent'

export const ORGANIZE_CANVAS_TOOL = 'oxlyc_organize_canvas'

export const organizeCanvasGuidance =
  '用户说“整理画布”或按制作流程整理整张画布时，先用 ' + CANVAS_INTENT_TOOL +
  ' 核对本轮用户原话、当前整张画布和 effects=["layout"]，省略 nodeIds。核对成功后用 ' + ORGANIZE_CANVAS_TOOL +
  '，参数 {}，默认按制作流程从左到右排，同一作品的轮次向下排。只有明确按类型或类别整理时传 {"mode":"type"}。' +
  '宿主检查整理前后的重叠，一次提交。仅整理时只移动位置，保留空节点、内容、连线和原分组，不增删或改名。按成功回执的 message 简述移动情况、因锁定或任务跳过的对象及剩余重叠，限一两行。' +
  '指定选区、个别节点、特定分组、单一分类、自定义顺序或新建分组时，按目标核对节点范围，使用局部布局或分组操作，禁止改为整图整理。'

// Exact pre-mode description retained for the saved native tool catalog migration.
export const previousOrganizeCanvasDescription = '将本轮绑定的整张画布按已有节点分类排版。一轮完成，回执包含实际移动数、锁定数和各分类数量。只需空参数。局部整理或指定节点顺序使用 oxlyc_edit_canvas。'

const organizeMode = {
  type: 'string', enum: ['flow', 'type'],
  description: '默认 flow 按制作流程整理，明确按素材类型整理时才选 type。',
} as const

export const organizeCanvasDescription = '整理当前整张画布，默认按制作流程或指定按类型排版。保留原分组和空节点，固定锁定、任务中的节点和所属分组，报告实际移动、跳过和重叠情况。局部整理使用 oxlyc_edit_canvas。'

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** The user-visible activity and the model receive the same short, factual report. */
export function canvasLayoutReport(result?: Record<string, unknown>): string | undefined {
  if (!result) return
  const { movedCount, lockedCount, busyCount = 0, fixedGroupMemberCount = 0, overlapCount = 0, skippedGroupNames } = result
  if (!isCount(movedCount) || !isCount(lockedCount) || !isCount(busyCount) ||
      !isCount(fixedGroupMemberCount) || !isCount(overlapCount)) return
  const reasons = [
    lockedCount && `${lockedCount} 个已锁定`,
    busyCount && `${busyCount} 个有未完成任务`,
    fixedGroupMemberCount && `${fixedGroupMemberCount} 个随组保留`,
  ].filter(Boolean)
  const names = Array.isArray(skippedGroupNames)
    ? skippedGroupNames.filter((name): name is string => typeof name === 'string' && !!name.trim()) : []
  const groups = names.slice(0, 2).map(name => '「' + name.replace(/\s+/gu, ' ').trim().slice(0, 30) + '」').join('、')
  const skipped = groups ? '，涉及' + groups + (names.length > 2 ? '等分组' : '分组') : ''
  const details = reasons.length ? `。原位保留 ${lockedCount + busyCount + fixedGroupMemberCount} 个（${reasons.join('，')}）` : ''
  const overlap = overlapCount ? `。仍有 ${overlapCount} 处重叠${reasons.length ? '，已保留受保护的位置' : '，请检查画布'}` : ''
  const changed = movedCount ? `已移动 ${movedCount} 个节点` : '未移动节点'
  return `${changed}${details}${skipped}${overlap}。`
}

export const organizeCanvasTool = {
  name: ORGANIZE_CANVAS_TOOL,
  method: 'canvas.edit',
  description: organizeCanvasDescription + '先用 ' + CANVAS_INTENT_TOOL + ' 核对整张画布的 layout 范围。',
  inputSchema: { type: 'object', properties: { projectId: { type: 'string' }, mode: organizeMode }, additionalProperties: false },
  build: ({ projectId, mode = 'flow', ...args }: Record<string, unknown>) => {
    if (Object.keys(args).length) throw new Error('此操作仅支持整张当前画布。局部整理请用 oxlyc_edit_canvas 指定目标节点。')
    if (mode !== 'flow' && mode !== 'type') throw new Error('整理方式仅支持 flow（制作流程）或 type（素材类型）。')
    return { projectId, operations: [{ type: 'organize_by_category', mode }] }
  },
} as const
