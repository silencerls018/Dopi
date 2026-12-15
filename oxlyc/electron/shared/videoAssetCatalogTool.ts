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
  description: '读取当前项目供视频提示词引用的资产。返回卡片标识 id、当前引用名 name、分类、别名、所属场次和 hasReferenceMedia（是否已有媒体）。视频提示词里写 @ 加目录中的完整 name，宿主会绑定具体资产。尚无图片的卡片可以按名称写入视频提示词。文件引用只使用实际读取到的媒体 URL，禁止用卡片 id 或 name 拼接文件地址。用 scene 选场，用 nextOffset 续读。',
  inputSchema: { type: 'object', properties: {
    projectId: { type: 'string' }, scene: { type: 'string', description: '目标子项目的 canvasId，或剧本场次（例如 1-3）。省略时返回整个项目的资产。' },
    offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 200 },
  }, additionalProperties: false },
  build: ({ projectId, ...args }: Record<string, unknown>) => ({ projectId, ...query.parse(args) }),
} as const
