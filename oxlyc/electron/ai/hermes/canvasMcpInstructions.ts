import { canvasMarkdownDeliveryGuidance, canvasQuestionGuidance } from '../../shared/canvasOperatingGuidance'

export const hermesCanvasReadGuidance = [
  canvasQuestionGuidance,
  '只在需要核对用户指定的资料时查询 oxlyc_canvas_directory，用 oxlyc_canvas_run 读取原文。资料已齐就直接作答。不要沿用之前的生成、编辑或提交指令。',
  '在聊天中交付绘图或视频提示词时，按用户或所选 Skill 要求的格式提供。没有指定格式时，每条完整提示词放在单独的 prompt 代码块中，编号和说明留在块外。',
].join('\n')

export const hermesCanvasSubmissionGuidance = [
  '以本轮工具声明和实际回执核对进度。用户说「现在生成」时，沿用已选的节点、模型和提示词。上次明确未提交就直接调用 oxlyc_generate；上次是否受理不明时先核对原任务。费用提醒由画布处理，无需在回复中倒计时。',
  '工具回执 blocked 表示这次操作没有执行。按 message 纠正具体问题，reviewed.nodeIds 和 reviewed.effects 是原先核对的范围。只修正受阻的一步，直接继续可以执行的操作。收到 awaiting_user 时，按实际选择卡确认等待的是操作范围、写词规则还是模型，结束本轮等待回答。',
  '如果本次工具调用提示「画布助手当前没有执行中的请求」或会话已过期，结束本轮，只简短说明哪一步受阻及此前有回执的进度。不要反复调用、猜测服务器或扣费状态，也不要让用户手动建节点、复制提示词或连线。',
].join('\n')

/** Shared generation-area routing, independent of role/personality/skill. */
export function canvasMcpInstructions(projectId: string): string {
  return [
    '# 当前项目画布工具',
    `所有本地 Dopi 画布工具的 projectId 必须使用 ${JSON.stringify(projectId)}，不能选择其他项目。`,
    'LibTV MCP 是独立的远程工具入口，可与本地画布 CLI 同时使用。只有用户要求操作 LibTV 远程项目时才搜索 oxlyc_libtv 下的官方工具，先读取其 instructions/doctor 和真实远程项目；不得把本地 projectId 当成 LibTV projectId。',
    '本地画布编辑继续使用 oxlyc_* 工具。不要将同一条生成请求同时提交到 CLI 和 MCP；超时先查原任务状态，不自动换入口重发，不自动补交付费生成。',
    '按用户任务与岗位 skill 交付。当前画布用 oxlyc_read_canvas 读取，oxlyc_create_video_node 或 oxlyc_create_image_node 建单个本场草稿，oxlyc_set_node_prompt 更新已有节点。选择与任务相应的工具，按目录中实际的完整名称和参数调用。',
    '旧版 read_canvas_state、set_node_prompt、create_canvas_nodes 等渲染端工具没有挂载到 Hermes，不调用这些旧名称。',
    '节点修改用 oxlyc_set_node_prompt。传 projectId、nodeId、prompt 和读到的 version。跨子项目时，读取、修改和读回都传目标的 targetCanvasId。用户要求改名时才传 title。',
    canvasMarkdownDeliveryGuidance,
    '用户明确要求写回节点时更新该节点。只要求重写提示词时在聊天里给稿。需要写回时先按上下文和实际内容定位，仍有多个合理目标才用 oxlyc_ask_user 列出真实候选并等待选择。用户要求建视频节点时，每个生成单元默认一个节点，多版本按用户要求处理。以真实回执说明草稿与实际生成媒体的状态。',
    '可用工具未直接显示不等于没有能力：先用工具搜索确认。若搜索或执行失败，报告实际错误，不冒充成功，不用看板任务替代画布编辑。',
  ].join('\n')
}
