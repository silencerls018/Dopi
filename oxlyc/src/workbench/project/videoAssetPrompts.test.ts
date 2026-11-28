import { describe, expect, it } from 'vitest'
import { resolveVideoAssetPrompt } from './videoAssetPrompts'
import type { VideoCatalogAsset } from './videoAssetCatalog'

const asset = (id: string, name: string, category: VideoCatalogAsset['category'], aliases: string[], scene: string): VideoCatalogAsset =>
  ({ id, name, aliases, category, sceneIds: [scene], canvasIds: [] })
const assets = [
  asset('civil', '林岚（便装）', 'character', ['林岚'], '1-2'),
  asset('uniform', '林岚1-3', 'character', ['林岚', '林警官'], '1-3'),
  asset('voice', '林岚对白干声', 'audio', ['林岚音色'], '1-3'),
  asset('key', '旧铜钥匙', 'prop', ['钥匙'], '1-3'),
]
const template = '[素材引用]\r\n@林岚 林岚参考音@林岚音色；\r\n@钥匙 钥匙；\r\n@分镜 作为林岚的分镜参考图；\r\n@站位 作为林岚的站位参考图。\r\n\r\n[剧本原文]\r\n林岚说：「保留 @钥匙 和 @林岚！」\r\n'
const resolve = (prompt: string, directory = assets, bindings?: unknown) =>
  resolveVideoAssetPrompt({ prompt, scene: 'SCENE 03', bindings }, directory, '1-2', 'canvas2')

describe('拆资产与视频模板 v3 共用项目中的实际名称', () => {
  it('by scene and category, rewrites only exact tags and their repeated display name', () => {
    const result = resolve(template)
    expect(result.prompt).toBe(template.replace('@林岚 林岚参考音@林岚音色；', '@林岚1-3 林岚1-3参考音@林岚对白干声；').replace('@钥匙 钥匙；', '@旧铜钥匙 旧铜钥匙；'))
    expect(result.meta.videoAssetBindings?.map(b => b.id)).toEqual(['uniform', 'voice', 'key'])
    expect(resolve(result.prompt, assets, result.meta.videoAssetBindings)).toEqual(result)
  })
  it('uses the prior ID after a user rename, even when another asset now has the old name', () => {
    const first = resolve(template)
    const renamed = [...assets.map(a => a.id === 'uniform' ? { ...a, name: '林岚·巡警' } : a),
      asset('other','林岚1-3','character',[],'1-3')]
    expect(resolve(first.prompt, renamed, first.meta.videoAssetBindings).prompt).toContain('@林岚·巡警 林岚·巡警参考音')
  })
  it('omits the optional voice clause only when the project has no matching audio', () => {
    const result = resolve(template, assets.filter(a => a.category !== 'audio'))
    expect(result.prompt).toContain('@林岚1-3 林岚1-3；')
    expect(result.meta.videoAssetBindings?.map(b => b.id)).toEqual(['uniform', 'key'])
  })
  it('supports the quick-video heading and leaves references in directions and dialogue untouched', () => {
    const prompt = '素材引用：\n@钥匙 钥匙，\n\n固定文字：\n特写 @钥匙。\n剧本原文：\n「把 @钥匙 给我。」'
    expect(resolve(prompt).prompt).toBe(prompt.replace('@钥匙 钥匙，', '@旧铜钥匙 旧铜钥匙，'))
  })
  it('reports ambiguous names and unknown whole names before committing a draft', () => {
    const both = [...assets, asset('other', '林岚（夜戏）', 'character', ['林岚'], '1-3')]
    expect(() => resolve(template, both)).toThrow('对应多个资产')
    expect(() => resolve(template.replace('@钥匙 钥匙', '@钥匙扣 钥匙扣'))).toThrow('钥匙扣')
  })
  it('preserves preexisting media chips and handles projects without an asset directory', () => {
    const prompt = template.replace('@钥匙 钥匙', '@[asset:local%2Fkey] 旧铜钥匙')
    expect(resolve(prompt).prompt).toContain('@[asset:local%2Fkey] 旧铜钥匙')
    expect(resolve(template, []).prompt).toBe(template)
  })
  it('keeps the stable ID and updates the display name after magic linking turns a tag into a saved chip', () => {
    const first = resolve('[素材引用]\n@钥匙 钥匙；')
    const renamed = assets.map(a => a.id === 'key' ? { ...a, name: '仓库钥匙', imageUrl: 'project://key' } : a)
    const result = resolve('[素材引用]\n@[asset:project%3A%2F%2Fkey] 旧铜钥匙；', renamed, first.meta.videoAssetBindings)
    expect(result.prompt).toBe('[素材引用]\n@[asset:project%3A%2F%2Fkey] 仓库钥匙；')
    expect(result.meta.videoAssetBindings).toEqual([{ id: 'key', name: '仓库钥匙', tag: '钥匙' }])
  })
})
