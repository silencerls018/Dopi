const canvasToolLabels: Record<string, string> = {
  oxlyc_scene_canvas: '正在整理场次画布',
  oxlyc_video_asset_catalog: '正在核对视频引用的项目资产',
  oxlyc_read_canvas: '正在读取当前画布',
  oxlyc_list_models: '正在查看可用模型',
  oxlyc_add_nodes: '正在添加画布节点',
  oxlyc_create_asset_groups: '正在整理素材分组',
  oxlyc_create_image_node: '正在创建图片节点',
  oxlyc_create_video_node: '正在创建视频节点',
  oxlyc_connect_nodes: '正在连接画布节点',
  oxlyc_set_node_prompt: '正在修改节点提示词',
  oxlyc_delete_nodes: '正在删除画布节点',
  oxlyc_delete_subprojects: '正在核对子项目删除清单',
  oxlyc_edit_canvas: '正在修改当前画布',
  oxlyc_canvas_control: '正在调整当前画布',
  oxlyc_generate: '正在处理媒体生成任务',
}

/** Render runtime activity, never reasoning text or implementation tool names. */
export function nativeCanvasStatusLabel(label: string): string {
  const tool = /^(?:正在操作画布|(?:WorkBuddy|Qoder|Gemini|豆包(?:官方 CLI)?|TRAE(?: CN)?|MiniMax Code|ZCode) 正在使用画布工具)[：:]\s*(\w+)\s*$/.exec(label)?.[1]
  return tool ? canvasToolLabels[tool] || '正在操作当前画布' : label
}
