import { z } from 'zod'
import { blockingPhases } from './sceneBlocking'
import { blockingEndpointPatchSchema } from './blockingEndpointSchema'
import { blockingContinuityGuidance } from './blockingLineArt'

export const SCENE_BLOCKING_TOOL = 'oxlyc_scene_blocking'
export const SCENE_BLOCKING_METHOD = 'scene.blocking'

const id = z.string().trim().min(1).max(300)
const coord = z.number().finite().min(0).max(100)
const frame = z
  .object({
    prompt: z.string().max(24000),
    description: z.string().max(4000),
    actors: z
      .array(z.object({ id, name: id, x: coord, y: coord, facing: z.number().finite().min(0).max(360) }).strict())
      .max(200),
    anchors: z.array(z.object({ label: id, x: coord, y: coord }).strict()).max(100),
  })
  .strict()
const hash = z.string().regex(/^[a-f0-9]{64}$/)
const source = { sourceCanvasId: id.optional(), sourceNodeId: id.optional(), sourceKey: hash.optional() }
export const blockingRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('sources') }).strict(),
  z
    .object({
      action: z.literal('register'),
      title: id,
      script: z.string().min(1).max(1500000),
      expectedSourceRevision: hash.optional(),
    })
    .strict(),
  z.object({ action: z.literal('list'), offset: z.number().int().nonnegative().optional(), ...source }).strict(),
  z
    .object({
      action: z.literal('read'),
      sceneId: id,
      offset: z.number().int().nonnegative().optional(),
      shotKey: id.optional(),
      shotOffset: z.number().int().nonnegative().optional(),
      roleIds: z.array(id).max(200).optional(),
      ...source,
    })
    .strict(),
  z
    .object({
      action: z.literal('save'),
      sceneId: id,
      expectedRevision: z.number().int().nonnegative(),
      sourceRevision: id,
      patch: z
        .object({
          A: frame.optional(),
          B: frame.optional(),
          movement: z.string().max(4000).optional(),
          bindings: z.record(id, z.enum(blockingPhases).nullable()).optional(),
          shotEndpoints: blockingEndpointPatchSchema.optional(),
          shotPositions: z.record(id, z.object({ start: z.string().trim().min(1).max(16000), end: z.string().trim().max(16000).optional() }).strict().nullable()).optional(),
        })
        .strict(),
      ...source,
    })
    .strict(),
  z
    .object({
      action: z.literal('place'),
      sceneId: id,
      expectedRevision: z.number().int().nonnegative(),
      ...source,
    })
    .strict(),
])
export type BlockingToolRequest = z.infer<typeof blockingRequest>

