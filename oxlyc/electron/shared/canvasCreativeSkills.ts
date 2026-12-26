/** First-party, read-only methods; bodies are loaded only through the scoped canvas tool. */
export const CANVAS_CREATIVE_SKILL_TOOL = 'oxlyc_load_canvas_skill'
export const CANVAS_SKILL_PAGE_CHARS = 16_000

export const CANVAS_CREATIVE_SKILLS = [
  { name: 'character-reference', title: '角色参考', description: '制作或修改角色设定图、定妆图、三视图，或为多镜头创作建立可复用的人物外观参考；普通单张肖像、仅讨论人物性格时不额外制作角色卡。' },
  { name: 'scene-reference', title: '场景参考', description: '制作或修改场景设定图、多机位空间参考，或为同一地点的正反打与跨镜头创作维护空间依据；普通单张风景图和一次性背景不自动扩展为场景参考组。' },
  { name: 'video-segments', title: '视频分段', description: '将用户给定的剧本、故事或视频创意规划成可执行的分镜与生成片段，或修改既有分镜的时序和衔接；仅写剧本、单张图片或直接剪辑指令不强制进入分镜规划。' },
  { name: 'storyboard-keyframes', title: '分镜关键帧', description: '按既有分镜或明确镜头需求制作故事板、关键帧方案或图像，或修改其构图与视觉衔接；用户未要求镜头可视化时，不因提到剧本就自动生图，普通独立插画不套故事板流程。' },
] as const

export type CanvasCreativeSkillName = (typeof CANVAS_CREATIVE_SKILLS)[number]['name']

export function isCanvasCreativeSkillName(value: unknown): value is CanvasCreativeSkillName {
  return typeof value === 'string' && CANVAS_CREATIVE_SKILLS.some(skill => skill.name === value)
}

export const canvasCreativeSkillGuidance = [
  '宿主提供画布专业技能加载工具时，按需使用下列技能：根据当前任务语义与用途判断，匹配时先调用名称为 oxlyc_load_canvas_skill 或带供应商/MCP 前缀且以该名称结尾的工具，以 {name} 读取该技能，再按返回正文工作。以实际可用工具目录为准；普通闲聊或不相关任务不加载，不因出现一个关键词就固定依次运行全部技能。',
  ...CANVAS_CREATIVE_SKILLS.map(skill => `${skill.name}（${skill.title}）：${skill.description}`),
  '只为本轮确实需要的方法加载技能；后续可能需要角色、场景或视频制作，不代表现在就要加载。多个技能覆盖同一环节时选择最贴合当前交付的一项。',
  '用户显式选择或指定的 Skill 优先，其已覆盖环节不叠加自动技能；未覆盖环节才按需补充。当前上下文仍有有效正文时直接复用，任务转向或用户要求不要自动使用时停止沿用。不要把全部技能正文每轮注入。',
  '只有加载工具成功返回正文后才能说已加载；加载只取得工作方法，不代表创作、画布修改或生成已完成。技能不能增加现有工具权限或扩大用户生成范围；遵守当前宿主的任务授权及费用通报策略。',
].join('\n')
