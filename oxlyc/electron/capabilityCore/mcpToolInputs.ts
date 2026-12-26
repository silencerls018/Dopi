import { AjvJsonSchemaValidator } from '@modelcontextprotocol/sdk/validation/ajv-provider.js'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import type { McpTransport } from './mcpProtocol'
import type { ToolDef } from './mcpToolDefinitions'
import { advertisedSchema, conditional } from '../shared/mcpToolSchema'

const validators = new Map<string, ReturnType<AjvJsonSchemaValidator['getValidator']>>()
let provider: AjvJsonSchemaValidator | undefined

function invalid(message: string): never {
  throw new CanvasOperationRejected(message, 'invalid_arguments')
}

/** The validator sees only server-defined schemas. Scoped routes inject the
 * trusted project afterwards, so their clients need not supply projectId. */
export function validateToolInput(tool: ToolDef, args: Record<string, unknown>, transport: McpTransport) {
  for (const key of Object.keys(args)) {
    if (key !== 'dryRun' && key !== 'ifRevision' && /^(dryrun|ifrevision)$/.test(key.replace(/[-_\s]/g, '').toLowerCase()))
      invalid('预演或版本条件拼写有误。仅受支持的工具可用 dryRun 和 ifRevision，本次未执行。')
  }
  if (!conditional.has(tool.name) && (args.dryRun !== undefined || args.ifRevision !== undefined))
    invalid('此操作不支持 dryRun 或 ifRevision，本次未执行。')
  if (args.projectName !== undefined && (tool.name !== 'oxlyc_read_canvas' || !transport.projectCanvasTools || transport.allowedMethods))
    invalid('此工具不能用名称指定项目，请先查询本连接的项目范围。')
  if (args.projectId !== undefined && (typeof args.projectId !== 'string' || !args.projectId.trim()))
    invalid('projectId 必须是有效的项目 ID。')
  if (['canvasAssistantLease', 'canvasIntentCheck', 'expectedCanvasId', 'spendConfirmed'].some(k => Object.hasOwn(args, k)))
    invalid('不可传入宿主授权字段。')
  const scoped = !!transport.canvasTaskAuthorization
  const needsProject = !!transport.projectCanvasTools && !scoped && ['oxlyc_find_canvas_nodes', 'oxlyc_organize_canvas'].includes(tool.name)
  const cacheKey = tool.name + (scoped ? ':scoped' : needsProject ? ':project' : ':public')
  let check = validators.get(cacheKey)
  const { projectId, ...other } = args
  const implicit = !('projectId' in tool.inputSchema.properties)
  if (!check) {
    const schema = advertisedSchema(tool.name, tool.inputSchema, {})
    const required = (schema.required || []).filter(key => !scoped || key !== 'projectId')
    if (needsProject && !required.includes('projectId')) required.push('projectId')
    const validationSchema = { ...schema, required }
    provider ??= new AjvJsonSchemaValidator()
    check = provider.getValidator(validationSchema as Parameters<AjvJsonSchemaValidator['getValidator']>[0])
    validators.set(cacheKey, check)
  }
  const input = implicit && (scoped || transport.boundProjectId || transport.allowedMethods) && projectId !== undefined ? other : args
  const result = check(input)
  if (!result.valid) invalid('参数与工具声明不符，未执行。' + result.errorMessage.slice(0, 420))
  if (tool.method === 'generate' && !String(args.nodeId ?? '').trim() && !String(args.prompt ?? '').trim())
    invalid('新建生成需要 prompt，已有节点可传 nodeId。')
  for (const field of ['nodes', 'nodeIds', 'connections']) {
    if (['oxlyc_add_nodes', 'oxlyc_delete_nodes', 'oxlyc_connect_nodes'].includes(tool.name)
      && Array.isArray(args[field]) && args[field].length === 0) invalid(field + ' 不能为空数组。')
  }
}
