const STORAGE_KEY = 'oxlyc.creation-presets.scene-turnaround-prompt.v1'

export const DEFAULT_SCENE_TURNAROUND_PROMPT = `专业场景 Reference Sheet，纯白或干净留白背景，单张图内严格分为三块，三块视图必须呈现同一场景、同一空间结构、同一美术设定与一致的关键元素。

【上方 50% · 广角平视图】
以广角、平视视角展示目标场景的空间全貌、主视觉动线、关键布景、主要出入口及环境层次，完整建立场景的叙事用途和空间气质。

【下左 25% · 垂直俯视图】
以正交感明确的垂直顶视视角展示同一场景的平面布局、道路或通道、主要布景位置、出入口、人物活动区域和摄影机动线预留空间。不得改变上方视图已经建立的空间关系。

【下右 25% · 低机位仰视图】
以低机位仰视视角展示同一场景的空间高度、纵深、前景压迫感、顶部结构和戏剧性视角。关键布景的位置、材质、比例和方向必须与另外两块视图一致。

【场景内容】
完全依据当前场景描述与参考素材呈现地点、时代、时间、天气、地貌、建筑、道路、植被、陈设、材质、使用痕迹和氛围。只保留能够识别空间、支持调度和服务剧情的关键元素，不擅自增加人物、故事事件、文字标识或无关装饰。

【整体风格】
真实影视美术设定参考图，商业级概念摄影质感，空间关系明确，透视准确，材质可信，细节清晰，构图干净，三块边界清楚，留白整洁。

【禁止显示】
人物、角色、字幕、标题、说明文字、真实可读招牌文字、水印、徽标；需要海报或标识时仅使用不可读的色块与图形占位。避免 people, characters, readable text, subtitles, title, caption, watermark, logo, blurry, distorted perspective, inconsistent layout, inconsistent environment, cartoon, illustration, 3d render style。`

let memoryValue: string | null = null

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function readSceneTurnaroundPrompt(): string {
  try {
    const stored = storage()?.getItem(STORAGE_KEY)
    if (stored?.trim()) return stored
  } catch {
    // Hardened Electron sessions may block localStorage; use the in-memory value below.
  }
  return memoryValue?.trim() ? memoryValue : DEFAULT_SCENE_TURNAROUND_PROMPT
}

export function writeSceneTurnaroundPrompt(value: string): string {
  const next = value.trim()
  if (!next) return readSceneTurnaroundPrompt()
  memoryValue = next
  try {
    storage()?.setItem(STORAGE_KEY, next)
  } catch {
    // The current session still sees memoryValue when storage is unavailable.
  }
  return next
}

export function resetSceneTurnaroundPrompt(): string {
  memoryValue = null
  try {
    storage()?.removeItem(STORAGE_KEY)
  } catch {
    // Falling back to the built-in default is enough when storage is unavailable.
  }
  return DEFAULT_SCENE_TURNAROUND_PROMPT
}
