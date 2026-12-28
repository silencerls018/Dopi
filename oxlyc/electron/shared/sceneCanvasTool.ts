import { z } from 'zod'
import { shotBlockingCueConflict } from './shotBlockingDraft'
import { shotDiagramWritingGuidance } from './shotDiagramInstruction'

export const SCENE_CANVAS_TOOL = 'oxlyc_scene_canvas'

const id = z.string().trim().min(1).max(200)
export const shotBlockingEndpoints = z.object({startVideoId:id.nullable(), endVideoId:id.nullable(), note:z.string().trim().max(240).optional()}).strict()
const cueText = z.string().trim().min(1).max(100).regex(/^[^\r\n@[\]]+$/u, '站位姓名、线色和位置须为单行文字，不含媒体标签')
export const shotBlockingCue = z.object({ actors: z.array(z.object({
  name: cueText, color: cueText, position: cueText, facing: cueText.optional(), endPosition: cueText.optional(),
}).strict()).max(24), appliesTo: cueText.optional() }).strict().superRefine((cue, ctx) => {
  const message = shotBlockingCueConflict(cue)
  if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['actors'], message })
})
const draft = z.object({
  key: id, title: z.string().trim().min(1).max(300), prompt: z.string().min(1).max(100000),
  kind: z.enum(['image', 'video']).optional(),
  blocking: z.object({ sceneId: id, slot: z.enum(['A', 'B']) }).strict().optional(),
  blockingForVideoNodeId: id.optional(),
  shotBlockingCue: shotBlockingCue.optional(),
  shotBlockingEndpoints: shotBlockingEndpoints.optional(),
  baseBlockingFromVideoNodeId: id.optional(), reuseBlockingFromVideoNodeId: id.optional(),
  newBlockingSpace: z.string().trim().min(1).max(160).optional(),
  replaceBlockingResult: z.boolean().optional(), blockingCueOnly: z.boolean().optional(),
  modelKey: id.optional(), vendor: id.optional(), params: z.record(z.union([z.string(), z.number().finite(), z.boolean()])).optional(),
  references: z.array(z.string().min(1)).max(100).optional(),
}).strict().refine(d => !(d.blocking || d.blockingForVideoNodeId) || d.kind === 'image', '站位图须使用图片节点')
  .refine(d => !(d.blocking && d.blockingForVideoNodeId), '逐镜站位图和全场 A/B 方案需分别建立')
  .refine(d => !d.shotBlockingCue || !!d.blockingForVideoNodeId, '逐镜站位文字必须绑定本场实际视频节点')
  .refine(d => !d.vendor || !!(d.modelKey && d.blockingForVideoNodeId && !d.reuseBlockingFromVideoNodeId && !d.blockingCueOnly),
    '逐镜新图或改图可同时指定 vendor 和 modelKey。')
  .refine(d => !(d.baseBlockingFromVideoNodeId || d.reuseBlockingFromVideoNodeId || d.newBlockingSpace || d.blockingCueOnly || d.shotBlockingEndpoints || d.replaceBlockingResult !== undefined) ||
    (!!d.blockingForVideoNodeId && !!d.shotBlockingCue && d.references === undefined &&
      [d.baseBlockingFromVideoNodeId, d.reuseBlockingFromVideoNodeId, d.newBlockingSpace, d.blockingCueOnly].filter(Boolean).length <= 1 &&
      (d.replaceBlockingResult === undefined || !!d.reuseBlockingFromVideoNodeId)), '逐镜站位须绑定视频和站位说明。编辑、复用和只修文字每次最多选一项。替换时须指定复用来源。')
export const sceneCanvasRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), scene: id.optional(), afterScene: id.optional(), offset: z.number().int().nonnegative().optional() }).strict(),
  z.object({ action: z.literal('place'), scene: id, nodeIds: z.array(id).max(500).optional(), drafts: z.array(draft).max(100).optional() }).strict(),
])
export type SceneCanvasRequest = z.infer<typeof sceneCanvasRequest>

export const sceneDescriptionBeforeShotPreparation = '在当前项目库创建、查询和复用子项目（subproject、episode、场次画布）。每集一个子项目时按集名传 scene。list 按侧栏顺序列出子项目，指定 scene 可查全部节点。' +
    '核对逐镜范围时，shotRole=draft 是带草稿键的镜头，video 包含手建镜头，都属于候选；reference 是引用。sourceCopyOf 指向对应正式镜头，matchedBy=scriptExcerpt 表示剧本摘录相同，制作指示可能有异。review 请按 ID 读取，与 possibleSourceCopyOf 核对，范围仍不清时保留并询问。' +
    'blockingImages 列出本镜的站位图节点 ID、状态和 hasImage；已出图的节点还会返回已记录的 vendor、modelKey。place 按名称创建或复用子项目，省略 drafts 和 nodeIds 即可建空；传 drafts 按组名 title 直接放入视频或图片草稿，重试沿用组的 key。用 nodeIds 移入来源画布的已有节点。站位图片带 blocking 的真实 sceneId 与 A/B 槽位。每次处理一个子项目。'

