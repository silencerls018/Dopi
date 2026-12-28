/** Stable module labels also identify retries in the log and session storage. */
const modules = new Map([
  ['模型接入向导', 'model setup wizard'],
  ['自定义调用', 'custom API editor'],
  ['上手手册', 'getting started guide'],
  ['AI 助手入口', 'AI assistant'],
  ['创作区', 'writing workspace'],
  ['BOT 模式', 'BOT workspace'],
  ['批量生成面板', 'batch generation panel'],
  ['生成画布', 'generation canvas'],
  ['3D 场景接口', '3D scene editor'],
  ['3D 模型预览', '3D model preview'],
  ['文本节点编辑器', 'text node editor'],
  ['全景预览', 'panorama preview'],
  ['节点生成面板', 'node generation panel'],
  ['C-Think AI 工作台', 'C-Think AI workspace'],
  ['ComfyUI 工作流', 'ComfyUI workflow'],
  ['打包项目', 'project archive dialog'],
  ['场次画布', 'scene canvases'],
  ['模型接入设置', 'model setup'],
  ['关于', 'About'],
  ['AI 与模型', 'AI and models'],
  ['AI 运行环境', 'AI runtime'],
  ['高级选项', 'advanced settings'],
  ['通用', 'general settings'],
  ['音乐', 'music settings'],
])

export function moduleDisplayName(label: string, language: string) {
  return language.startsWith('en') ? modules.get(label) ?? label : label
}
