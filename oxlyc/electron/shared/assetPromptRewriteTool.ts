export const ASSET_PROMPT_REWRITE_METHOD = 'drama.rewritePrompts'
export const ASSET_PROMPT_REWRITE_TOOL = 'oxlyc_asset_prompt_rewrite'
export const WRITING_SELECTION_PATH = 'dopi://asset-writing/selection'

export const assetPromptRewriteGuidance =
  '追问刚写的候选原文时，按卡用 read_card 和 promptView=candidate 回读，逐字贴出 prompt，另有 editPrompt 时标明它是垫图编辑指令。未查到就说明，不按记忆重写，不拿正式卡或其他版本冒充。' +
  '用户给出本次模板或写词规则时，在 read、material 和 submit 传相同的 rules 原文，省略 promptSkill，不要求另选 Skill。缺少模板正文时请用户补充。' +
  '给已入库资产写词、补词或重写提示词，用 ' + ASSET_PROMPT_REWRITE_TOOL + '。用户要调整一张已有卡的原词时，用 read_card(assetId 或 assetName) 核对唯一卡片，以该卡的现有正文为底稿；多张匹配时先询问。只想看文字、复制或贴给用户时直接回复。画布用户要求保存到这张卡时，用 update_card，复制 read_card 返回的 scope、version，只在 edits 中提交要求修改的语种。项目 BOT 用 read 和 submit 暂存待采纳候选。version_conflict 后按 read 重读并根据最新原词重写。' +
  '询问全剧资产装了哪些写词 Skill 或当前用哪个时，调用 material(path="' + WRITING_SELECTION_PATH + '")，按项目实际名称和设置回答。成批写作时用 read 查正式资产库，点名 Skill 时传 promptSkill。' +
  '收到 writing_skill_required 后等待用户选择。已显示写词选择卡时结束本轮，不复述选项、内部参数或重试过程。仅在没有选择卡时逐行列出回执中的写词 Skill 名称，同名项用来源或文件名区分。收到选择后沿用原卡片范围并以所选 ID 作为 promptSkill 执行 read、material 和 submit。' +
  '按用户指定范围，用现有卡片 ID 选择资产；“全部重写”覆盖全部在用卡，“为这个资产写”只选对应卡。' +
  '“没生成的场景或道具”指没有图片（hasImage=false），与缺少提示词（needsWriting=true）分开判断。read 返回 targetFilter 时已按要求筛选，写全部时省略 assetIds。' +
  '跟随上一条明确的对象理解“ksrmj 写词”等简短回复。写作前用 material 读取 read 返回的 SKILL.md 或 writing-rules，按入口指引读取所需资料；同一规则正文已在当前上下文时可以复用。根据现有卡片资料按规则写作，按页用 submit 暂存候选。完成后告知用户在资产库“批量写提示词”查看并采纳。' +
  '这个流程复用现有卡片，只处理提示词，保留原剧本和场次。用户指向画布节点并要求修改节点里的词时，读取并编辑该节点；独立创作单条提示词时直接在聊天交付。'

const promptFields = {
  prompt: { type: 'string', description: '完整的成品提示词，保留所用 Skill 的写法' },
  editPrompt: { type: 'string', description: '有参考图依赖时的编辑提示词' },
}

export const previousAssetPromptRewriteDescription = '调整单张已有资产提示词时，read_card 按唯一 assetId 或 assetName 读原词、editable 及 version；明确要求写回时 update_card 传原 scope、version 和 edits，只改指定卡与相应语言。用户要求贴词时在聊天交付正文。成批写词用 read 按 assetIds、offset 取卡片，material 读规则，submit 用同一 scope、最新 version 和 changes 暂存到“批量写提示词”预览，由用户核对采纳。'

export const assetPromptRewriteTool = {
  name: ASSET_PROMPT_REWRITE_TOOL,
  method: ASSET_PROMPT_REWRITE_METHOD,
  description: '按 assetId 或 assetName 用 read_card 核对原词。追问刚写的候选原文时加 promptView=candidate，逐字转达已查到的正文。明确要求写回正式卡用 update_card 传原 scope、version 和 edits。成批写词用 read 按 assetIds、offset 取卡片，material 读规则，submit 用同一 scope、最新 version 和 changes 暂存候选，由用户核对采纳。用户模板用 rules。',
  inputSchema: { type: 'object', properties: {
    action: { type: 'string', enum: ['read', 'material', 'submit', 'read_card', 'update_card'] },
    projectId: { type: 'string' },
    promptSkill: { type: 'string', description: '已安装的写词 Skill 名称或 ID，省略则沿用项目设置。' },
    rules: { type: 'string', description: '本次用户明确提供的完整模板或写词规则。不要同时传 promptSkill。' },
    promptView: { type: 'string', enum: ['candidate', 'saved'], description: '仅 read_card。candidate 读取待审核候选，saved 按 promptSkill 的已保存 ID 读取写词成品，省略则读取正式卡。' },
    assetIds: { type: 'array', items: { type: 'string' }, description: '指定目标卡片。read 与 submit 使用同一组选中 ID；全库写词时两者都省略。' },
    assetId: { type: 'string', description: '单卡读取或保存使用正式资产卡 ID' },
    assetName: { type: 'string', description: '单卡 read_card 可用用户指定的名称查找，和 assetId 二选一' },
    edits: { type: 'object', properties: { zh: { type: 'string' }, en: { type: 'string' }, original: { type: 'string' } },
      additionalProperties: false, minProperties: 1, description: 'update_card 只填写需要修改的语言版本。以 read_card.editable 的全文为底稿，保留用户未要求改动的内容，提交该版完整正文。' },
    offset: { type: 'integer', minimum: 0, description: 'read 或 material 的下一页位置' },
    path: { type: 'string', description: 'material 要读取的 Skill 内相对路径' },
    version: { type: 'string', description: '单卡使用 read_card 的版本；批量使用同选区 read 或 submit 的版本' },
    changes: { type: 'array', minItems: 1, items: { type: 'object', properties: {
      id: { type: 'string' }, ...promptFields, statePrompts: { type: 'array', items: { type: 'object',
        properties: { label: { type: 'string' }, ...promptFields }, required: ['label', 'prompt'], additionalProperties: false } },
    }, required: ['id', 'prompt'], additionalProperties: false } },
  }, required: ['action'], additionalProperties: false },
  build: (args: Record<string, unknown>) => args,
} as const

// Project BOTs have a project token. Direct saves also require the canvas turn's card-edit authorization.
const { edits: _cardEdits, ...previewProperties } = assetPromptRewriteTool.inputSchema.properties
export const botAssetPromptRewriteCatalog = {
  name: ASSET_PROMPT_REWRITE_TOOL,
  description: 'read_card 按 assetId 或 assetName 读取单张卡的原词；read、material 和 submit 用于按选区暂存写词候选，由用户在全剧资产库核对并采纳。',
  inputSchema: { ...assetPromptRewriteTool.inputSchema, properties: {
    ...previewProperties, action: { type: 'string', enum: ['read', 'material', 'submit', 'read_card'] },
    assetId: { type: 'string', description: '单卡读取使用正式资产卡 ID' },
  } },
}
