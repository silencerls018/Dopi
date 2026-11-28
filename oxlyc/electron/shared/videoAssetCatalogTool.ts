import { z } from 'zod'

export const VIDEO_ASSET_CATALOG_TOOL = 'oxlyc_video_asset_catalog'
export const VIDEO_ASSET_CATALOG_METHOD = 'canvas.videoAssetCatalog'

const query = z.object({
  scene: z.string().trim().min(1).max(200).optional(),
  offset: z.number().int().nonnegative().safe().default(0),
  limit: z.number().int().min(1).max(200).default(100),
}).strict()

export const videoAssetCatalogTool = {
  name: VIDEO_ASSET_CATALOG_TOOL,
  method: VIDEO_ASSET_CATALOG_METHOD,
  description: '读取当前项目供视频提示词引用的资产。返回拆资产时的稳定 ID、当前引用名 name、分类、别名及所属场次。用 scene 选场，用 nextOffset 续读。写 @素材引用前用此目录核实名称。',
  inputSchema: { type: 'object', properties: {
    projectId: { type: 'string' }, scene: { type: 'string', description: '可选的项目场次，例如 1-3。' },
    offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 200 },
  }, additionalProperties: false },
  build: ({ projectId, ...args }: Record<string, unknown>) => ({ projectId, ...query.parse(args) }),
} as const
