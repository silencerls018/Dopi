import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import TextDocumentNode from '../../src/workbench/generationCanvas/nodes/render/TextDocumentNode'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { linkedMarkdownNodePatch } from '../../src/workbench/generationCanvas/model/linkedMarkdownPrompts'
import { ConfirmDialogHost } from '../../src/design'
const markdown = Array.from({length:10}, (_,i)=>`## 节点 ${i+1} ${'很长的雪景人物标题'.repeat(12)} · ${24 - i} 秒\n\n\`\`\`text\nNatural light ${i+1}. Negative prompt: CGI.\n\`\`\``).join('\n\n')
const patch = linkedMarkdownNodePatch({}, markdown)
const node = { id:'md',kind:'text',title:'美术提示词.md',position:{x:0,y:0},status:'idle',prompt:markdown,contentJson:patch.contentJson }
useGenerationCanvasStore.setState({nodes:[node] as any,edges:[]})
Object.assign(window, { readVideoSettings: () => useGenerationCanvasStore.getState().nodes
  .filter((item) => item.kind === 'video').map((item) => ({ title: item.title, duration: item.meta?.duration, resolution: item.meta?.resolution })) })
function App(){const node=useGenerationCanvasStore(s=>s.nodes[0]);return <MantineProvider><ConfirmDialogHost/><div id="frame" style={{width:280,height:240,margin:20}}><TextDocumentNode node={node}/></div></MantineProvider>}
createRoot(document.getElementById('root')!).render(<App/> )
