import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import type { DramaAsset, DramaAssetCategory, DramaUsage } from './model'
import { wardrobeCardInstruction } from '../../../electron/shared/drama/wardrobeEdit'
import type { LibraryDocument } from './librarySession'
import { sceneLabel } from './manualSceneChoice'

export const categoryLabels = { character: '人物造型', scene: '场景', prop: '道具' } as const satisfies Record<DramaAssetCategory, string>
export const categoryOrder: DramaAssetCategory[] = ['character', 'scene', 'prop']
export type DramaReportRow = DramaUsage & { assets: DramaAsset[] }

export function getReportRows(doc: LibraryDocument): DramaReportRow[] {
  const grouped = new Map<string, DramaReportRow>()
  for (const asset of doc.library.assets) {
    if (asset.archived) continue
    for (const u of asset.usages) {
      const key = JSON.stringify([u.sceneId, u.fragment, u.roleKey, u.fit, u.state])
      let row = grouped.get(key)
      if (!row) {
        row = { ...u, assets: [] }
        grouped.set(key, row)
      }
      if (!row.assets.includes(asset)) row.assets.push(asset)
    }
  }
  const sceneOrder = new Map(doc.library.scenes.map((s, i) => [s.id, { index: i, fragments: s.fragments }]))
  return [...grouped.values()].sort((a, b) => {
    const left = sceneOrder.get(a.sceneId)
    const right = sceneOrder.get(b.sceneId)
    return (left?.index ?? 0) - (right?.index ?? 0) || (left?.fragments.indexOf(a.fragment) ?? 0) - (right?.fragments.indexOf(b.fragment) ?? 0)
  })
}

