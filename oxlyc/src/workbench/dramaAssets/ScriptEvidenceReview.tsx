import { useState } from 'react'
import { categoryNames } from './librarySession'
import { sceneLabel } from './manualSceneChoice'
import type { DramaLibrary } from './model'

export function ScriptEvidenceReview({ library, sourceChecked }: { library: DramaLibrary; sourceChecked: boolean }) {
  const [selection, setSelection] = useState<string>()
  const sceneId = selection ?? library.scenes[0]?.id ?? ''
  const active = library.assets.filter(asset => !asset.archived)
  const unassigned = active.filter(asset => !asset.usages.length)
  const assets = sceneId ? active.filter(asset => asset.usages.some(u => u.sceneId === sceneId)) : unassigned
  return <details className="drama-script-evidence">
    <summary>查看资产、出场与原文依据</summary>
    <label>核对场次
      <select value={sceneId} onChange={e => setSelection(e.target.value)}>
        {library.scenes.map(scene => <option key={scene.id} value={scene.id}>{sceneLabel(scene)}</option>)}
        {(unassigned.length > 0 || library.scenes.length === 0) && <option value="">未关联场次</option>}
      </select>
    </label>
    {!sourceChecked && <p>未对照剧本原文，以下摘句来自工作稿。</p>}
    {!assets.length && <p>本场没有登记资产。</p>}
    {assets.map(asset => {
      const excerpts = new Map<string, Set<string>>()
      for (const usage of asset.usages) {
        if (usage.sceneId !== sceneId) continue
        const quotes = excerpts.get(usage.fragment) ?? new Set<string>()
        if (usage.quote) quotes.add(usage.quote)
        excerpts.set(usage.fragment, quotes)
      }
      return <article key={asset.id}>
        <strong>{asset.name}</strong><small>{categoryNames[asset.category]} · {asset.dependencies.length ? '需参考图' : '可独立制作'}</small>
        {!excerpts.size && <p>{asset.scope || '工作稿未标注出场范围'} · 未收录原文摘句</p>}
        {[...excerpts].map(([fragment, quotes]) => <div key={fragment}>
          {fragment && <p>{fragment}</p>}
          {quotes.size ? [...quotes].map(quote => <blockquote key={quote}>{quote}</blockquote>) : <p>此处未收录原文摘句。</p>}
        </div>)}
      </article>
    })}
  </details>
}
