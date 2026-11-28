import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import i18n from '../../src/i18n'
import WorkbenchEditor from '../../src/workbench/creation/WorkbenchEditor'
import { useWorkbenchStore as store } from '../../src/workbench/workbenchStore'
import { parseScriptScenes } from '../../src/workbench/creation/scriptOutline'
import { extractWorkbenchDocumentText } from '../../src/workbench/creation/creationAiModes'
import { normalizeWorkbenchDocument } from '../../src/workbench/workbenchTypes'

await i18n.changeLanguage('zh-CN')
const initial = normalizeWorkbenchDocument({ version: 1, title: '剧本格式回归', updatedAt: 1, contentJson: { type: 'doc', content: [
  { type: 'paragraph' },
  { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '1-1 日 外 城墙' }] },
  { type: 'paragraph', content: [{ type: 'text', text: '▲五张脸，一张一张切过去。' }] },
  { type: 'paragraph', content: [{ type: 'text', text: '旁白', marks: [{ type: 'bold' }] }, { type: 'text', text: '（OV）：奋勇抗敌，浴血奋战——' }] },
  { type: 'paragraph' },
  { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: '1-2 夜 内 房间' }] },
  { type: 'paragraph', content: [{ type: 'text', text: '保留其它场次', marks: [{ type: 'italic' }] }, { type: 'hardBreak' }, { type: 'text', text: '保留真实换行' }] },
] } })
store.getState().setWorkbenchDocument(initial)
let writes = 0
store.subscribe((state, previous) => { if (state.workbenchDocument !== previous.workbenchDocument) writes++ })
Object.assign(window, { richtextTest: { initial: store.getState().workbenchDocument, store, snapshot: () => ({ document: store.getState().workbenchDocument, writes }) } })
function App() {
  const [selection, setSelection] = React.useState(-1)
  const document = store(state => state.workbenchDocument)
  const scenes = parseScriptScenes(extractWorkbenchDocumentText(document))
  return <MantineProvider><main style={{ padding: 20, height: '100vh', boxSizing: 'border-box', display: 'grid', gridTemplateRows: '40px 1fr' }}>
    <nav>{['全文', '第一场', '第二场'].map((name, index) => <button key={name} onClick={() => setSelection(index - 1)}>{name}</button>)}</nav>
    <WorkbenchEditor scene={scenes[selection] || null} />
  </main></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