export function getReportImage(doc: LibraryDocument, id: string) {
  const url = doc.generation[id]?.selected?.url
  // The desktop exporter resolves these project-owned files and embeds their bytes.
  return typeof url === 'string' && /^oxlyc-local:\/\/asset\/[^\s"'<>?#\\]+$/u.test(url) ? url : ''
}

function escape(value: string) {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

function id(prefix: string, key: string) {
  return prefix + '-' + encodeURIComponent(key)
}

/** Local navigation uses generated IDs only. No authored text is evaluated as markup or script. */
export function renderDramaReportHtml(doc: LibraryDocument): string {
  const assets = doc.library.assets.filter(isProductionAsset)
  const rows = getReportRows(doc)
  const imageCount = assets.filter(a => getReportImage(doc, a.id)).length
  const link = (prefix: string, key: string, name: string) => '<a href="#' + escape(encodeURIComponent(id(prefix, key))) + '">' + escape(name) + '</a>'
  const assetLink = (a: DramaAsset) => isProductionAsset(a) ? link('asset', a.id, a.name)
    : escape(a.canonicalName + (a.propProduction?.decision === 'integrated' ? '（随场景／造型制作）' : '（待确认）'))
  const prompt = (label: string, content: string) => '<details><summary>' + label + '</summary><pre>' + escape(content) + '</pre><button class="copy">复制' + label + '</button></details>'
  function card(a: DramaAsset) {
    const wardrobe = wardrobeCardInstruction(a)
    const url = getReportImage(doc, a.id)
    const scenes = [...new Set(a.usages.map(u => u.sceneId))]
    const refs = a.dependencies.map(dep => {
      const source = assets.find(item => item.id === dep.sourceId)
      return '<p>参考底图 · ' + (source ? assetLink(source) : escape(dep.sourceName) + '（待绑定）') + '</p>' + (wardrobe === undefined ? prompt('编辑指令', dep.editPrompt) : '')
    }).join('')
    const states = (a.states || []).map(s => '<li>' + escape(s.label) + ' · ' + s.scenes.map(sc => link('scene', sc, sc)).join('、') + '</li>').join('')
    return '<article id="' + escape(id('asset', a.id)) + '">' + (url ? '<img loading="lazy" src="' + escape(url) + '" alt="' + escape(a.name) + '">' : '') +
      '<h3>' + escape(a.name) + '</h3>' + (a.name !== a.canonicalName ? '<p>' + escape(a.canonicalName) + '</p>' : '') +
      '<p>' + (scenes.length ? '使用场次 · ' + scenes.map(sc => link('scene', sc, sc)).join('、') : '仅作参考') + '</p>' +
      refs + prompt(wardrobe !== undefined ? '换装指令' : '提示词', wardrobe ?? a.prompt) + (states ? '<ul>' + states + '</ul>' : '') + '</article>'
  }
  function record(r: DramaReportRow, byRole: boolean) {
    return '<div class="record"><strong>' +
      (byRole ? link('scene', r.sceneId, sceneLabel({ id: r.sceneId, name: r.sceneName })) : r.roleKey ? link('role', r.roleKey, r.roleName) : '场次公共资产') +
      '</strong>' + (r.fragment ? ' · ' + escape(r.fragment) : '') +
      (r.fit ? '<p>服装 · ' + escape(r.fit) + '</p>' : '') + (r.state ? '<p>外观变化 · ' + escape(r.state) + '</p>' : '') +
      '<p>' + r.assets.map(assetLink).join('　') + '</p></div>'
  }
  const roles = new Map(rows.filter(r => r.roleKey).map(r => [r.roleKey, r.roleName]))
  const catalog = categoryOrder.map(c => '<section><h2>' + categoryLabels[c] + '</h2><div class="cards">' + assets.filter(a => a.category === c).map(card).join('') + '</div></section>').join('')
  const byScene = doc.library.scenes.map(s => '<section id="' + escape(id('scene', s.id)) + '"><h2>' + escape(sceneLabel(s)) + '</h2>' +
    (rows.filter(r => r.sceneId === s.id).map(r => record(r, false)).join('') || '<p>本场没有登记可见资产</p>') + '</section>').join('')
  const byRole = [...roles].map(([key, name]) => '<section id="' + escape(id('role', key)) + '"><h2>' + escape(name) + '</h2>' +
    rows.filter(r => r.roleKey === key).map(r => record(r, true)).join('') + '</section>').join('')
  const body = catalog + '<h1 id="roles">按人查看</h1>' + byRole + '<h1 id="scenes">按场查看</h1>' + byScene
  const todos = doc.library.todos?.length ? '<details><summary>原稿待确认项</summary><ul>' + doc.library.todos.map(t => '<li>' + escape(t) + '</li>').join('') + '</ul></details>' : ''
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'">' +
    '<title>' + escape(doc.library.title) + ' · 全剧总表</title><style>' +
    'html{scroll-padding-top:4em}body{max-width:1160px;margin:auto;padding:1rem;color:#272720;background:#f7f6f0;font:16px/1.6 system-ui,sans-serif}nav{position:sticky;top:0;background:#f7f6f0;padding:.6rem 0;border-bottom:1px solid #aaa}nav a{margin-right:1.2em}a{color:#365744}a:hover{text-decoration:underline}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,260px),1fr));gap:.8rem}article,.record{padding:1rem;background:white;border:1px solid #d6d5cb;border-radius:.55rem;overflow-wrap:anywhere}img{display:block;max-width:100%;height:145px;object-fit:contain;margin:auto}h1,h2,h3,p{margin:.4em 0}h1{margin-top:1.2em}summary,button{cursor:pointer}pre{white-space:pre-wrap;font:inherit}.record{margin:.5em 0}article:target,section:target{outline:2px solid #66806e}</style>' +
    '<header><h1>' + escape(doc.library.title) + '</h1><p>' + doc.library.scenes.length + ' 场 · ' + assets.length + ' 项资产 · 已选图 ' + imageCount + '</p></header>' +
    '<nav><a href="#catalog">资产清单</a><a href="#roles">按人查看</a><a href="#scenes">按场查看</a></nav><main>' + todos + '<h1 id="catalog">资产清单</h1>' + body +
    '</main><script>document.addEventListener("click",async e=>{' +
    'const b=e.target.closest("button.copy");if(!b)return;const p=b.previousElementSibling;' +
    'try{await navigator.clipboard.writeText(p.textContent);b.textContent="已复制"}catch{' +
    'const r=document.createRange();r.selectNodeContents(p);const s=getSelection();s.removeAllRanges();s.addRange(r);' +
    'let copied=false;try{copied=document.execCommand("copy")}catch{}if(copied)s.removeAllRanges();' +
    'b.textContent=copied?"已复制":"已选中，可复制"}})</script></html>'
}
