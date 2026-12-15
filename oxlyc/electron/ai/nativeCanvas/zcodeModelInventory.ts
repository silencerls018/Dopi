import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { canvasContextWindow } from '../../shared/canvasContextWindow'
import { supportsZCodeInstall } from '../../shared/canvasClientSetup'
import type { NativeCanvasModel, NativeCanvasModels } from '../../shared/nativeCanvas'
import { cleanupModelProbeDirectory } from './modelProbeCleanup'
import { reasoningLevels } from './reasoning'
import { resolveZCodeRuntime, type ZCodeInstallation } from './zcodeInstallation'
import { probeZCodeSession } from './zcodeProtocol'

export type ZCodeModelSelection = { providerId: string; modelId: string; options?: { reasoningLevel: string } }

const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const identifier = (value: unknown): value is string =>
  typeof value === 'string' && !!value && value.trim() === value && !/[\0\r\n]/.test(value)
const startPlan = (provider: string) => /^account:.*-start-plan$/i.test(provider)

/** The official picker string is display-only. Provider and model IDs may both include slashes. */
export function encodeZCodeModel({ providerId, modelId }: ZCodeModelSelection): string {
  return 'zcode:' + Buffer.from(JSON.stringify([providerId, modelId])).toString('base64url')
}

export function decodeZCodeModel(id: string, reasoningEffort?: string): ZCodeModelSelection {
  const invalid = new Error('ZCode 模型选择无效，请刷新模型列表后重新选择。')
  if (id.length > 200 || !id.startsWith('zcode:')) throw invalid
  let pair: unknown
  try { pair = JSON.parse(Buffer.from(id.slice(6), 'base64url').toString('utf8')) } catch { throw invalid }
  if (!Array.isArray(pair) || pair.length !== 2 || !pair.every(identifier)) throw invalid
  const selection = { providerId: pair[0], modelId: pair[1] }
  if (startPlan(selection.providerId) || id !== encodeZCodeModel(selection)) throw invalid
  return reasoningEffort ? { ...selection, options: { reasoningLevel: reasoningEffort } } : selection
}

function zcodeModels(snapshot: Record<string, unknown>): NativeCanvasModels {
  const settings = object(snapshot.settings) ? snapshot.settings : {}
  const catalogue = object(settings.model) ? settings.model : {}
  if (!Array.isArray(catalogue.available)) throw new Error('ZCode 未返回模型清单，请更新客户端后重新检测。')
  const current = object(catalogue.current) ? catalogue.current : {}
  const selected = object(current.options) ? current.options.reasoningLevel : undefined
  const models = new Map<string, NativeCanvasModel>()
  for (const option of catalogue.available) {
    if (!object(option) || !object(option.ref)) continue
    const { providerId, modelId, options } = option.ref
    if (!identifier(providerId) || !identifier(modelId)) continue
    if (startPlan(providerId)) continue
    if (option.disabledReason) continue
    const id = encodeZCodeModel({ providerId, modelId })
    if (id.length > 200 || models.has(id)) continue
    const isDefault = current.providerId === providerId && current.modelId === modelId
    const reasoning = object(option.reasoning) ? option.reasoning : {}
    const levels = Array.isArray(reasoning.levels) ? reasoningLevels(reasoning.levels.filter(object).map(item => item.value)) : undefined
    const preferred = [isDefault && selected, object(options) && options.reasoningLevel, reasoning.defaultLevel,
      levels?.length === 1 && levels[0]].find((level): level is string => typeof level === 'string' && !!levels?.includes(level))
    const label = identifier(option.label) ? option.label : modelId
    const name = identifier(option.providerLabel) ? label + ' · ' + option.providerLabel : label
    models.set(id, { id, name, isDefault, ...canvasContextWindow([], undefined, option.contextWindow),
      ...(levels && { reasoningEfforts: levels }), ...(preferred && { defaultReasoningEffort: preferred }) })
  }
  if (!models.size) return { installed: true, loggedIn: false, models: [], emptyCatalog: true,
    message: 'ZCode CLI 已连接，暂无可供 DOPI 使用的模型。Start Plan 体验套餐仅限在 ZCode 官方客户端内使用。'
      + '要在这里对话，请在 ZCode「模型设置 → 添加供应商」中配置支持工具调用的 API 模型。' }
  return { installed: true, loggedIn: true, models: [...models.values()], message: '',
    capabilityNote: '使用 ZCode CLI 返回的模型。Start Plan 体验套餐仅限 ZCode 官方客户端。' }
}

type Dependencies = {
  resolve?: () => ZCodeInstallation | null
  probe?: typeof probeZCodeSession
  timeoutMs?: number
}

async function readInventory(entry: ZCodeInstallation, deps: Dependencies): Promise<NativeCanvasModels> {
  const cwd = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'oxlyc-zcode-models-'))
  const signal = AbortSignal.timeout(deps.timeoutMs ?? 35_000)
  try {
    const snapshot = await (deps.probe ?? probeZCodeSession)({ ...entry, cwd, workspaceKey: path.basename(cwd), signal })
    return zcodeModels(snapshot)
  } catch (error) {
    const reason = error instanceof Error ? error.message : ''
    const message = signal.aborted ? '读取 ZCode 模型超时，请检查客户端与网络后重试。'
      : /登录|unauthorized|unauthenticated/i.test(reason) ? '请先在 ZCode 桌面版登录并检查 API 模型授权，然后重新检测。'
      : '无法读取 ZCode 模型，请检查客户端版本和模型配置后重新检测。'
    return { installed: true, loggedIn: false, message, models: [] }
  } finally {
    void cleanupModelProbeDirectory(cwd, 'zcode')
  }
}

/** Ask ZCode itself for the effective config. Never copy personal settings or read credentials. */
export function createZCodeCanvasModelInventory(deps: Dependencies = {}) {
  let cached: { key: string; until: number; value: NativeCanvasModels } | undefined
  let pending: { key: string; promise: Promise<NativeCanvasModels> } | undefined
  return async (force = false): Promise<NativeCanvasModels> => {
    const entry = deps.resolve ? deps.resolve() : await resolveZCodeRuntime()
    if (!entry) return { installed: false, loggedIn: false, models: [], message:
      supportsZCodeInstall(process.platform, process.arch)
        ? '点击「安装」即可在后台安装 ZCode 桌面版，完成后会自动检测。'
        : '请先安装 ZCode 桌面版，然后重新检测。' }
    const key = JSON.stringify([entry.desktopPath, entry.env.ZCODE_DATA_BASE_DIR, entry.env.ZCODE_PERSONAL_PROVIDER_CONFIG_FILE])
    if (!force && cached?.key === key && Date.now() < cached.until) return structuredClone(cached.value)
    if (pending?.key === key) return structuredClone(await pending.promise)
    cached = undefined
    const promise = readInventory(entry, deps)
    pending = { key, promise }
    try {
      const value = await promise
      if (pending?.promise === promise && value.loggedIn) cached = { key, until: Date.now() + 5 * 60_000, value }
      return structuredClone(value)
    } finally {
      if (pending?.promise === promise) pending = undefined
    }
  }
}
