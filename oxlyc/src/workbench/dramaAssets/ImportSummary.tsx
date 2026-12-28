import { useTranslation } from 'react-i18next'
import { flowLabel } from './assetFlowLabels'
import { PropProductionReview } from './PropProductionReview'
import { decideProp, isProductionAsset } from '../../../electron/shared/drama/productionRules'
import type { DramaLibrary } from './model'
import { useMemo } from 'react'
import { inspectDramaPromptText, type DramaPromptLanguage } from '../../../electron/shared/drama/promptLanguage'
import { ImagePromptLanguageField } from './ImagePromptLanguageField'

export function ImportSummary({
  previous,
  preview,
  setPreview,
  todos,
  language,
  onLanguageChange,
}: {
  previous?: DramaLibrary
  preview: DramaLibrary
  setPreview: (value: DramaLibrary) => void
  todos: string[]
  language?: DramaPromptLanguage
  onLanguageChange: (value: DramaPromptLanguage) => void
}) {
  useTranslation()
  const languageCounts = useMemo(() => {
    const ambiguous = []
    let paired = 0
    for (const asset of preview.assets.filter(isProductionAsset)) {
      const sources = [asset.prompt, ...asset.dependencies.map(d => d.editPrompt)]
      const kinds = sources.map(text => inspectDramaPromptText(text).kind)
      if (kinds.includes('ambiguous')) ambiguous.push(asset.name)
      else if (kinds.includes('pair')) paired++
    }
    return { ambiguous, paired }
  }, [preview.assets])
  const conflicts =
    preview?.assets.filter((a) => {
      const old = previous?.assets.find((p) => p.id === a.id)
      return (
        old &&
        !a.archived &&
        old.prompt !== old.sourcePrompt &&
        old.sourcePrompt !== a.sourcePrompt &&
        a.prompt !== a.sourcePrompt
      )
    }) || []
  const oldById = new Map(previous?.assets.map((a) => [a.id, a]))
  const active = preview?.assets.filter(isProductionAsset) || []
  return (
    <>
      <h3>{preview.title}</h3>
      <p>
        {preview.scenes.length}{flowLabel(' 场 · ')}{active.filter((a) => a.category === 'character').length}{flowLabel(' 个角色造型 ·')}{' '}
        {active.filter((a) => a.category === 'scene').length}{flowLabel(' 个场景 ·')}{' '}
        {active.filter((a) => a.category === 'prop').length}{flowLabel(' 件道具')}
      </p>
      <p>
        {flowLabel('新增 ')}{active.filter((a) => !oldById.has(a.id)).length}{flowLabel(' 项，匹配已有')}{' '}
        {active.filter((a) => oldById.has(a.id)).length}{flowLabel(' 项，本次归档')}{' '}
        {preview.assets.filter((a) => a.archived && !oldById.get(a.id)?.archived).length}{flowLabel(' 项。')}
      </p>
      <PropProductionReview library={preview} onChoose={(id, decision, host) => setPreview(decideProp(preview, id, decision, host))} />
      {languageCounts.paired > 0 && <>
        <p>{flowLabel('已识别 ')}{languageCounts.paired}{flowLabel(' 张双语资产卡，两个版本都会保留。')}</p>
        <ImagePromptLanguageField value={language} onChange={onLanguageChange} />
      </>}
      {languageCounts.ambiguous.length > 0 && <details>
        <summary>{languageCounts.ambiguous.length}{flowLabel(' 张卡的中英文段落需要核对')}</summary>
        <p>{languageCounts.ambiguous.join(flowLabel('、'))}</p>
        <p>{flowLabel('入库后可在资产详情中编辑用词，给各段标明「中文：」和「English:」。')}</p>
      </details>}
      {!!todos.length && (
        <details>
          <summary>{flowLabel('待确认事项（')}{todos.length}{flowLabel('）')}</summary>
          <p>{flowLabel('这些核对备注会随工作稿保留。')}</p>
          <ul>
            {todos.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </details>
      )}
      {conflicts.map((a) => (
        <details key={a.id}>
          <summary>{a.name}{flowLabel(' · 来源提示词有更新，已保留手改')}</summary>
          <p>{a.sourcePrompt}</p>
          <button
            onClick={() =>
              setPreview({
                ...preview,
                assets: preview.assets.map((x) => (x.id === a.id ? { ...x, prompt: x.sourcePrompt } : x)),
              })
            }
          >
            {flowLabel('采用来源提示词')}
          </button>
        </details>
      ))}
    </>
  )
}
