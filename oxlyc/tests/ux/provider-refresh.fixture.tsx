import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { VendorOnboardCard } from '../../src/ui/onboarding/VendorOnboardCard'
import { CustomVendorManage } from '../../src/ui/onboarding/CustomVendorManage'
import { ModelCardPresentation } from '../../src/ui/onboarding/modelCardPresentation'
import { KNOWN_VENDORS } from '../../src/config/knownVendors'
import { getDesktopBridge } from '../../src/desktop/bridge'
import { preloadModelOptions } from '../../src/config/modelCatalogCache'
import { setAppLocale } from '../../src/i18n'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'

setAppLocale('zh-CN')
const bridge = getDesktopBridge()!
Object.assign(window, { providerFixture: { options: preloadModelOptions, locale: setAppLocale, snapshot: () => bridge.modelCatalog.settingsSnapshot!() } })
function App() {
  const [snapshot, setSnapshot] = React.useState<any>(null), [key, setKey] = React.useState('apimart')
  const refresh = React.useCallback(() => { void bridge.modelCatalog.settingsSnapshot!().then(setSnapshot) }, [])
  React.useEffect(refresh, [refresh])
  if (!snapshot) return null
  const vendor = snapshot.vendors.find((v: any) => v.key === key), directory = KNOWN_VENDORS.find(v => v.vendorKey === key)
  return <main style={{ width: 'min(700px, calc(100vw - 32px))', margin: '30px auto', color: 'var(--oxlyc-ink)' }}>
    <select aria-label="测试供应商" value={key} onChange={e => setKey(e.target.value)} style={{ marginBottom: 20 }}>
      {snapshot.vendors.map((v: any) => <option key={v.key} value={v.key}>{v.name}</option>)}
    </select>
    <ModelCardPresentation.Provider value="detail">
      {directory ? <VendorOnboardCard key={key} directory={directory} vendorName={vendor.name}
        baseUrl={vendor.baseUrlHint} hasApiKey={vendor.hasApiKey} models={snapshot.models.filter((m: any) => m.vendorKey === key)} onChanged={refresh} />
        : <CustomVendorManage key={key} vendorKey={key} vendorName={vendor.name} baseUrl={vendor.baseUrlHint}
          hasApiKey={vendor.hasApiKey} authType={vendor.authType} modelCount={0} onChanged={refresh} />}
    </ModelCardPresentation.Provider>
  </main>
}
createRoot(document.getElementById('root')!).render(<MantineProvider defaultColorScheme="dark"><App /></MantineProvider>)