export const blockingGuidance =
  '按本次请求交付。只问位置、朝向或接戏时直接回答；只要方案或绘图提示词时交付文字。用户明确要求保存到画布或制图时，再执行对应操作。' +
  '逐镜站位图依据镜头提示和剧本制作，视频处于任何生成状态都可以制图。shots.entries 的 cueWriteBlockReason 仅说明视频节点暂不能写入站位文字。' +
  blockingContinuityGuidance +
  '规划已有镜头时分别交代每镜的开场和结尾。用 shots.entries 的 previousNodeId、nextNodeId 核实相邻关系。原文确认接戏时，下一镜的开场可以直接引用上一镜结尾；在同一次 save 中保存两个节点的 shotEndpoints。走位后仅更改发生走位的端点；空镜、插叙、跳时和地点切换请分别判断。沿用已经确认的人工分配。' +
  '用户要规划站位时，即使没有视频节点，也先 read 本场并按 nextOffset 读到最后一页。按空间变化核对仍在场与进出的人、站坐位置、身体朝向、行动路线和固定地标；把原文给出的站位依据与可编辑的建议位置分别写明。只在画中安排实际入画者，画外音和跨时空闪回分别处理。没有移动共用开场位置，有一次实际调度补终点 B，多次换位为相应镜段分别预留首尾。尚无镜头节点时用 scene-default 保存本场默认文字，并用 shot-number:1、shot-number:2 等预留已规划的镜号；不编造节点 ID。已有节点时使用 shots 的分页目录和实际节点 ID。' +
  '普通分镜、写词、建节点和视频生成直接按剧本、已有分镜及本场素材继续。站位图是可选参考。有适用于本镜的已确认站位时，沿用其中的空间关系。尚无站位图、A/B 未齐、阶段未指定或记录过期时，直接完成用户原任务。仅在用户要站位图、站位提示词或要求拆剧本时同时提供站位时，进入以下独立站位流程。' +
  '独立站位图 A、B 的绘图提示词都须写明：单幅 45° 斜俯拍全图线稿，白色或浅色纸底；用灰墨线勾勒场地边界和地标。已有本场实景参考时只取空间结构、比例和地标，未提供时按剧本环境勾勒。每个人用自己的固定颜色勾勒人体轮廓及朝向，内部留白，不给全身涂色；姓名可用同色小字。A/B 沿用同一机位、场地线稿和线色。避免照片底图和写实渲染。' +
  '保存每条 A/B 提示词前，回看这场原文的地点和此刻的动作，写出具体场地、当前运动或活动、参与走位的器材和固定地标。例如冰球馆场景可按原文画冰面、边板、球门和球杆；同一剧中切到卧室时只画该卧室。剧本没有交代的器材不凭题材补入。' +
  '工具里的角色 ID、精确配色、坐标与朝向角度用于保存结构数据。最终绘图提示词把线色转换为深蓝、浅青等自然色名，以人物相对地标的位置和面对方向交代走位。图上只标本场角色姓名或职务，颜色名仅指导用笔。图中省略颜色值、坐标、图例、技术参数和剧本字段。' +
  '逐个核对本场实际入画者：cast 是资产目录，suggestedOnScreenCast 是本地建议，均须与原文动作对照。时间、场景、钩子、字幕、片名、屏幕文字和比分均不占人物位置。仅在原文或资产证实身份时合并别名，同一人沿用角色 ID 和颜色，画中只标此时的姓名；群像按实际参加动作的个人或群众区分，缺姓名用剧本职务。闪回、字幕时间跳转和另一个地点分别核对。' +
  '写视频词时，姓名按本段剧本时间线，素材引用按资产节点确切名称，脸、发型、服装按本场已绑定造型。已有视频节点时，先读这个节点「剧本原文」里的片段，按实际动作顺序核对人物在本段收尾的位置。用户指定的单镜站位优先。同场几个镜头若共用一整场原文，结合各镜的实际动作划定片段范围；范围不明时留待核对。仅在用户要求安排站位或本镜已有明确分配时，用真实节点 ID 查 read(sceneId,shotKey)。根据 shotDirection 在「空间与朝向」补全站位与朝向，在「结束状态」补全走位落点。没有连续性段时保留本镜站位说明。只有文字时，省略图片标题和 @ 图片引用。实际引用站位图时，按 requestedCanvasDiagrams 的格式在图片引用栏末尾另起小节。无法确认图片引用栏时将整节放在提示词末尾。首尾相同合写，调度时按起止顺序表述。多个镜头分别处理。已保存的人物位置文字可以直接采用，缺少图片可继续交稿。站位只用于相对位置、朝向、距离、进退与遮挡。' +
  '当原剧本是本次聊天粘贴文本或附件时，读取用户指定原文后用 register(title,script) 保存为本项目来源，续用返回的 sourceKey。sources 可列已登记的剧本；只有用户明确替换同名稿才用 expectedSourceRevision 更新。账号额度不足告知可更换写词助手或图片模型，已有计划可在场次画布手动排位或导入图，不要求重跑。' +
  '制作站位时，BOT 和画布助手通过 oxlyc_scene_blocking 共用记录。list 分页核对场次，用户说本场时只处理当前场。read 取得原文、固定角色 ID 与颜色、分镜师的单幅站位规则及项目所选 writingSkill。按返回的 nextOffset / writingSkill.nextOffset 分别续读必需正文与写词规则。按场写单幅45°斜俯拍的起始站位 A；仅人物进退、换位、阻挡等空间调度需单独的 B 提示词，沿用同一地标和机位。用 shots 返回的真实镜段标明开场、调度过程、调度后；不明确时留待核对。save 按真实 sceneId 存储，保留已有图和人工修改。只有用户明确要图片草稿节点才 place。用户可在「人物站位图」单独生成本场或补全全剧，提示词保留为文本成果，生成图像由用户决定。'
