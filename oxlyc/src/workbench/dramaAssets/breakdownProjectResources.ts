import { priorDirectory, type RawProject } from './originalBreakdownMerge'

const assetFiles = { 人物资产: 'character', 场景资产: 'scene', 道具资产: 'prop' } as const
const continuityCategories = Object.values(assetFiles)
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)

/** Each resource is lossless text. The material reader pages the requested resource. */
export function buildBreakdownProjectResources(raw: RawProject | null, continuity?: string) {
  const resources: Record<string, string> = {}
  const directory = priorDirectory(raw)
  if (directory.project && Object.values(directory.project).some(value => value !== undefined)) {
    resources['project/overview.json'] = JSON.stringify(directory.project)
  }
  if (directory.canon !== undefined) resources['project/canon.json'] = JSON.stringify(directory.canon)
  if (directory.roles?.length) {
    resources['project/roles.json'] = JSON.stringify({ columns: ['key', '名称', '类型', '外部底图'], rows: directory.roles })
  }
  if (directory.sceneIds?.length) resources['project/scene-ids.json'] = JSON.stringify(directory.sceneIds)
  for (const [category, file] of Object.entries(assetFiles)) {
    const rows = directory.assets?.[category]
    if (!rows?.length) continue
    const columns = ['标准名', '角色', 'family', 'variant', ...(file === 'character' ? ['人物底图'] : [])]
    resources[`project/assets-${file}.json`] = JSON.stringify({ columns, rows, versionContext: directory.versionContext?.[category] })
  }

  if (continuity?.trim()) {
    // Historic checkpoints can contain free text. Preserve it verbatim, including
    // future formats whose fields or categories we do not yet know how to split.
    let saved: unknown
    try { saved = JSON.parse(continuity) } catch { /* Historical free-form notes. */ }
    if (object(saved) && Object.keys(saved).every(key => key === 'cards' || key === 'identityRules')
      && Array.isArray(saved.cards) && Array.isArray(saved.identityRules)
      && saved.cards.every(card => object(card) && continuityCategories.some(category => category === card.category))) {
      for (const category of continuityCategories) {
        const cards = saved.cards.filter(card => card.category === category)
        if (cards.length) resources[`project/continuity-${category}.json`] = JSON.stringify(cards)
      }
      if (saved.identityRules.length) resources['project/identity-rules.json'] = JSON.stringify(saved.identityRules)
    } else {
      resources['project/continuity.txt'] = continuity
    }
  }
  const hint = Object.keys(resources).length
    ? '本轮 project/ 资料可按主题分页读取。按本段原文核对已登记场号、角色 key、资产标准名与连戏；沿用相关身份规则、选定底图和手改提示词。'
    : ''
  return { resources, hint }
}
