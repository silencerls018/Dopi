import { dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { getMainWindow } from '../../mainWindowRegistry'
import { getUiTextLocale, uiText } from '../../i18n/uiText'
import { isCanvasSetupClient } from '../../shared/canvasClientSetup'
import {
  NATIVE_CANVAS_AGENT_NAMES, supportsWindowsClientPath, WINDOWS_CLIENT_FILE_NAMES,
  type ClientPathStatus, type NativeCanvasAgent, type WindowsPathClient,
} from '../../shared/nativeCanvas'
import type { createCanvasClientSetup } from '../nativeCanvas/clientSetup'
import { locateNativeCanvasClient } from '../nativeCanvas/connections'
import { beginAccountChange } from '../nativeCanvas/usage'
import { discoverWindowsClientPaths } from './windowsClients'
import { isClientFilename, readClientPath, writeClientPath } from './clientPaths'

type Setup = ReturnType<typeof createCanvasClientSetup>
const text = (zh: string, en: string) => getUiTextLocale() === 'en' ? en : zh

export async function configuredClientPath(agent: NativeCanvasAgent): Promise<string> {
  if (process.platform !== 'win32' || !supportsWindowsClientPath(agent)) return ''
  if (agent === 'workbuddy') {
    const saved = (await import('../workbuddyAgent/service')).readWorkBuddySettings().executablePath
    return (await import('../workbuddyAgent/installationDiscovery')).isLegacyWorkBuddySelection(saved) ? '' : saved
  }
  if (agent === 'qoder') return (await import('../qoderAgent/service')).readQoderAgentSettings().executablePath
  return readClientPath(agent)
}

function invalidSelection(agent: WindowsPathClient) {
  const files = WINDOWS_CLIENT_FILE_NAMES[agent].join(' / ')
  const name = NATIVE_CANVAS_AGENT_NAMES[agent]
  if (agent === 'doubao') return new Error(text(
    '无法确认这是官方豆包桌面版。请选择安装目录中的 Doubao.exe，确认安装完整且 Windows 可以验证数字签名。原设置已保留。',
    'Select Doubao.exe in a complete Doubao desktop installation. Windows must be able to verify its signature. Your previous setting was kept.'))
  return new Error(text('请选择完整安装的 ' + name + ' 程序（' + files + '），原设置已保留。',
    'Choose a valid ' + name + ' installation (' + files + '). Your previous setting was kept.'))
}

async function savePath(agent: WindowsPathClient, file: string) {
  if (file && !isClientFilename(agent, file)) throw invalidSelection(agent)
  if (agent === 'workbuddy' || agent === 'qoder') {
    const result = agent === 'workbuddy'
      ? await (await import('../workbuddyAgent/service')).saveWorkBuddyExecutablePath(file)
      : await (await import('../qoderAgent/service')).saveQoderExecutablePath(file)
    if (!result.ok) throw new Error(result.error)
    return
  }
  let valid: string | null = ''
  if (file) {
    const override = { traedesktop: 'OXLYC_TRAE_DESKTOP_PATH', trae: 'OXLYC_TRAE_CLI_PATH', zcode: 'OXLYC_ZCODE_DESKTOP_PATH' }
    const key = agent === 'doubao' || agent === 'doubaocli' ? undefined : override[agent]
    if (key && process.env[key]?.trim()) throw new Error(text('当前由环境变量指定程序位置，请先取消 ' + key + '。', 'Remove the path override ' + key + ' first.'))
    switch (agent) {
      case 'doubao': valid = await (await import('../doubaoAgent/runtime')).validateDoubaoExecutable(file); break
      case 'doubaocli': valid = (await import('../doubaoCli/discovery')).inspectDoubaoCliExecutable(file); break
      case 'traedesktop': valid = (await import('../nativeCanvas/traeDesktopDiscovery')).inspectTraeDesktopExecutable(file); break
      case 'trae': valid = (await import('../nativeCanvas/traeAcp')).inspectTraeCliExecutable(file); break
      case 'zcode': valid = (await import('../nativeCanvas/zcodeInstallation')).inspectZCodeExecutable(file); break
    }
    if (!valid) throw invalidSelection(agent)
  }
  // Keep a CLI's stable "current" link across updates. For Doubao desktop we
  // deliberately store the validated app executable, never the update launcher.
  writeClientPath(agent, agent === 'doubao' ? valid : file)
}

function owner(event: IpcMainInvokeEvent) {
  const win = getMainWindow()
  return win && !event.sender.isDestroyed() && win.webContents === event.sender && event.senderFrame &&
    event.senderFrame === event.sender.mainFrame ? win : null
}

async function status(agent: WindowsPathClient): Promise<ClientPathStatus> {
  const configured = await configuredClientPath(agent)
  const entry = await locateNativeCanvasClient(agent)
  return { configured, resolved: entry?.path || '' }
}

export function registerClientPathIpc(setup: Setup, invalidate: (agent: NativeCanvasAgent) => void) {
  ipcMain.handle('oxlyc:native-canvas:client-path', async (event, agent: unknown, action: unknown): Promise<ClientPathStatus> => {
    const win = owner(event)
    if (!win || process.platform !== 'win32' || typeof agent !== 'string' || !supportsWindowsClientPath(agent)
      || (action !== 'status' && action !== 'choose' && action !== 'auto' && action !== 'refresh')) {
      throw new Error(text('无效的客户端路径操作。', 'Invalid client path request.'))
    }
    if (action === 'status') return status(agent)
    const release = beginAccountChange(agent)
    if (!release) throw new Error(uiText('canvasAccountWaitForTask'))
    const assertIdle = () => {
      const state = isCanvasSetupClient(agent) ? setup.snapshot().clients[agent] : undefined
      if (state?.progress || state?.signingIn || state?.signingOut) throw new Error(uiText('canvasAccountWaitForTask'))
    }
    try {
      assertIdle()
      if (action === 'choose') {
        const name = NATIVE_CANVAS_AGENT_NAMES[agent]
        const result = await dialog.showOpenDialog(win, {
          title: text('选择 ', 'Select ') + name + ' (' + WINDOWS_CLIENT_FILE_NAMES[agent].join(' / ') + ')',
          properties: ['openFile'], filters: [{ name, extensions: ['exe'] },
            ...(agent === 'workbuddy' ? [{ name: text('所有文件', 'All files'), extensions: ['*'] }] : [])],
        })
        if (result.canceled || !result.filePaths[0] || owner(event) !== win) return { configured: '', resolved: '', cancelled: true }
        assertIdle()
        await savePath(agent, result.filePaths[0])
      } else {
        if (action === 'auto') await savePath(agent, '')
        await discoverWindowsClientPaths(agent, true)
      }
      invalidate(agent)
      const result = await status(agent)
      if (isCanvasSetupClient(agent)) setup.pathChanged(agent, !!result.resolved)
      return result
    } finally { release() }
  })
}