export const sceneBlockingTool = {
  name: SCENE_BLOCKING_TOOL,
  description:
    '按需逐场制作独立人物站位全图线稿，场景灰线、人物固定彩色轮廓。list 列场号与进度。read 读本场原文、色表及站位 Skill，传 shotKey 可取该镜已有的空间参考。没有适用站位时仍可写词和生成视频。save 带 read 的 revision、sourceRevision 写场内计划。place 在对应画布创建待生成图片节点，不消费额度。',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'read', 'save', 'place', 'register', 'sources'] },
      script: {
        type: 'string',
        description:
          '用户在本次聊天提供的剧本原文或读取附件得到的原文。保留标题、换行和对白，不传摘要或生成提示。',
      },
      title: { type: 'string' },
      expectedSourceRevision: { type: 'string', description: '仅 register 更新已有剧本时使用，填写上次登记返回的原文版本。' },
      sourceKey: { type: 'string', description: '登记聊天剧本后按返回的键选择该来源。' },
      projectId: { type: 'string' },
      sceneId: { type: 'string' },
      sourceCanvasId: { type: 'string' },
      sourceNodeId: { type: 'string' },
      offset: { type: 'integer', minimum: 0 },
      shotKey: { type: 'string', description: '本场已建视频节点 ID。shotDirection 按当前节点完整提示词判断；shotExcerpt.text 是节点「剧本原文」，按 shotExcerpt.nextOffset 传 offset 续读。' },
      shotOffset: { type: 'integer', minimum: 0, description: 'read 返回实际镜段，依据 shots.nextOffset 翻页。' },
      roleIds: {
        type: 'array',
        items: { type: 'string' },
        description: 'read 可预览尚未入库演员的内部配色。传本场角色的稳定 ID，出图提示词只用自然语言描述线色。',
      },
      expectedRevision: { type: 'integer', minimum: 0, description: 'save 和 place 必填，复制本场 read 返回的 revision。' },
      sourceRevision: { type: 'string', description: 'save 必填，原样复制本场 read 返回的 sourceRevision。' },
      patch: {
        type: 'object',
        description:
          '可传 movement、A、B、bindings、shotPositions。A/B 是 {prompt,description,actors:[{id,name,x,y,facing}],anchors:[{label,x,y}]}。prompt 写当前地点、行动与相关器材地标，用自然色名描述角色线色，图上只标姓名或职务。内部 x/y 为 0..100，facing 为 0..360 度。bindings 以本场真实镜头节点 ID 映射到 A、B、transition（A→B）、reverse（B→A），或 A-script、B-script（只借用相应站位作为开场，收尾按本镜原文和最后一段分秒镜头）。其他站位用 shotPositions[节点 ID]={start,end} 写首尾，首尾相同省略 end。scene-default 用于本场默认值，shot-number:N 预留第 N 镜。传 null 清除该键。',
        properties: { shotEndpoints: { type: 'object', description: '按真实视频节点 ID 设置独立端点。start 可为 A、B、script 或 {fromShotId:上一镜真实ID}，end 可为 A、B、script 或 start（沿用本镜开场）。任一端可设 none 明确不引用站位，如空镜开场。只传要修改的一端，null 恢复该端自动选择。接戏时上一镜 end 与下一镜 start 可一次保存。' } },
        additionalProperties: true,
      },
    },
    required: ['action'],
    additionalProperties: false,
  },
  method: SCENE_BLOCKING_METHOD,
  build: ({ projectId, ...args }: Record<string, unknown>) => ({
    projectId,
    request: blockingRequest.parse(args),
  }),
} as const
