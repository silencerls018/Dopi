import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import { OxlycSelect } from '../../src/design/OxlycSelect'

const count = Number(new URLSearchParams(location.search).get('count') || 300)
const options = Array.from({ length: count }, (_, index) => ({
  value: String(index), label: `Model ${index}`, trailing: 'Provider', disabled: index === 1,
}))
const audit = { started: 0, mountedMs: 0, commits: 0 }
Object.assign(window, { dropdownAudit: audit })
function Panel() {
  const [value, setValue] = React.useState('0')
  React.useLayoutEffect(() => { audit.commits++ })
  React.useEffect(() => { requestAnimationFrame(() => { audit.mountedMs = performance.now() - audit.started }) }, [])
  return <section data-panel>
    <OxlycSelect ariaLabel="Model" value={value} options={options} onChange={setValue} />
    <OxlycSelect ariaLabel="Count" value="1" options={[{ value: '1', label: 'One' }]} onChange={() => {}} />
    <output>{value}</output>
  </section>
}
function App() {
  const [opened, setOpened] = React.useState(false)
  return <MantineProvider><main style={{ padding: 40 }}>
    <button onClick={() => { audit.started = performance.now(); setOpened(!opened) }}>Toggle panel</button>
    <button>Outside</button>
    {opened && <Panel />}
  </main></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
