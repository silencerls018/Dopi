import type { CanvasMcpClient, CanvasMcpResult } from './mcpClient';

const TOOL_NAME = 'oxlyc_list_models';
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const MAX_QUERY_LENGTH = 512;
const MAX_FILTER_LENGTH = 128;
const PARAMS = new Set(['query', 'kind', 'vendor', 'offset', 'limit']);
const MODEL_FIELDS = ['vendor', 'vendorName', 'modelKey', 'kind', 'label'] as const;
type Model = Record<string, unknown> & Record<typeof MODEL_FIELDS[number], string>;
type CatalogQuery = { query: string; kind: string; vendor: string; offset: number; limit: number };

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function parseQuery(args: unknown): CatalogQuery {
  if (args !== undefined && args !== null && (!record(args) || ![Object.prototype, null].includes(Object.getPrototypeOf(args)))) {
    throw new Error('模型目录参数必须是对象');
  }
  const values = (args || {}) as Record<string, unknown>;
  // Do not silently remove project/canvas IDs: that could bypass the scoped client's validation.
  for (const key of Object.keys(values)) if (!PARAMS.has(key)) throw new Error(`模型目录不支持参数：${key}`);
  const text = (key: 'query' | 'kind' | 'vendor', max: number): string => {
    const value = values[key];
    if (value === undefined) return '';
    if (typeof value !== 'string' || value.length > max || (key !== 'query' && !value.trim())) {
      throw new Error(`模型目录 ${key} 必须是${key === 'query' ? '' : '非空'}字符串，最长 ${max} 个字符`);
    }
    return value.trim().toLowerCase();
  };
  const integer = (key: 'offset' | 'limit', fallback: number, min: number, max: number): number => {
    const value = values[key];
    if (value === undefined) return fallback;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) {
      throw new Error(`模型目录 ${key} 必须是 ${min}–${max} 之间的整数`);
    }
    return value;
  };
  return { query: text('query', MAX_QUERY_LENGTH), kind: text('kind', MAX_FILTER_LENGTH), vendor: text('vendor', MAX_FILTER_LENGTH),
    offset: integer('offset', 0, 0, Number.MAX_SAFE_INTEGER), limit: integer('limit', DEFAULT_LIMIT, 1, MAX_LIMIT) };
}

function pageResult(result: CanvasMcpResult, query: CatalogQuery): CanvasMcpResult {
  // Only the public models.list success shape is understood here. Preserve errors and future
  // result formats in full rather than accidentally turning an error into an empty catalog.
  if (result.isError || result.content?.length !== 1) return result;
  const block = result.content[0];
  if (block.type !== 'text' || typeof block.text !== 'string') return result;
  let parsed: unknown;
  try { parsed = JSON.parse(block.text); } catch { return result; }
  if (!record(parsed) || Object.keys(parsed).some(key=>key!=='models' && key!=='shotBlockingModelPreferences') || !Array.isArray(parsed.models)
    || !parsed.models.every(model => record(model) && MODEL_FIELDS.every(field => typeof model[field] === 'string'))) return result;
  const models = (parsed.models as Model[]).filter(model =>
    (!query.kind || model.kind.toLowerCase() === query.kind)
    && (!query.vendor || model.vendor.toLowerCase() === query.vendor)
    && (!query.query || ['kind', 'vendor', 'modelKey', 'label'].some(field => (model[field] as string).toLowerCase().includes(query.query))));
  const rows = models.slice(query.offset, query.offset + query.limit);
  const next = query.offset + rows.length;
  const page = { ...parsed, models: rows, total: models.length, offset: query.offset, nextOffset: next < models.length ? next : null };
  return {
    ...result,
    content: [{ ...block, text: JSON.stringify(page) }],
    ...(result.structuredContent && { structuredContent: page }),
  };
}

/** Opt-in native view: the underlying client still authorizes every request against its turn scope.
 * Codex retains its existing persisted dynamic-tool schema; this never changes public MCP tools. */
export function withWorkBuddyModelCatalog(client: CanvasMcpClient): CanvasMcpClient {
  return {
    async listTools() {
      return (await client.listTools()).map(tool => tool.name !== TOOL_NAME ? tool : {
        ...tool,
        description: `${tool.description || '查询当前可用的生成模型。'} 返回分页模型目录，默认每页20条、最多100条。先用 query 搜索需要的能力、vendor、modelKey或名称，可配合 kind/vendor 精确筛选；total为筛选后总数，nextOffset非空时可继续翻页。仅在需要选择生成模型时调用。`,
        inputSchema: { type: 'object', additionalProperties: false, properties: {
          query: { type: 'string', maxLength: MAX_QUERY_LENGTH, description: '在 kind、vendor、modelKey、label 中进行不区分大小写的子串搜索；留空不过滤。可直接搜索完整 modelKey。' },
          kind: { type: 'string', minLength: 1, maxLength: MAX_FILTER_LENGTH, description: '精确模型类型，如 text、image、video、audio。' },
          vendor: { type: 'string', minLength: 1, maxLength: MAX_FILTER_LENGTH, description: '精确 vendor 标识。' },
          offset: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER, default: 0, description: '筛选结果偏移；续页使用 nextOffset。' },
          limit: { type: 'integer', minimum: 1, maximum: MAX_LIMIT, default: DEFAULT_LIMIT, description: '每页模型数。' },
        } },
      });
    },
    async callTool(name, args) {
      if (name !== TOOL_NAME) return client.callTool(name, args);
      const query = parseQuery(args);
      return pageResult(await client.callTool(name, {}), query);
    },
  };
}

/** The same bounded catalog is shared by newly connected native canvas agents. */
export const withNativeModelCatalog = withWorkBuddyModelCatalog;
