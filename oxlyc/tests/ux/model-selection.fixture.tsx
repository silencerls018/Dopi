import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { OnboardingDrawer } from '../../src/ui/onboarding/OnboardingDrawer'
import { ModelPickerScreen } from '../../src/ui/onboarding/ModelPickerScreen'
import { setAppLocale } from '../../src/i18n'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/settings/modelConnections.css'

setAppLocale('zh-CN')
Object.assign(window, { selectionFixture: { locale: setAppLocale } })
const candidates = Array.from({ length: 2000 }, (_, i) => ({ id: `candidate-${i}`, kind: i < 1000 ? 'image' : 'video' }))
function App() {
  const [mode, setMode] = React.useState('card')
  return <main style={{ width: 'min(1050px, calc(100vw - 32px))', margin: '20px auto' }}>
    <nav style={{ display: 'flex', gap: 20, marginBottom: 15 }}>
      <button onClick={() => setMode('card')}>接入卡测试</button><button onClick={() => setMode('picker')}>候选模型测试</button><button onClick={() => setMode('closed')}>关闭面板测试</button>
    </nav>
    {mode === 'card' ? <OnboardingDrawer includeLibtv={false} presentation="settings" /> : mode === 'picker' ?
      <ModelPickerScreen candidates={candidates} initialSelected={[]} sourceName="Fixture" host="" total={candidates.length} fetching={false}
        onBack={() => setMode('card')} onRefetch={() => {}} onConfirm={() => {}} /> : <p>面板已关闭</p>}
  </main>
}
createRoot(document.getElementById('root')!).render(<MantineProvider defaultColorScheme="dark"><App /></MantineProvider>)
