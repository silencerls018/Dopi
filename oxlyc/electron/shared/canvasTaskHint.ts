import { CANVAS_CREATIVE_SKILL_TOOL, type CanvasCreativeSkillName } from './canvasCreativeSkills'
import type { CanvasFocus } from './canvasFocus'
import { generationFollowup } from './canvasGenerationFollowup'

// Hints are a shortlist for discovery only. Never execute, grant a write, or load
// a skill body based on this classification. Explicit packages always win.
function creativeMethod(text: string): CanvasCreativeSkillName | undefined {
  if (!/写|做|生成|改|创作|规划|设计|制作|绘|拆|画|优化|调整|续|出一|给我|速推/u.test(text)) return
  if (/(?:速推|快速|精简|全自动).*(?:剧本|分镜|视频提示词)|速推剧/u.test(text)) return 'quick-video-prompts'
  const methods: CanvasCreativeSkillName[] = []
  if (/角色设定图|定妆图|人物三视图|角色三视图/u.test(text)) methods.push('character-reference')
  if (/场景设定图|场景多机位|空间参考图|场景三视图/u.test(text)) methods.push('scene-reference')
  if (/分镜关键帧|分镜图|故事板|分镜首尾帧/u.test(text)) methods.push('storyboard-keyframes')
  else if (/拆(?:成|为|一下)?分镜|分镜(?:表|脚本|时序)|视频分段/u.test(text)) methods.push('video-segments')
  else if (/(?:撰写|写|创作|续写|改写|修改|扩写).{0,8}剧本/u.test(text)) methods.push('narrative-script')
  if (methods.length === 1) return methods[0]
}

export function canvasTaskHint(message: string, focus?: CanvasFocus) {
  const text = message.trim()
  if (focus?.nodes.length === 1 && focus.nodes[0].taskId && generationFollowup(text))
    return '用 oxlyc_generation_task 的 status 核对原任务。需要续查时按 actions 调用一次 check。查询进度不修改画布，补交仅限明确要求。禁止再次生成。'
  if (!text || text.length > 360 || /[\n?？]|怎么|如何|为什么|教程|举例|假如|不要|不需要|不用|禁止|暂不|别|取消|先不|不许|^关于“|(?:skill|技能)/iu.test(text)) return
  if (/资产库|资产卡/u.test(text)) {
    if (/拆资产|拆解|提取资产/u.test(text)) return '拆解剧本按 drama 主题办理。已有卡片的单项修改不能用重新拆解代替。'
    if (/提示词|原词|改词|写词|补词/u.test(text)) return '已有资产卡按 assetWriting 办理，按卡号或卡名 read_card 核对原词和版本，仅按用户指定范围交付。'
    if (/成图|图片|定稿|候选/u.test(text)) return '查 library 主题。核实关联卡名和图版，只有资产库真实回执可证明入库或定稿。'
  }
  const method = creativeMethod(text)
  if (method) return '本轮可优先核对创作方法 ' + method + '。确实符合且上下文缺少正文时，用 ' +
    CANVAS_CREATIVE_SKILL_TOOL + ' 只读取这一项。方法不扩大操作范围。'
  if (/提示词|改词|原词/u.test(text) && focus?.count === 1)
    return '按 prompts 处理。区分当前可编辑的原词和已有画面实际出图时的用词。只改文案不触发重新生成。'
  if (/建(?:立)?|创建|新增|添加|放到|铺到|铺成/u.test(text) && /节点/u.test(text))
    return '查 nodes 主题。批量草稿一次提交，按回执核对节点。建草稿不触发媒体生成。'
}
