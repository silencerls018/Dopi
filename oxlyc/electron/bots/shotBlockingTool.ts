import { z } from 'zod'
import { sceneCanvasTool } from '../shared/sceneCanvasTool'
import { reuseShotDraft, stageShotDraft } from '../shared/shotBlockingWorkflow'
import { shotBlockingPreparationGuidance } from '../shared/shotBlockingPreparationGuidance'

export const BOT_SHOT_METHOD = 'bot.shotBlocking'
export const BOT_SHOT_TOOL = 'oxlyc_shot_blocking'
const id = z.string().trim().min(1).max(200)
const offset = z.number().int().nonnegative().optional()
const target = { targetCanvasId: id }
export const botShotRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('scenes'), offset }).strict(),
  z.object({ action: z.literal('models') }).strict(),
  z.object({ action: z.literal('read'), ...target, nodeId: id.optional(), offset,
    promptOffset: offset, version: z.string().optional() }).strict(),
  z.object({ action: z.literal('stage'), ...target, drafts: z.array(stageShotDraft).min(1).max(100) }).strict(),
  z.object({ action: z.literal('reuse'), ...target, draft: reuseShotDraft.omit({ replace: true }) }).strict(),
  z.object({ action: z.literal('generate'), ...target, videoId: id, imageNodeId: id }).strict(),
])

const string = { type: 'string' } as const
const original = sceneCanvasTool.inputSchema.properties.drafts.items.properties
const draftFields = { videoId: string, cue: original.shotBlockingCue, endpoints: original.shotBlockingEndpoints,
  expectedVideoPromptVersion: string, prompt: original.prompt }
export const botShotTool = {
  name: BOT_SHOT_TOOL, method: BOT_SHOT_METHOD,
  description: '逐镜制作站位图。scenes 列画布；read 加 nodeId 按 version/promptOffset 读完整镜头。oxlyc_scene_blocking read 查剧本和色表，models 查模型。' + shotBlockingPreparationGuidance +
    '用 BOT 原生 clarify，每题最多四项，choices 照抄 models 中的 shotBlockingChoices.initial 或 shotBlockingChoices.edit，可分批列出。无选择卡时列出候选并等待用户明确回答。stage 按 videoId 放草稿、cue 与 endpoints；移位用 baseVideoId，原位用 reuse 的 sourceVideoId，换独立场地才填 newBlockingSpace。取得前图后 generate(targetCanvasId,videoId,imageNodeId)，沿用费用确认和原回执。最后 read 核对起止图、引用与普通连线。成片不显示线稿。',
  inputSchema: { type:'object', properties: {
    action:{type:'string',enum:['scenes','read','models','stage','reuse','generate']}, projectId:string,
    targetCanvasId:string, nodeId:string, videoId:string, imageNodeId:string, version:string,
    offset:{type:'integer',minimum:0}, promptOffset:{type:'integer',minimum:0},
    drafts:{type:'array',items:{type:'object',properties:{...draftFields,baseVideoId:string,newBlockingSpace:original.newBlockingSpace,vendor:string,modelKey:string,params:original.params},
      required:['videoId','cue'],additionalProperties:false}},
    draft:{type:'object',properties:{...draftFields,sourceVideoId:string},required:['videoId','cue','sourceVideoId'],additionalProperties:false},
  }, required:['action'], additionalProperties:false },
  build: ({projectId,...args}: Record<string,unknown>) => ({projectId,request:botShotRequest.parse(args)}),
} as const
