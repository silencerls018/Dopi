import React from 'react'
import { createRoot } from 'react-dom/client'
import { VendorOnboardCard } from '../../src/ui/onboarding/VendorOnboardCard'
import { ModelCardPresentation } from '../../src/ui/onboarding/modelCardPresentation'
import { KNOWN_VENDORS } from '../../src/config/knownVendors'
import { getDesktopBridge } from '../../src/desktop/bridge'
import { preloadModelOptions, notifyModelOptionsRefresh } from '../../src/config/modelCatalogCache'
import { resolveArchetypeForModel } from '../../src/config/modelArchetypes'
import { setAppLocale } from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'

setAppLocale('zh-CN')
document.documentElement.setAttribute('data-mantine-color-scheme', 'dark')
const bridge = getDesktopBridge()!
Object.assign(window, { runninghubFixture: { options: preloadModelOptions, locale: setAppLocale,
  schema: async (key: string) => { const s = await bridge.modelCatalog.settingsSnapshot!(); return resolveArchetypeForModel(s.models.find((m: any) => m.modelKey === key)) },
} })
function App() {
  const [snapshot, setSnapshot] = React.useState<any>(null)
  const refresh = React.useCallback(() => { void bridge.modelCatalog.settingsSnapshot!().then(setSnapshot) }, [])
  React.useEffect(refresh, [refresh])
  if (!snapshot) return null
  const vendor = snapshot.vendors.find((v: any) => v.key === 'runninghub')
  return <main style={{ width: 'min(700px, calc(100vw - 32px))', margin: '30px auto', color: 'var(--oxlyc-ink)' }}>
    <ModelCardPresentation.Provider value="detail">
      <VendorOnboardCard directory={KNOWN_VENDORS.find(v => v.vendorKey === 'runninghub')!} vendorName="RunningHub"
        baseUrl={vendor.baseUrlHint} hasApiKey={vendor.hasApiKey} models={snapshot.models.filter((m: any) => m.vendorKey === 'runninghub')}
        onChanged={refresh} onToggleModel={(model, enabled) => { bridge.modelCatalog.upsertModel({ ...model, enabled }); notifyModelOptionsRefresh(); refresh() }} />
    </ModelCardPresentation.Provider>
  </main>
}
createRoot(document.getElementById('root')!).render(<App />)
