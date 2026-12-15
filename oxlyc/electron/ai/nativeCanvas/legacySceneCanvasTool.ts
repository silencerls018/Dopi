// Persisted native sessions keep their advertised, project-scoped tool schema.
export const sceneDescriptionBeforeShotBlocking =
  '在当前项目库创建、查询和复用子项目（subproject、episode、场次画布）。每集一个子项目时按集名传 scene。list 列出子项目，指定 scene 可查其中的节点。place 按名称创建或复用子项目，省略 drafts 和 nodeIds 即可建空；传 drafts 按组名 title 直接放入视频或图片草稿，重试沿用组的 key。用 nodeIds 移入来源画布的已有节点。站位图片带 blocking 的真实 sceneId 与 A/B 槽位。每次处理一个子项目。'

export const sceneDescriptionBeforeSubprojects =
  '管理当前项目的独立场次画布。list 列场次，指定 scene 列出该场节点。place 复用或创建指定场次，不切换当前画布。用 nodeIds 移入当前画布的已有节点，用 drafts 建视频或图片草稿。站位图片带 blocking 的真实 sceneId 与 A/B 槽位。每次处理一个场次。'

export const legacySceneCanvasTool = {
  name: 'oxlyc_scene_canvas',
  description:
    '管理当前项目的独立场次画布。list 列场次，指定 scene 列出该场节点。place 复用或创建指定场次，不切换当前画布。用 nodeIds 移入当前画布的已有节点，用 drafts 在目标场直接建视频草稿；均省略时只建场次。每次处理一个场次。',
  inputSchema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['list', 'place'] },
      scene: { type: 'string', description: '已有画布的名称或 ID，新场次用名称，如 1-3。' },
      offset: { type: 'integer', minimum: 0 },
      nodeIds: {
        type: 'array',
        items: { type: 'string' },
        description: '要从当前场次移入的真实节点 ID；同场相连节点一起提交。',
      },
      drafts: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            key: { type: 'string', description: '场内稳定镜头键，重试沿用同一个键以复用原节点。' },
            title: { type: 'string' },
            prompt: { type: 'string' },
            modelKey: { type: 'string' },
            params: { type: 'object', additionalProperties: true },
            references: { type: 'array', items: { type: 'string' } },
          },
          required: ['key', 'title', 'prompt'],
          additionalProperties: false,
        },
      },
    },
    required: ['action'],
    additionalProperties: false,
  },
}
