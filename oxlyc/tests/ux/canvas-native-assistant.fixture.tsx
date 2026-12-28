import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { buildOxlycTheme } from '../../src/design'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import '../../src/styles/globals.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import '../../src/design/surfaces.css'
import i18n from '../../src/i18n'
import CanvasAssistantEntry from '../../src/workbench/generationCanvas/components/CanvasAssistantEntry'
import GenerationWorkspace from '../../src/workbench/generation/GenerationWorkspace'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { switchProjectCanvas, useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { editInactiveCanvas } from '../../src/workbench/generationCanvas/runner/generationOwner'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { requestCanvasDraft } from '../../src/workbench/generationCanvas/agent/dramaAnalysisContinuation'
import { scriptTextToTiptapContent } from '../../src/workbench/creation/scriptOutline'
import { useSceneRequest } from '../../src/workbench/creation/openScriptScene'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import { getActiveConversationId, getCanvasAssistantRole, initConversationPersistence, loadProjectConversations, setCanvasConversationWire } from '../../src/workbench/ai/conversationPersistence'
import type { CanvasClientSetupState, CanvasSetupClient, CanvasSetupSnapshot } from '../../electron/shared/canvasClientSetup'
import type { PortableRuntimeBridge, PortableRuntimeSource, PortableRuntimeStatus } from '../../electron/shared/portableRuntime'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { CanvasTurnScope, NativeCanvasAgent, NativeCanvasEvent, NativeCanvasModel, NativeCanvasRequest, NativeCanvasSkill } from '../../electron/shared/nativeCanvas'
import { NATIVE_CANVAS_AGENT_NAMES } from '../../electron/shared/nativeCanvas'
import { useCanvasChatFocus } from '../../src/workbench/generationCanvas/components/useCanvasChatFocus'
import type { GenerationCanvasNode, GenerationNodeResult, NodeGroup } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import { useDragToConnect } from '../../src/workbench/generationCanvas/components/useDragToConnect'
import { CanvasNodeCreationMenus, type CanvasConnectionCreateMenu } from '../../src/workbench/generationCanvas/components/CanvasNodeCreationMenus'
import { connectCanvasNodeToChat } from '../../src/workbench/generationCanvas/components/canvasChatConnectionTarget'

const theme = new URLSearchParams(location.search).get('theme') === 'dark' ? 'dark' : 'light'
const receiptFixture = new URLSearchParams(location.search).has('receipts')
const backgroundReceiptFixture = new URLSearchParams(location.search).has('backgroundReceipt')
const attachmentFixture = new URLSearchParams(location.search).has('attachments')
document.documentElement.dataset.theme = theme
document.documentElement.setAttribute('data-mantine-color-scheme', theme)
const events = new Map<string, (event: NativeCanvasEvent) => void>()
const hermesEvents = new Map<string, (event: Record<string, unknown>) => void>()
const skills: NativeCanvasSkill[] = JSON.parse(sessionStorage.getItem('native-fixture-skills') || 'null') || [{ id: 'builtin-text', name: '文字整理', description: '保留原意，整理段落。', source: 'builtin', hasScripts: false }]
const audit = { requests: [] as NativeCanvasRequest[], imports: [] as string[], approvals: [] as unknown[], cancelled: [] as string[],
  fileActions: [] as Array<{ projectId: string; path: string; action: 'open' | 'reveal' }>, rejectNextFileAction: false,
  imagePreviews: [] as Array<{ projectId: string; path: string }>, repairedImage: false,
  deletedSkills: [] as string[], uploaded: [] as Array<{ projectId: string; fileName: string; contentType: string; text: string; bytes: ArrayBuffer }>, deferNextUpload: false, emptyDrops: 0,
  hermesRequests: [] as unknown[], seeded: [] as unknown[], writes: [] as unknown[], modelQueries: [] as NativeCanvasAgent[], modelRefreshes: [] as boolean[],
  versionChecks: 0, installed: true, loggedIn: true, deferNextImport: false, deferNextModels: '' as string, rejectNextModels: '' as string, rejectNextSkills: false, rejectNextStart: false, deferNextStart: false,
  failNextLogin: false, rejectNextApproval: false, loginRegions: [] as Array<string | undefined>,
  logoutCalls: [] as unknown[], accountLabel: 'a***@e***.test', accountReads: [] as NativeCanvasAgent[], deferAccountInfo: false,
  doubaoAccount: 'a'.repeat(64), doubaoSwitchOpens: 0,
  doubaoLegacyOwners: JSON.parse(sessionStorage.getItem('doubao-legacy-owners') || '{}') as Record<string, string>,
  modelOverrides: {} as Partial<Record<NativeCanvasAgent, NativeCanvasModel[]>>,
  extraHermesModel: '',
  reservations: [] as CanvasTurnScope[], steers: [] as Array<{ sessionId: string; messageId: string; text: string }>, rejectNextSteer: false,
  viewports: [] as Array<{ zoom: number; offset: { x: number; y: number } }> }
let setupSnapshot: CanvasSetupSnapshot = { revision: 0, clients: {} }
const setupListeners = new Set<(snapshot: CanvasSetupSnapshot) => void>()
const publishSetup = (client: CanvasSetupClient, state: CanvasClientSetupState) => {
  setupSnapshot = { revision: setupSnapshot.revision + 1, clients: { ...setupSnapshot.clients, [client]: state } }
  setupListeners.forEach(listener => listener(setupSnapshot))
}
let completeImport = () => {}
let completeModels = () => {}
let completeStart = () => {}
let completeUpload = () => {}
let completeAccountInfo = () => {}
const emit = (event: NativeCanvasEvent, requestId = audit.requests.at(-1)?.requestId) => {
  if (requestId) events.get(requestId)?.(event)
}

function runtimeFixture(mode: string): PortableRuntimeBridge {
  let status: PortableRuntimeStatus = { enabled: mode !== 'disabled', phase: mode === 'ready' ? 'ready' : 'missing', source: 'github' }
  const listeners = new Set<(value: PortableRuntimeStatus) => void>()
  const downloads: PortableRuntimeSource[] = []
  let failStatus = mode === 'read-error'
  let releaseStatus: (() => void) | undefined
  let finishDownload: ((ok: boolean) => void) | undefined
  const publish = (value: PortableRuntimeStatus) => {
    status = value
    listeners.forEach(listener => listener(value))
    return value
  }
  Object.assign(window, { runtimeFixture: {
    downloads,
    finish: (ok: boolean) => finishDownload?.(ok),
    pendingStatus: () => !!releaseStatus,
    publish: (phase: 'ready' | 'missing') => publish({ ...status, phase }),
    release: () => releaseStatus?.(),
  } })
  return {
    onStatus(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    async status() {
      if (failStatus) { failStatus = false; throw Error('RUNTIME_STATUS_UNAVAILABLE') }
      const snapshot = status
      if (mode === 'late' && !releaseStatus) await new Promise<void>(resolve => { releaseStatus = resolve })
      return snapshot
    },
    async setSource(source) { return publish({ ...status, source }) },
    async prepare() {
      const source = status.source || 'github'
      downloads.push(source)
      publish({ enabled: true, source, phase: 'downloading', bytes: 120 * 1024 ** 2, total: 300 * 1024 ** 2 })
      const ok = await new Promise<boolean>(resolve => { finishDownload = resolve })
      const message = '下载失败，请重试。'
      publish(ok ? { enabled: true, source, phase: 'ready' } : { enabled: true, source, phase: 'error', error: 'DOWNLOAD_FAILED', message })
      return ok ? { ok } : { ok, error: message }
    },
    async repair() { throw Error('A missing runtime should be installed, not repaired') },
  }
}
const runtimeMode = new URLSearchParams(location.search).get('runtime')
window.oxlycDesktop = {
  ...(runtimeMode !== null && { agentRuntime: { portable: runtimeFixture(runtimeMode) } }),
  ...(backgroundReceiptFixture && { previewCache: {
    lookup: async (requests: { url: string; profile?: string }[]) => requests.map(({ url, profile }) =>
      ({ url: '/receipt-test/' + profile + '/' + url.slice(url.lastIndexOf('/') + 1) })),
  } }),
  workspace: {
    assistantFile: async (input: { projectId: string; path: string; action: 'open' | 'reveal' | 'preview' }) => {
      if (input.action === 'preview') {
        audit.imagePreviews.push({ projectId: input.projectId, path: input.path })
        const url = input.path.endsWith('损坏.png') && !audit.repairedImage ? '/invalid-image' : '/image/fixture.png'
        return { ok: true, url: new URL(url, location.href).href }
      }
      audit.fileActions.push({ ...input, action: input.action })
      if (audit.rejectNextFileAction) { audit.rejectNextFileAction = false; throw new Error('找不到文件') }
      return { ok: true }
    },
  },
  assets: {
    importFile: async (input: { projectId: string; fileName: string; contentType: string; bytes: ArrayBuffer }) => {
      audit.uploaded.push({ ...input, text: new TextDecoder().decode(input.bytes) })
      if (audit.deferNextUpload) { audit.deferNextUpload = false; await new Promise<void>(resolve => { completeUpload = resolve }) }
      return { id: `attachment-${audit.uploaded.length}`, name: input.fileName, data: { url: `oxlyc-local://asset/${input.projectId}/assets/upload/${encodeURIComponent(input.fileName)}` } }
    },
    importRemoteUrl: async (input: { projectId: string; fileName?: string }) => ({ id: 'remote', name: input.fileName || 'remote.png', data: { url: `oxlyc-local://asset/${input.projectId}/assets/upload/${encodeURIComponent(input.fileName || 'remote.png')}` } }),
  },
  conversations: {
    read: async () => ({ ok: true, conversations: (receiptFixture ? JSON.parse(sessionStorage.getItem('receipt-conversations') || 'null') : null) || { v: 3, roles: { 'canvas-assistant': { generation: { activeId: 'hermes-thread', threads: [
      { id: 'hermes-thread', title: 'Hermes 原会话', createdAt: 100, updatedAt: 100, messages: [{ id: 'hermes-message', role: 'user', content: 'Hermes 保存的原对话' }] },
    ] } } } } }),
    write: async (_id: string, value: unknown) => {
      audit.writes.push(value)
      if (receiptFixture) sessionStorage.setItem('receipt-conversations', JSON.stringify({ ...(value as object), v: 3 }))
      return { ok: true }
    },
  },
  roleProfiles: { migrateTextApis: async () => ({ ok: true }), canvasTextApi: async preferred => ({
    choices: [{ vendorKey: 'fixture-api', modelKey: 'hermes-a', label: 'Hermes 测试模型 A', available: true },
        ...(audit.extraHermesModel ? [{ vendorKey: 'fixture-api', modelKey: audit.extraHermesModel, label: audit.extraHermesModel, available: true }] : []),
        { vendorKey: 'fixture-api', modelKey: 'hermes-b', label: 'Hermes 测试模型 B', available: true },
        { vendorKey: 'fixture-api', modelKey: 'hermes-disabled', label: '不可用的 Hermes 模型', available: false }],
    selected: preferred || null, effective: preferred || { vendorKey: 'fixture-api', modelKey: 'hermes-a' },
    reasoning: { selected: preferred?.reasoningEffort || 'default', options: ['default', 'low', 'medium', 'high'], state: 'available' },
  }) },
  agents: { seedSession: async (input: unknown) => { audit.seeded.push(input); return { ok: true } },
    chatV2Start: async (payload: unknown) => { audit.hermesRequests.push(payload); return { sessionId: `hermes-${audit.hermesRequests.length}` } },
    onChatV2Event: (id: string, listener: (event: Record<string, unknown>) => void) => { hermesEvents.set(id, listener); return () => hermesEvents.delete(id) },
    steerChatV2: async (sessionId: string, text: string, messageId = '') => { audit.steers.push({ sessionId, messageId, text }); return { ok: true } },
    cancelChatV2: async () => ({ ok: true }) },
  nativeCanvas: {
    directApi: new URLSearchParams(location.search).has('direct'),
    reserveTurn: async (scope: CanvasTurnScope) => { audit.reservations.push(scope); return 'fixture-token-' + audit.reservations.length },
    textCompatibility: async () => ({ enabled: false }),
    setTextCompatibility: async enabled => ({ enabled }),
    onTextCompatibilityChanged: () => () => {},
    connectionStatus: async () => ({ installed: audit.installed, authState: 'unknown' as const, message: '' }),
    clientSetup: async () => setupSnapshot,
    onClientSetupChanged: (listener: (snapshot: CanvasSetupSnapshot) => void) => {
      setupListeners.add(listener)
      return () => setupListeners.delete(listener)
    },
    refreshClients: async () => { audit.versionChecks++ },
    openDoubaoAccountSwitcher: async () => { audit.doubaoSwitchOpens++; return { ok: true } },
    accountInfo: async (agent: NativeCanvasAgent) => {
      audit.accountReads.push(agent)
      const label = audit.accountLabel
      if (audit.deferAccountInfo) { audit.deferAccountInfo = false; await new Promise<void>(resolve => { completeAccountInfo = resolve }) }
      return { canLogout: ['codex', 'minimax', 'workbuddy'].includes(agent),
        label: agent === 'codex' ? label : agent === 'workbuddy' ? '山海绘影' : undefined }
    },
    logout: async (client: CanvasSetupClient, action: string, region?: string) => {
      audit.logoutCalls.push({ client, action, region })
      audit.loggedIn = false
      publishSetup(client, { installed: true, signingOut: true })
      publishSetup(client, { installed: true, changed: { revision: setupSnapshot.revision + 1, action: 'logout' } })
      if (action === 'switch') {
        if (audit.failNextLogin) {
          audit.failNextLogin = false
          return { ok: false, signedOut: true, error: '测试授权未完成' }
        }
        audit.accountLabel = 'b***@e***.test'
        audit.loggedIn = true
        publishSetup(client, { installed: true, changed: { revision: setupSnapshot.revision + 1, action: 'login' } })
      }
      return { ok: true, signedOut: true }
    },
    verifyDoubaoChatAccount: async (_projectId: string, _canvasId: string, threadId: string, account: string) => audit.doubaoLegacyOwners[threadId] === account,
    installClient: async (client: CanvasSetupClient) => {
      audit.installed = true
      publishSetup(client, { installed: true, changed: { revision: setupSnapshot.revision + 1, action: 'install' } })
    },
    login: async (client: CanvasSetupClient, region?: string) => {
      audit.loginRegions.push(region)
      if (audit.failNextLogin) {
        audit.failNextLogin = false
        const error = 'MiniMax 网页登录未完成，请检查账号地区和网络后重试。'
        publishSetup(client, { installed: true, version: '0.7.9', loginError: error })
        return { ok: false, error }
      }
      audit.loggedIn = true
      publishSetup(client, { installed: true, changed: { revision: setupSnapshot.revision + 1, action: 'login' } })
      return { ok: true }
    },
    models: async (agent: NativeCanvasAgent = 'codex', force = false) => {
      audit.modelQueries.push(agent)
      audit.modelRefreshes.push(force)
      const account = agent === 'doubao' && audit.loggedIn ? { accountKey: audit.doubaoAccount } : {}
      if (audit.deferNextModels === agent) { audit.deferNextModels = ''; await new Promise<void>(resolve => { completeModels = resolve }) }
      if (audit.rejectNextModels === agent) { audit.rejectNextModels = ''; throw new Error("Error invoking remote method 'oxlyc:native-canvas:models': Error: 测试目录连接暂时超时") }
      if (audit.modelOverrides[agent]) return { installed: audit.installed, loggedIn: audit.loggedIn, message: '', ...account, models: structuredClone(audit.modelOverrides[agent]!) }
      if (agent !== 'codex' && agent !== 'workbuddy') return {
        installed: audit.installed, loggedIn: audit.loggedIn, message: '', ...account,
        capabilityNote: agent === 'doubao' ? '通过豆包桌面客户端连接；支持文字和画布工具，不支持直接读图、本机终端或 Skill 脚本。'
          : agent === 'gemini' ? '通过本机 Antigravity 客户端连接 Gemini。' : undefined,
        models: [{ id: `${agent}-a`, name: `${NATIVE_CANVAS_AGENT_NAMES[agent]} 模型 A`, isDefault: true },
          { id: `${agent}-b`, name: `${NATIVE_CANVAS_AGENT_NAMES[agent]} 模型 B` }],
      }
      return { installed: audit.installed, loggedIn: audit.loggedIn, message: '', models: agent === 'workbuddy' ? [
        { id: 'wb-a', name: 'WorkBuddy 模型 A', isDefault: true, reasoningEfforts: ['high'], defaultReasoningEffort: 'high' },
        { id: 'wb-b', name: 'WorkBuddy 模型 B', reasoningEfforts: ['low', 'high', 'max'], defaultReasoningEffort: 'low' },
        { id: 'wb-unknown', name: '未知能力模型' },
      ] : [{ id: 'fixture-a', name: '测试模型 A', isDefault: true, reasoningEfforts: ['low', 'medium', 'high'], defaultReasoningEffort: 'medium' },
        { id: 'fixture-b', name: '测试模型 B · 较长名称检查布局', reasoningEfforts: ['low', 'medium', 'high', 'xhigh'], defaultReasoningEffort: 'medium' }] }
    },
    skills: async () => {
      if (audit.rejectNextSkills) { audit.rejectNextSkills = false; throw new Error('测试 Skill 读取暂时失败') }
      return skills.slice()
    },
    renameSkill: async (id: string, displayName: string) => {
      const index = skills.findIndex(skill => skill.id === id && skill.source === 'user')
      if (index < 0) throw new Error('只能重命名用户 Skill')
      skills[index] = { ...skills[index], displayName: displayName || undefined }
      sessionStorage.setItem('native-fixture-skills', JSON.stringify(skills))
      return skills[index]
    },
    deleteSkill: async (id: string) => {
      const index = skills.findIndex(skill => skill.id === id && skill.source === 'user')
      if (index < 0) throw new Error('只能删除用户 Skill')
      skills.splice(index, 1); audit.deletedSkills.push(id)
      sessionStorage.setItem('native-fixture-skills', JSON.stringify(skills))
    },
    importSkill: async (kind: 'file' | 'directory') => {
      audit.imports.push(kind)
      if (audit.deferNextImport) {
        audit.deferNextImport = false
        const skill: NativeCanvasSkill = { id: 'deferred-skill', name: '延迟导入 Skill', description: '验证导入时切换画布的归属。', source: 'user', hasScripts: false }
        await new Promise<void>(resolve => { completeImport = () => { skills.push(skill); sessionStorage.setItem('native-fixture-skills', JSON.stringify(skills)); resolve() } })
        return skill
      }
      const skill: NativeCanvasSkill = { id: 'import-' + kind, name: kind === 'file' ? '我的写作 Skill' : '我的图片 Skill', description: '用户提供的工作规则。', source: 'user', hasScripts: kind === 'directory' }
      if (!skills.some(row => row.id === skill.id)) skills.push(skill)
      sessionStorage.setItem('native-fixture-skills', JSON.stringify(skills))
      return skill
    },
    start: async (input: NativeCanvasRequest) => {
      audit.requests.push(input)
      if (audit.rejectNextStart) { audit.rejectNextStart = false; throw new Error('测试拒收：模型暂不可用') }
      events.get(input.requestId)?.({ type: 'runtime-status', label: input.directApi ? 'Dopi API 正在处理' : `${NATIVE_CANVAS_AGENT_NAMES[input.agent || 'codex']} 正在处理当前画布` })
      if (audit.deferNextStart) { audit.deferNextStart = false; await new Promise<void>(resolve => { completeStart = resolve }) }
      return { sessionId: input.requestId }
    },
    onEvent: (id: string, listener: (event: NativeCanvasEvent) => void) => { events.set(id, listener); return () => { events.delete(id) } },
    cancel: async (id: string) => { audit.cancelled.push(id) },
    steer: async (sessionId: string, messageId: string, text: string, mode?: 'interrupt') => {
      audit.steers.push({ sessionId, messageId, text, ...(mode && { mode }) })
      if (audit.rejectNextSteer) { audit.rejectNextSteer = false; throw new Error('客户端拒绝追加，原文保留') }
    },
    approve: async (id: string, approvalId: string, approved: boolean) => {
      if (audit.rejectNextApproval) { audit.rejectNextApproval = false; throw new Error('测试回执失败') }
      audit.approvals.push({ id, approvalId, approved })
    },
  },
} as unknown as DesktopBridge
// Chromium alone cannot resolve the Electron local asset scheme.
const fallbackFetch = window.fetch
window.fetch = async (url, ...args) => {
  const file = audit.uploaded.findLast(item =>
    url === 'oxlyc-local://asset/native-fixture/assets/upload/' + encodeURIComponent(item.fileName))
  return file ? new Response(file.bytes) : fallbackFetch(url, ...args)
}
setDesktopActiveProjectId('native-fixture')
useProjectCanvasStore.setState({ projectId: 'native-fixture', activeCanvasId: backgroundReceiptFixture ? 'canvas-01b' : 'canvas-one', canvases: [] })
useGenerationCanvasStore.setState({ generationAiCollapsed: false, nodes: [], edges: [], groups: [] })
useWorkbenchStore.setState({ assistantWidth: 340 })
Object.assign(window, { nativeCanvasAudit: audit, nativeCanvasFixture: {
  connectPromptNode(nodeId: string) {
    setCanvasConversationWire('native-fixture', getCanvasAssistantRole(), getActiveConversationId('generation')!,
      useProjectCanvasStore.getState().activeCanvasId, { nodeId, wireSide: 'left', referenceId: crypto.randomUUID() })
  },
  draftScene: (request: string) => requestCanvasDraft('native-fixture', request, 'scene'),
  loadWorkingScript(text: string) {
    useWorkbenchStore.getState().setWorkbenchDocument({
      version: 1, title: '机甲', contentJson: { type: 'doc', content: scriptTextToTiptapContent(text) }, updatedAt: Date.now(),
    })
  },
  openScene: () => useSceneRequest.getState().pending?.scene.code,
  changeCodexAccount(label: string) {
    audit.accountLabel = label
    publishSetup('codex', { installed: true, changed: { revision: setupSnapshot.revision + 1, action: 'login' } })
  },
  finishAccountInfo: () => completeAccountInfo(),
  installSkill: (kind = 'file', delayed = false) => {
    const skill: NativeCanvasSkill = delayed ? { id: 'deferred-skill', name: '延迟导入 Skill', description: '安装结果不可自动选入其他画布。', source: 'user', hasScripts: false }
      : { id: 'import-' + kind, name: kind === 'file' ? '我的写作 Skill' : '我的图片 Skill', description: '用户提供的工作规则。', source: 'user', hasScripts: kind === 'directory' }
    if (!skills.some(row => row.id === skill.id)) skills.push(skill)
    sessionStorage.setItem('native-fixture-skills', JSON.stringify(skills))
    window.dispatchEvent(new Event('oxlyc-canvas-skills-changed'))
    const activity = { id: 'install-' + skill.id, toolName: 'oxlyc_install_canvas_skill', label: '安装 Skill', status: 'done', startedAt: Date.now(), finishedAt: Date.now(), message: `已安装 Skill：${skill.name}` }
    hermesEvents.get(`hermes-${audit.hermesRequests.length}`)?.({ type: 'canvas-activity', activity })
    if (audit.requests.length) emit({ type: 'canvas-activity', activity })
  },
  emitHermes: (event: Record<string, unknown>) => hermesEvents.get(`hermes-${audit.hermesRequests.length}`)?.(event),
  finishHermes: (text: string, sessionId = `hermes-${audit.hermesRequests.length}`) => {
    const listener = hermesEvents.get(sessionId)
    listener?.({ type: 'result', result: { text } }); listener?.({ type: 'done', reason: 'finished' })
  },
  emit, finishImport: () => completeImport(), finishModels: () => completeModels(), finishStart: () => completeStart(), finishUpload: () => completeUpload(), switchCanvas: (id: string) => useProjectCanvasStore.setState({ activeCanvasId: id }),
  loadQueueCanvases() {
    const state = useGenerationCanvasStore.getState()
    const canvases = ['one', 'two'].map((scene, index) => {
      const node: GenerationCanvasNode = { id: 'node-' + scene, title: '场景节点 ' + scene, kind: 'text', position: { x: 0, y: 0 } }
      return { id: 'canvas-' + scene, name: '测试场次 ' + scene, createdAt: index, updatedAt: index,
        snapshot: { ...state.readDocumentSnapshot(), nodes: [node], edges: [], groups: [] } }
    })
    useProjectCanvasStore.setState({ activeCanvasId: canvases[0].id, canvases })
    state.restoreSnapshot(canvases[0].snapshot)
  },
  switchProjectCanvas,
  loadReceiptCanvases(scenes: { id: string; name: string; nodes: GenerationCanvasNode[] }[], activeCanvasId: string) {
    const state = useGenerationCanvasStore.getState()
    const canvases = scenes.map(scene => ({ id: scene.id, name: scene.name, createdAt: 1, updatedAt: 1,
      snapshot: { ...state.readDocumentSnapshot(), nodes: scene.nodes, edges: [], groups: [], selectedNodeIds: [] } }))
    useProjectCanvasStore.setState({ activeCanvasId, canvases })
    state.restoreSnapshot(canvases.find(canvas => canvas.id === activeCanvasId)!.snapshot)
  },
  finishInactiveImage(canvasId: string, nodeId: string, result: GenerationNodeResult) {
    editInactiveCanvas({ projectId: 'native-fixture', canvasId, sceneName: '', nodeTitle: '' }, snapshot => {
      const node = snapshot.nodes.find(candidate => candidate.id === nodeId)!
      node.result = result
      node.status = 'success'
    })
  },
  selectNode: (id: string) => useGenerationCanvasStore.getState().selectNode(id),
  selectNodes: (ids: string[]) => useGenerationCanvasStore.getState().selectNodes(ids),
  resize: (width: number) => useWorkbenchStore.setState({ assistantWidth: width }),
  seedCanvas: (nodes: GenerationCanvasNode[], groups: NodeGroup[]) => useGenerationCanvasStore.setState({ nodes, groups }),
  canvasState: () => ({ canvasId: useProjectCanvasStore.getState().activeCanvasId, nodes: useGenerationCanvasStore.getState().nodes, groups: useGenerationCanvasStore.getState().groups,
    selected: useGenerationCanvasStore.getState().selectedNodeIds, category: useWorkbenchStore.getState().activeCategoryId }),
} })

/** Exercises the production document-pointerup hook with a real sibling composer target. */
function AttachmentCanvasFixture(): React.JSX.Element {
  const [connectionMenu, setConnectionMenu] = React.useState<CanvasConnectionCreateMenu | null>(null)
  const stageRef = React.useRef<HTMLDivElement>(null), offsetRef = React.useRef({ x: 0, y: 0 }), zoomRef = React.useRef(1)
  const source = useGenerationCanvasStore(state => state.pendingConnectionSourceId)
  const origin = useGenerationCanvasStore(state => state.nodes[0]?.id)
  const cancelConnection = useGenerationCanvasStore(state => state.cancelConnection)
  useDragToConnect({ readOnly: false, pendingConnectionSourceId: source, pendingConnectionSourceSide: 'right', stageRef, offsetRef, zoomRef,
    cancelConnection, onDropOnEmpty: input => { audit.emptyDrops++; setConnectionMenu({ sourceNodeId: input.sourceNodeId, sourceSide: input.sourceSide,
      stageX: input.stagePoint.x, stageY: input.stagePoint.y, canvasX: input.canvasPoint.x, canvasY: input.canvasPoint.y }); cancelConnection() } })
  return <div ref={stageRef} className="studio-grid" style={{ height: '100%', padding: 30, position: 'relative' }}>
    <button type="button" aria-label="拖出节点引用线" disabled={!origin} onPointerDown={() => { if (origin) useGenerationCanvasStore.getState().startConnection(origin, 'right') }}>节点 · 拖线</button>
    <CanvasNodeCreationMenus activeCategoryId="" contextMenu={null} connectionMenu={connectionMenu} connectionKinds={['text']}
      onAddContextNode={() => {}} onUpload={() => {}} onAddConnectedNode={() => {}}
      onOpenConnectedChatAi={() => { if (connectionMenu) connectCanvasNodeToChat(connectionMenu.sourceNodeId, connectionMenu.sourceSide); setConnectionMenu(null) }} />
  </div>
}

function FocusFixture(): React.JSX.Element {
  const activeCategoryId = useWorkbenchStore(state => state.activeCategoryId)
  const stageSizeRef = React.useRef({ width: 760, height: 600 }), zoomRef = React.useRef(1)
  const animateViewportTo = React.useCallback((zoom: number, offset: { x: number; y: number }) => { audit.viewports.push({ zoom, offset }); zoomRef.current = zoom }, [])
  useCanvasChatFocus({ activeCategoryId, stageSizeRef, zoomRef, animateViewportTo })
  const nodes = useGenerationCanvasStore(state => state.nodes), selected = useGenerationCanvasStore(state => state.selectedNodeIds)
  return <div className="studio-grid" style={{ height: '100%', padding: 28 }} aria-label="隔离测试画布">
    <p style={{ marginBottom: 20 }}>示例画布 · 离线交互验收</p>
    {nodes.map(node => <div key={node.id} data-fixture-node={node.id} data-selected={selected.includes(node.id)}
      style={{ display: 'inline-flex', flexDirection: 'column', width: 210, minHeight: 150, padding: 16, margin: 12, verticalAlign: 'top',
        border: selected.includes(node.id) ? '2px solid var(--oxlyc-studio-accent)' : '1px solid var(--workbench-border)', borderRadius: 10,
        background: 'var(--oxlyc-studio-surface)' }}><strong>{node.title}</strong><p style={{ marginTop: 16, fontSize: 12 }}>{node.result?.text || '媒体结果示例'}</p></div>)}
  </div>
}
initConversationPersistence(() => 'native-fixture')
void i18n.changeLanguage('zh-CN')
void loadProjectConversations('native-fixture').then(() => {
  function App() {
    const collapsed = useGenerationCanvasStore(state => state.generationAiCollapsed)
    const canvasId = useProjectCanvasStore(state => state.activeCanvasId)
    return <MantineProvider theme={buildOxlycTheme()} forceColorScheme={theme}><div className="workbench-shell" style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <GenerationWorkspace aiLayout={collapsed ? 'overlay' : 'sidebar'} canvas={attachmentFixture ? <AttachmentCanvasFixture /> : receiptFixture ? <FocusFixture key={canvasId} /> : <div className="studio-grid" style={{ height: '100%' }}>测试画布</div>} aiSidebar={<CanvasAssistantEntry defaultCollapsed={false} />} />
    </div></MantineProvider>
  }
  createRoot(document.getElementById('root')!).render(<App />)
})
