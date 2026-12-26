import { canvasContextField } from './canvasContext'
import { canvasMutationFields } from './canvasMutationFields'
import { edgeModes } from './canvasEdgeOrder'

const filters = {
  query: { type: 'string', minLength: 1, maxLength: 200, description: '按名称或标识查找，忽略大小写，完全匹配优先。重名时核对候选 ID。' },
  limit: { type: 'integer', minimum: 1, maximum: 100, description: '指定筛选条件时默认 20 项。省略所有参数返回原完整列表。' },
  cursor: { type: 'string', maxLength: 100, description: '用相同筛选条件和上次的 nextCursor 续查。' },
}

export const lookupFields: Record<string, Record<string, unknown>> = {
  oxlyc_list_projects: filters,
  oxlyc_list_models: {
    ...filters,
    kind: { type: 'string', minLength: 1, description: '模型类型，如 image、video、text。' },
    vendor: { type: 'string', minLength: 1, description: '按供应商标识精确筛选。' },
  },
}

type Schema = { type?: unknown; properties?: unknown; required?: readonly string[]; additionalProperties?: unknown }
export const conditional = new Set(['oxlyc_edit_canvas', 'oxlyc_delete_nodes'])
const strictWrites = new Set(['oxlyc_add_nodes', 'oxlyc_create_image_node', 'oxlyc_create_video_node',
  'oxlyc_connect_nodes', 'oxlyc_set_node_prompt', 'oxlyc_generate', 'oxlyc_canvas_control', 'oxlyc_create_project',
  'oxlyc_create_asset_groups', 'oxlyc_manage_canvas_scenes', ...conditional])

// The frozen native registration is part of saved conversation identity. Its
// per-turn directory advertises the same extensions without rotating that hash.
export function advertisedSchema(name: string, schema: Schema, transport: { canvasTaskAuthorization?: boolean }): Schema {
  if (transport.canvasTaskAuthorization) return schema
  if (name === 'oxlyc_connect_nodes') {
    const properties = schema.properties as { connections: { items: { properties: object } } }
    const { items } = properties.connections
    return { ...schema, additionalProperties: false, properties: {
      ...properties, connections: { ...properties.connections, items: {
        ...items, additionalProperties: false,
        properties: { ...items.properties, mode: { type: 'string', enum: edgeModes } },
      } },
    } }
  }
  if (name === 'oxlyc_generate') {
    return { ...schema, required: schema.required?.filter(k => k !== 'prompt'), additionalProperties: false,
      properties: { ...schema.properties as object,
        prompt: { type: 'string', description: '新建时必填。已有 nodeId 可省略，沿用该节点正文。' } } }
  }
  const extra = conditional.has(name) ? canvasMutationFields
    : name === 'oxlyc_read_canvas' ? { context: canvasContextField } : lookupFields[name]
  if (!extra && !strictWrites.has(name)) return schema
  return {
    ...schema,
    ...(extra && { properties: { ...schema.properties as object, ...extra } }),
    ...(strictWrites.has(name) && { additionalProperties: false }),
  }
}

export const canvasReadHelp =
  '传 context:{} 取状态、版本和精简节点，可按选区、标题、类型、状态或 ID 筛选。只改名或排版无需读全文，可用 include:["version"] 核对正文未变。' +
  '默认概览只含摘要。修改正文前必须用 nodeId 精读，长文用同一 version 和 nextOffset 作为 promptOffset 续读至 complete，写后读回。' +
  'params 只含已保存的常用生成参数，不表示模型默认值。'
