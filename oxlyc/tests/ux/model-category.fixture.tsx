import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import { ModelPickerScreen } from '../../src/ui/onboarding/ModelPickerScreen'
import { ModelChipGroups } from '../../src/ui/onboarding/ModelChipGroups'

const candidates = Array.from({ length: 100 }, (_, i) => ({ id: `text-${i}`, kind: 'text' })).concat([
  { id: 'gpt-image-2.5-flare', kind: 'image' }, { id: 'gpt-image-2.5-sunburst', kind: 'image' },
])
createRoot(document.getElementById('root')!).render(<MantineProvider>
  <main style={{ width: 620, padding: 24 }}>
    <ModelPickerScreen candidates={candidates} initialSelected={[]} sourceName="APIMart" host="" total={102}
      fetching={false} onRefetch={() => {}} onBack={() => {}} onConfirm={selected => Object.assign(window, { selectedModels: selected })} />
    <section aria-label="saved models">
      <ModelChipGroups connected models={[{ vendorKey: 'apimart', modelKey: 'gpt-image-2.5-flare', labelZh: 'GPT Image 2.5 Flare', kind: 'image', enabled: true }]} onToggle={() => {}} />
    </section>
  </main>
</MantineProvider>)