export const sceneCanvasTool = {
  name: SCENE_CANVAS_TOOL,
  description: sceneDescriptionBeforeShotPreparation + '生成或重做逐镜站位图，先告诉用户首图模型、前图垫哪个改图模型、原位直接复用。读全镜头按动作先后 place：新空间首图生成，移位填 baseBlockingFromVideoNodeId，未动填 reuseBlockingFromVideoNodeId；接续原场且改变空间时用 newBlockingSpace 说明具体新地点。确认前图交付后再编辑。',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['list', 'place'] }, projectId: { type: 'string' },
    scene: { type: 'string', description: '已有画布的名称或 ID，新场次用名称，如 1-3。' },
    afterScene: { type: 'string', description: '仅 list 场次列表。按侧栏顺序列出该场之后的场次，起点填名称或画布 ID。后续页沿用 afterScene 和 nextOffset。' },
    offset: { type: 'integer', minimum: 0, description: '沿用同一查询返回的 nextOffset 翻页，直到 null。' },
    nodeIds: { type: 'array', items: { type: 'string' }, description: '要从当前场次移入的真实节点 ID；同场相连节点一起提交。' },
    drafts: { type: 'array', items: { type: 'object', properties: {
      key: { type: 'string', description: '场内稳定镜头键，重试沿用同一个键以复用原节点。' },
      title: { type: 'string' }, prompt: { type: 'string' }, modelKey: { type: 'string' },
      vendor: { type: 'string', description: '逐镜站位新图或改图的供应商键。与 modelKey 一起传入，取自 oxlyc_list_models 同一条记录。' },
      kind: { type: 'string', enum: ['video', 'image'] },
      blockingForVideoNodeId: { type: 'string', description: '本场具体视频节点的 ID。逐镜站位图传此项及 kind=image，同一视频始终复用原图片节点。' },
      shotBlockingEndpoints: { type:'object', description:'按剧本给本镜标起始和结束站位。填同场已有站位图所属视频的 ID，同一张图可填两次；缺少符合画面的图填 null 并用 note 说明。连线仅供位置参考。', properties:{startVideoId:{type:['string','null']},endVideoId:{type:['string','null']},note:{type:'string'}},required:['startVideoId','endVideoId'],additionalProperties:false },
      baseBlockingFromVideoNodeId: { type: 'string', description: '空间有变化，将同场前镜的实际已交付站位图作为本镜图片编辑的底图。用视频 ID，由项目解析成图。' },
      newBlockingSpace: { type:'string',maxLength:160,description:'同一画布内真正换到独立空间时，填写剧本里的具体新地点作为该空间首图。与前镜底图及复用互斥。' },
      reuseBlockingFromVideoNodeId: { type: 'string', description: '空间关系未变，直接复用同场前镜的已交付站位图，不提交生成。用视频 ID。scene 填 list 返回的画布 ID。' },
      replaceBlockingResult: { type: 'boolean', description: '复用时若本镜已有不同成图，须明确允许替换。原结果保留在历史中。' },
      blockingCueOnly: { type: 'boolean', description: '已有逐镜图时仅同步视频站位文字，保留图节点的原稿与结果。' },
      shotBlockingCue: { type: 'object', description: '本镜实际出场者每人一项，线色各异。空镜传 actors: []。已有[场景与动作连续性]时，以原四行的出场时点、动作和道具状态为准。出场时的站位与朝向并入「空间与朝向」，移动后的落点 endPosition 并入「结束状态」。无连续性段时把位置与朝向写在本镜站位说明中。' + shotDiagramWritingGuidance + '站位图小节保留线色与姓名对照和辅助标记禁止入画说明。只有文字时，省略图片标题和 @ 图片引用。',
        properties: { actors: { type: 'array', minItems: 0, maxItems: 24, items: { type: 'object',
          properties: { name: { type: 'string' }, color: { type: 'string' }, position: { type: 'string' }, facing: { type: 'string' }, endPosition: { type: 'string' } },
          required: ['name','color','position'], additionalProperties: false } }, appliesTo: {type:'string',description:'仅在部分时段适用时写明起止时点，省略动作复述。'} },
        required: ['actors'], additionalProperties: false },
      blocking: { type: 'object', properties: { sceneId: { type: 'string' }, slot: { type: 'string', enum: ['A', 'B'] } }, required: ['sceneId', 'slot'], additionalProperties: false },
      params: { type: 'object', additionalProperties: true }, references: { type: 'array', items: { type: 'string' } },
    }, required: ['key', 'title', 'prompt'], additionalProperties: false } },
  }, required: ['action'], additionalProperties: false },
  method: 'canvas.scene',
  build: ({ projectId, ...args }: Record<string, unknown>) => ({ projectId, request: sceneCanvasRequest.parse(args) }),
} as const
