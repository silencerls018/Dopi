import React from 'react'
import { createRoot } from 'react-dom/client'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import PromptEditor from '../../src/workbench/assets/PromptEditor'
import type { MentionSuggestionItem } from '../../src/workbench/assets/AssetMentionSuggestionList'
import type { PreviewRequest } from '../../electron/media/previewCacheContract'
import type { Editor } from '@tiptap/react'
import type { DesktopBridge } from '../../src/desktop/bridge'

const count = 3000
const params = new URLSearchParams(location.search)
const local = params.has('local')
const audit = { requests: [] as PreviewRequest[], selected: null as MentionSuggestionItem | null, editor: null as Editor | null }
Object.assign(window, { mentionAudit: audit })
if (local) {
  window.oxlycDesktop = { previewCache: {
    lookup: async (requests: PreviewRequest[]) => {
      audit.requests.push(...requests)
      return requests.map(() => null)
    },
    generate: async (request: PreviewRequest) => {
      await new Promise((resolve) => setTimeout(resolve, 8))
      return { url: `/thumbnail/${encodeURIComponent(request.url)}.png` }
    },
  } } as unknown as DesktopBridge
}
const visualThumbnail = (index: number) => {
  const width = index % 2 ? 128 : 72, height = index % 2 ? 72 : 128
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="#789182"/><circle cx="${width * .65}" cy="${height * .28}" r="14" fill="#e4cb93"/><path d="M0 ${height}L${width * .35} ${height * .4}L${width} ${height}Z" fill="#334c49"/></svg>`)
}
const items: MentionSuggestionItem[] = Array.from({ length: count }, (_, index) => ({
  key: `item-${index}`,
  url: params.has('visual') ? visualThumbnail(index) : local ? `oxlyc-local://asset/source-project/image-${index}.png` : `/image/${index}.png`,
  label: params.has('visual')
    ? ['898094980_458fdbedf40a44f0b3c56a9ab642_角色参考.png', '角色设定 · 正面与侧面参考', '场景参考 · 山间建筑与远处的群山', '道具素材 · 不同角度的外观细节', '光影参考 · 暖色傍晚的室内空间'][index % 5]
    : `asset-${index}`,
  assetKind: 'image',
  group: index === 0 ? 'current' : index < 100 ? 'canvas' : 'library',
  ...(index === 0 ? { index: 0 } : {}),
}))
items.push({ key: 'audio', url: '/audio.mp3', label: 'sound', assetKind: 'audio', group: 'library' })
items.push({ key: 'video', url: '/video.mp4', label: 'movie', assetKind: 'video', group: 'library' })
function App() {
  const [value, setValue] = React.useState('')
  return <div style={{ margin: 40, width: 'calc(100vw - 80px)', maxWidth: 600 }}>
    <PromptEditor value={value} onChange={setValue}
      mentionSearch={(query) => items.filter((item) => item.label.includes(query))}
      onMentionSelect={(item) => { audit.selected = item; return 1 }}
      onReady={(editor) => { audit.editor = editor }} />
    <output id="prompt">{value}</output>
  </div>
}
createRoot(document.getElementById('root')!).render(<App />)
