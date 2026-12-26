import type { NativeCanvasModels } from '../../shared/nativeCanvas'
import { DOUBAO_DESKTOP_CONNECT_LABEL, DOUBAO_DESKTOP_WINDOWS_ONLY, supportsDoubaoDesktop } from '../../shared/canvasClientSetup'
import { discoverDoubaoLocation, doubaoConnectionStatus, probeDoubao, type DoubaoInventory, type DoubaoLocation } from '../doubaoAgent/runtime'
import { nativeAccountGuard } from '../nativeAccountGuard'

export const DOUBAO_CANVAS_CAPABILITY_NOTE = '支持文字和画布工具。豆包桌面端会在原生会话中显示随消息发送的画布工具说明。当前连接不支持直接读图、本机终端或 Skill 脚本。'
type Connection = { location: DoubaoLocation; inventory: DoubaoInventory }
type Dependencies = {
  resolve?: (force?: boolean) => DoubaoLocation | null | Promise<DoubaoLocation | null>
  check?: typeof doubaoConnectionStatus; probe?: typeof probeDoubao; now?: () => number
}

/** Shared by inventory and turns: no repeated selector probe while the catalog is fresh.
 * The bridge independently verifies the live account before every model request.
 * This function never launches/restarts the desktop or starts an AI turn.
 */
export function createDoubaoCanvasConnection(dependencies: Dependencies = {}) {
  let cached: Connection | undefined, validUntil = 0, pending: Promise<Connection> | undefined
  let pendingKey = ''
  let pendingForced = false
  let guard: (() => void) | undefined
  const connection = async (force = false, resolved?: DoubaoLocation | null): Promise<Connection> => {
    const assertCurrent = nativeAccountGuard('doubao')
    const location = resolved === undefined ? await (dependencies.resolve || discoverDoubaoLocation)(force) : resolved
    assertCurrent()
    if (guard !== assertCurrent || !location) {
      cached = undefined; pending = undefined; guard = assertCurrent
    }
    if (!location) throw new Error(supportsDoubaoDesktop(process.platform) ? '未找到本机豆包，请先安装并登录豆包桌面客户端' : DOUBAO_DESKTOP_WINDOWS_ONLY)
    const key = JSON.stringify(location)
    if (!force && cached && key === JSON.stringify(cached.location) && (dependencies.now || Date.now)() < validUntil) return cached
    if (pending && pendingKey === key) {
      if (!force || pendingForced) return pending
      // A background probe may already have observed the account before the user switched.
      await pending.catch(() => {})
      return connection(true)
    }
    const load = async (): Promise<Connection> => {
      const state = await (dependencies.check || doubaoConnectionStatus)(location)
      if (!state.available) throw new Error(state.identityMismatch ? '豆包本机连接身份不匹配，请检查 9225 端口' : `豆包本机连接尚未就绪，请点“${DOUBAO_DESKTOP_CONNECT_LABEL}”。`)
      const inventory = await (dependencies.probe || probeDoubao)(location)
      assertCurrent()
      if (!inventory.models.length || !/^[a-f0-9]{64}$/.test(inventory.account)) throw new Error('豆包账号或模型目录不可用，请刷新连接')
      const result = { location, inventory }
      if (pending === request) { cached = result; validUntil = (dependencies.now || Date.now)() + 5 * 60_000 }
      return result
    }
    pendingKey = key
    pendingForced = force
    const request = pending = load()
    try { return await request }
    catch (error) { if (pending === request) { cached = undefined; validUntil = 0 } throw error }
    finally { if (pending === request) pending = undefined }
  }
  return connection
}

export const getDoubaoCanvasConnection = createDoubaoCanvasConnection()

export function createDoubaoCanvasModelInventory(dependencies: Dependencies & { connection?: ReturnType<typeof createDoubaoCanvasConnection> } = {}): (force: boolean) => Promise<NativeCanvasModels> {
  const connection = dependencies.connection || (Object.keys(dependencies).length ? createDoubaoCanvasConnection(dependencies) : getDoubaoCanvasConnection)
  return async force => {
    let installed = false
    try {
      const assertCurrent = nativeAccountGuard('doubao')
      const location = await (dependencies.resolve || discoverDoubaoLocation)(force)
      assertCurrent()
      installed = !!location
      const { inventory } = await connection(force, location)
      return { installed: true, loggedIn: true, accountKey: inventory.account, message: '', capabilityNote: DOUBAO_CANVAS_CAPABILITY_NOTE,
        models: inventory.models.map(model => ({ id: model.id, name: model.name, isDefault: model.isDefault })) }
    } catch (error) {
      return { installed, loggedIn: false, message: error instanceof Error ? error.message : '豆包本机连接不可用',
        capabilityNote: DOUBAO_CANVAS_CAPABILITY_NOTE, models: [] }
    }
  }
}
