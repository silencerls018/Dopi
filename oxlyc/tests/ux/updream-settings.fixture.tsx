import './settings-performance.fixture'
import { setAppLocale } from '../../src/i18n'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import type { UpdreamCanvasInput, UpdreamCanvasState, UpdreamStatus } from '../../electron/catalog/updreamContract'

const audit = {
  installs: 0, keysOpened: 0, syncs: 0, reused: false, opened: '', selectionError: false, holdSync: false, modelEnabled: true,
  releaseSync: () => {}, locale: setAppLocale,
  setProject: (projectId: string) => useProjectCanvasStore.setState({ projectId }),
}
audit.setProject('local-A')
Object.assign(window, { updreamAudit: audit })
const status: UpdreamStatus = {
  loggedIn: false, installed: false, configured: false, state: 'unauthenticated',
  message: '', backend: 'https://www.updream.cn/api', scope: '', version: '',
}
const projects: UpdreamCanvasState = {
  projectId: 'local-A', scope: '', missing: false, current: null,
  canvases: [{ id: '1900000000000000001', name: '镜头练习 A' }, { id: '1900000000000000002', name: '镜头练习 B' }],
}
function check(input: UpdreamCanvasInput) {
  if (!status.loggedIn || input.projectId !== 'local-A' || input.scope !== status.scope) throw Error('Project or account mismatch')
}
window.oxlycDesktop!.modelCatalog.listVendorsAsync = async () => [{
  key: 'updream', baseUrlHint: 'local://updream', meta: { updreamTextModels: [
    { vendorKey: 'updream', kind: 'text', modelKey: 'updream-text-author', labelZh: 'Updream · Author', enabled: true,
      meta: { updreamScope: status.scope, updreamAvailable: true, updreamModel: { type: 'text' } } },
  ] },
}]
window.oxlycDesktop!.modelCatalog.listModelsAsync = async () => [
  { vendorKey: 'updream', kind: 'video', modelKey: 'movie', labelZh: 'Updream · Movie', enabled: audit.modelEnabled,
    meta: { updreamScope: status.scope, updreamAvailable: true } },
  { vendorKey: 'updream', kind: 'video', modelKey: 'previous', labelZh: 'Updream · Previous', enabled: true,
    meta: { updreamScope: 'another-account', updreamAvailable: true } },
  { vendorKey: 'updream', kind: 'video', modelKey: 'retired', labelZh: 'Updream · Retired', enabled: false,
    meta: { updreamScope: status.scope, updreamAvailable: false } },
]
window.oxlycDesktop!.modelCatalog.setModelsEnabledAsync = async changes => {
  if (changes.length !== 1 || changes[0].modelKey !== 'movie') throw Error('Unexpected model selection')
  audit.modelEnabled = changes[0].enabled
  return changes
}
window.oxlycDesktop!.updream = {
  status: async () => ({ ...status }),
  install: async () => { audit.installs++; status.installed = true },
  openKeyPage: async () => { audit.keysOpened++ },
  login: async ({ apiKey, teamId }) => {
    if (!status.installed || !apiKey && !status.configured) throw Error('Missing install or key')
    if (apiKey === 'sk-invalid') throw Error('密钥无效 sk-invalid')
    audit.reused = !apiKey
    Object.assign(status, { loggedIn: true, configured: true, accountName: '林弦', points: 3250, teamId, scope: teamId || 'personal', state: 'authenticated' })
    projects.scope = status.scope
    projects.current = null
    return { ...status }
  },
  logout: async () => {
    Object.assign(status, { loggedIn: false, configured: false, scope: '', teamId: '', state: 'unauthenticated' })
  },
  syncModels: async () => {
    audit.syncs++
    if (audit.holdSync) await new Promise<void>(resolve => { audit.releaseSync = resolve })
    status.modelsInitialized = true
    return { updated: 2, restricted: 1, skipped: 2, message: '音乐模型未获授权' }
  },
  canvases: async projectId => structuredClone({ ...projects, projectId }),
  selectCanvas: async input => {
    check(input)
    if (audit.selectionError) throw Error('项目暂不可用')
    projects.current = projects.canvases.find(project => project.id === input.id) || null
    return structuredClone(projects)
  },
  createCanvas: async input => {
    check(input)
    if (!input.requestId || !input.name) throw Error('Missing request ID or name')
    projects.current = { id: '1900000000000000003', name: input.name }
    projects.canvases.push(projects.current)
    return structuredClone(projects)
  },
  openCanvas: async input => { check(input); audit.opened = input.id || '' },
}
