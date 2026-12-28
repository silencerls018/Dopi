import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import '@mantine/core/styles/UnstyledButton.css'
import '@mantine/core/styles/CloseButton.css'
import '../../src/design/surfaces.css'
import i18n from '../../src/i18n'
import { buildOxlycTheme } from '../../src/design'
import ProjectLibraryPage from '../../src/workbench/library/ProjectLibraryPage'

import type { DesktopBridge } from '../../src/desktop/bridge'
import type { LocalProjectSummary } from '../../src/workbench/library/localProjectStore'

declare global {
  interface Window {
    libraryAudit: { opened: string; writes: number; started: number }
    testClip: string
  }
}

const params = new URLSearchParams(location.search)
const state = { opened: '', writes: 0, started: performance.now() }
window.libraryAudit = state
const write = () => {
  state.writes++
}
window.oxlycDesktop = {
  assets: { list: async () => ({ items: [], cursor: null }), onUpdated: () => () => {} },
  projects: { list: () => [], listAsync: async () => [] },
  workspace: { openArchive: write, exportArchive: write, previewArchive: write },
} as unknown as DesktopBridge
const frame = window.testClip
const still =
  'data:image/svg+xml,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="270"><rect width="480" height="270" fill="#455d72"/><circle cx="292" cy="105" r="37" fill="#e0d4bc"/><path d="M0 212L80 121 162 175 275 136 480 215V270H0Z" fill="#183447"/></svg>',
  )
const projects: LocalProjectSummary[] = Array.from({ length: params.has('empty') ? 0 : 500 }, (_, n) => ({
  id: 'proj-' + n,
  name: '镜头 ' + String(n).padStart(3, '0'),
  source: n % 3 === 0 ? 'folder' : 'native',
  rootPath: '/fixture/' + n,
  createdAt: 1780000000000,
  updatedAt: 1780000000000 + n,
  ...(n % 5 === 0 ? { coverVideoUrl: frame } : n % 2 === 1 ? { thumbnail: still } : {}),
}))
const dark = params.get('theme') !== 'light'
void i18n.changeLanguage('zh-CN')
createRoot(document.getElementById('root')!).render(
  <MantineProvider theme={buildOxlycTheme()} forceColorScheme={dark ? 'dark' : 'light'}>
    <ProjectLibraryPage
      projects={projects}
      onOpenProject={(id) => {
        state.opened = id
      }}
      onOpenFolder={write}
      onNewProject={write}
      onDeleteProject={write}
      onRenameProject={write}
      onRevealProjectFolder={write}
      onOpenArchive={write}
      beforeExport={async () => write()}
      onOpenSettings={write}
    />
  </MantineProvider>,
)
