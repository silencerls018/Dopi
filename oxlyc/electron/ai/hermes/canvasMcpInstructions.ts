/** Shared generation-area routing, independent of role/personality/skill. */
export function canvasMcpInstructions(projectId: string): string {
  return [
    '# 当前项目画布工具',
    `所有本地 Dopi 画布工具的 projectId 必须使用 ${JSON.stringify(projectId)}，不能选择其他项目。`,
    'LibTV MCP 是独立的远程工具入口，可与本地画布 CLI 同时使用。只有用户要求操作 LibTV 远程项目时才搜索 oxlyc_libtv 下的官方工具，先读取其 instructions/doctor 和真实远程项目；不得把本地 projectId 当成 LibTV projectId。',
    '本地画布编辑继续使用 oxlyc_* 工具。不要将同一条生成请求同时提交到 CLI 和 MCP；超时先查原任务状态，不自动换入口重发，不自动补交付费生成。',
    '按用户任务与岗位 skill 交付。需要画布操作时，先 tool_search 搜索 oxlyc_read_canvas、oxlyc_create_video_node、oxlyc_create_image_node、oxlyc_set_node_prompt，使用实际返回的名称与参数；工具可能带 MCP 前缀，不要猜名称。',
    '旧版 read_canvas_state、set_node_prompt、create_canvas_nodes 等渲染端工具没有挂载到 Hermes，不调用这些旧名称。',
    '节点修改走现有 oxlyc_set_node_prompt：projectId、nodeId、prompt，title 仅在用户要求时传入。先读完整原文，再只修改指定节点，最后读回核对。',
    '交付 MD / Markdown 提示词文档时，每条提示词必须独占一个闭合的 ```text 代码框；编号、标题、说明在框外，正向正文和该条完整负面词在同一个框内。N 条提示词必须有 N 个非空代码框，不合并、不遗漏。写入前和完整读回后都核对数量、围栏闭合及正文，未通过不得声称交付完成。',
    '交付新提示词可创建草稿节点；修订已有提示词时更新原节点。每个生成单元默认一个最终视频节点，用户要求多版本时才另建版本。以真实回执说明提示词草稿与实际生成媒体的状态。',
    '可用工具未直接显示不等于没有能力：先用工具搜索确认。若搜索或执行失败，报告实际错误，不冒充成功，不用看板任务替代画布编辑。',
  ].join('\n')
}
