import { z } from 'zod'
import { CANVAS_PROCESS_VIDEO_METHOD, CANVAS_PROCESS_VIDEO_TOOL } from './assistantFiles'

const seconds = z.number().finite().min(0).max(86400)
export const canvasVideoInput = z.object({
  attachmentId: z.string().trim().min(1).max(200),
  maxSizeMB: z.number().finite().positive().max(1000).optional(),
  maxWidth: z.number().int().min(16).max(8192).optional(),
  maxHeight: z.number().int().min(16).max(8192).optional(),
  startSeconds: seconds.optional(),
  endSeconds: seconds.optional(),
  mute: z.boolean().optional(),
}).strict()
export type CanvasVideoInput = z.infer<typeof canvasVideoInput>

export const canvasVideoTool = {
  name: CANVAS_PROCESS_VIDEO_TOOL, method: CANVAS_PROCESS_VIDEO_METHOD,
  description: '本地处理当前附件中的视频，可组合压缩、按比例缩小、截取时间段、转为 H.264 MP4、静音。按用户要求填写，省略未指定参数，不接受路径或命令。保留原件，成功后显示新文件。无需调用生成模型。',
  inputSchema: { type: 'object', additionalProperties: false, required: ['attachmentId'], properties: {
    attachmentId: { type: 'string', description: '本轮用户提供的一个视频附件 ID' },
    maxSizeMB: { type: 'number', exclusiveMinimum: 0, maximum: 1000, description: '文件大小上限，单位 MB（1000000 字节）。没有指定则省略。' },
    maxWidth: { type: 'integer', minimum: 16, maximum: 8192, description: '最大宽度，像素。与 maxHeight 合用时等比缩到框内。' },
    maxHeight: { type: 'integer', minimum: 16, maximum: 8192, description: '最大高度，像素。保留原比例，不放大。' },
    startSeconds: { type: 'number', minimum: 0, description: '要保留片段的起点秒数，默认 0。' },
    endSeconds: { type: 'number', minimum: 0, description: '要保留片段的结束秒数，默认到结尾。' },
    mute: { type: 'boolean', description: '仅当用户要求去掉声音时填 true。' },
  } },
  build: ({ projectId, ...args }: Record<string, unknown>) => ({ projectId, request: canvasVideoInput.parse(args) }),
} as const
