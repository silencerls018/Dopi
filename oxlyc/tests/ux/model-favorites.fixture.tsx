import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/nodes/nodeInlineComposer.css'
import type { ModelOption } from '../../src/config/models'
import InlineParameterBar from '../../src/workbench/generationCanvas/nodes/InlineParameterBar'

await i18n.changeLanguage('zh-CN')
const kinds = ['image', 'video', 'audio'] as const
function optionsFor(kind: typeof kinds[number]): ModelOption[] {
  return Array.from({ length: 32 }, (_, index) => ({
    value: `${kind}-${index}`, modelKey: `${kind}-${index}`, kind, vendor: 'fixture',
    label: `${kind} Model ${index}`, meta: { canonicalModelId: `${kind}-model-${index}` },
  }))
}
const options = Object.fromEntries(kinds.map(kind => [kind, optionsFor(kind)])) as Record<typeof kinds[number], ModelOption[]>
function ModelNode({ kind, index }: { kind: typeof kinds[number]; index: number }) {
  const [selected, setSelected] = React.useState(options[kind][0])
  const [writes, setWrites] = React.useState(0)
  return <section data-kind={kind} data-index={index} style={{ marginBottom: 24 }}>
    <h3>{kind} 节点 {index + 1}</h3>
    <InlineParameterBar inline modelOptions={options[kind]} selectedModelOption={selected}
      modelCatalogStatus={{ message: '' }} renderedControls={[]} archetype={null} meta={{}}
      onModelChange={value => { setSelected(options[kind].find(option => option.value === value)!); setWrites(current => current + 1) }}
      onCatalogControlChange={() => {}} onParameterControlChange={() => {}} />
    <output>{selected.value}:{writes}</output>
  </section>
}
function App() {
  return <MantineProvider><main style={{ padding: '340px 40px 40px' }}>
    <button onClick={() => document.documentElement.setAttribute('data-mantine-color-scheme', 'dark')}>深色主题</button>
    <button style={{ position: 'fixed', top: 16, right: 16 }}>Outside</button>
    <ModelNode kind="image" index={0} /><ModelNode kind="image" index={1} />
    <ModelNode kind="video" index={0} /><ModelNode kind="audio" index={0} />
  </main></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
