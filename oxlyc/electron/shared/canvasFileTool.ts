import { z } from 'zod'
import { CANVAS_DELIVER_FILE_METHOD, CANVAS_DELIVER_FILE_TOOL, CANVAS_FILE_EXTENSIONS } from './assistantFiles'

export const fileDeliveryGuidance = '用户明确要文件时，用 oxlyc_canvas_run 调用 oxlyc_deliver_file 创建项目内新文件。传 fileName 和 content，或校改 SRT 时传 fileName、sourceAttachmentId 和 edits（cue 从 1 起，text 为空字符串删除，未列的原样保留）。校改时用本轮清单重读原字幕，禁止从旧的纯对白推测时间。成功回执会显示文件卡，只简短说明结果。不要让用户复制另存、重传已可读文件或另建节点。没收到成功回执不得声称已生成文件。'

const edit = z.object({ cue: z.number().int().positive(), text: z.string().max(20000) }).strict()
const input = z.object({
  fileName: z.string().min(1).max(240),
  sourceAttachmentId: z.string().min(1).max(200).optional(),
  content: z.string().min(1).max(1048576).optional(),
  edits: z.array(edit).max(20000).optional(),
}).strict().refine(value => (value.content === undefined) !== (value.edits === undefined),
  '请传完整 content 或 SRT 逐条 edits，二选一。')
export type CanvasFileInput = z.infer<typeof input>

export const canvasFileTool = {
  name: CANVAS_DELIVER_FILE_TOOL, method: CANVAS_DELIVER_FILE_METHOD,
  description: '按用户要求交付新的 UTF-8 文件。仅接受文件名及正文，不指定路径，不覆盖原件。校改 SRT 优先传 edits，系统沿用原时间码并重新编号。成功后由聊天显示文件卡。',
  inputSchema: { type: 'object', additionalProperties: false, properties: {
    fileName: { type: 'string', description: '含扩展名的单个文件名，支持 ' + CANVAS_FILE_EXTENSIONS.join('、') },
    content: { type: 'string', description: '完整文件正文，不加外层代码框。与 edits 二选一。' },
    sourceAttachmentId: { type: 'string', description: '当前可读的 SRT 附件编号，多份字幕时必填。' },
    edits: { type: 'array', description: '按 SRT 原文件出现顺序从 1 计数，未列条目保持不变。', items: {
      type: 'object', additionalProperties: false, required: ['cue', 'text'],
      properties: { cue: { type: 'integer', minimum: 1 }, text: { type: 'string', description: '替换整条对白，传空字符串删除此条。' } },
    } },
  }, required: ['fileName'] },
  build: ({ projectId, ...args }: Record<string, unknown>) => ({ projectId, request: input.parse(args) }),
} as const
