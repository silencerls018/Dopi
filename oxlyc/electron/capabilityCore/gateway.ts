// 能力核 · 工程网关（A/B 模式的统一抽象，单一逻辑 P1）。
//
// core.ts 的画布/生成函数不再各自 readProject/saveProject，而是经一个 ProjectGateway 读/写画布、
// 取付费授权。两种实现：
// - 磁盘网关（B 模式，app 关着）：直读写 project.json（headless host 是唯一写者，安全）。
// - 渲染层网关（A 模式，app 开着且该项目正打开）：把读/写转发给运行中的渲染层 store，所见即所得；
//   付费确认弹实时卡，真人点了才铸令牌。
//
// 这样「外部 agent 驱动生成」无论 app 开没开都走同一套 core 逻辑，只换网关——不存在并行版。
import { readProject, saveProject } from '../projects/repository'
import { mintSpendGrant } from '../spendGrant'
import { normalizeSnapshot, type CanvasSnapshot } from './canvasGraph'
import { isRendererAvailable, requestRenderer } from './rendererBridge'
import { inspectGenerationDelivery, mergeGenerationDelivery, type CanvasGenerationDelivery, type CanvasGenerationReceipt } from '../shared/canvasGenerationDelivery'

/** 弹付费确认卡需要的上下文（让用户一眼看懂谁要花钱、花在哪、花多少）。 */
export type SpendConfirmInfo = {
  projectId: string
  /** 目标项目名——确认卡显示「AI 想在项目 X 生成」，让用户在非当前项目时也知道花在哪。 */
  projectName?: string
  nodeId: string
  intent: string
  vendor: string
  modelKey: string
  prompt: string
}

/** 方案门（Phase B）：外部 agent 要往画布落一套节点方案时，弹应用内卡让用户一眼看懂 AI 要建什么。 */
export type PlanConfirmInfo = {
  projectId: string
  /** 本批要创建的节点数（≥2 才算「方案」，单节点不弹门）。 */
  nodeCount: number
  /** 前几个节点标题，给用户扫一眼这是什么方案。 */
  titles: string[]
}

export interface ProjectGateway {
  /** 读当前画布文档快照（A 模式读运行中 store，B 模式读盘）。 */
  readDoc(targetCanvasId?: string): Promise<CanvasSnapshot>
  /** 写回画布快照（A 模式应用进 store→实时刷新，B 模式落盘）。 */
  apply(snapshot: CanvasSnapshot, expected?: CanvasSnapshot, targetCanvasId?: string): Promise<void>
  /** Atomic, target-scoped result delivery. It must never replace a stale whole-canvas snapshot. */
  deliverGeneration?(delivery: CanvasGenerationDelivery, targetCanvasId?: string): Promise<CanvasGenerationReceipt>
  markGenerationPending?(delivery: CanvasGenerationDelivery, message: string, targetCanvasId?: string): Promise<void>
  /** 取付费授权：返回 grantId（已确认）或 null（未确认/超时/无 UI）。enforcement 仍在 runTask 硬闸。 */
  confirmSpend(info: SpendConfirmInfo): Promise<string | null>
  /**
   * 方案门（免费、可撤）：确认后返回 true 落画布，否则 false 不落。
   * app 开着 → 弹应用内方案卡；app 关着（headless）→ true 放行（自由可撤操作，无人值守不阻断，
   * 与付费门不同：付费门无 UI 时拒发，方案门无 UI 时放行——按「可逆性/是否花钱」分级，见 core.addProjectNodes）。
   */
  confirmPlan(info: PlanConfirmInfo): Promise<boolean>
}

function selectedDiskCanvas(payload: Record<string, unknown>): Record<string, unknown> | undefined {
  const canvases = Array.isArray(payload.generationCanvases)
    ? payload.generationCanvases.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object')) : []
  return canvases.find(item => item.id === payload.activeGenerationCanvasId) ?? canvases[0]
}

function readDiskSnapshot(projectId: string): CanvasSnapshot {
  const record = readProject(projectId)
  if (!record) throw new Error(`项目不存在: ${projectId}`)
  const payload = record.payload && typeof record.payload === 'object' ? (record.payload as Record<string, unknown>) : {}
  const canvas = selectedDiskCanvas(payload)
  return { ...normalizeSnapshot(canvas?.snapshot ?? payload.generationCanvas), capabilityCanvasId: String(canvas?.id ?? 'legacy') }
}

function writeDiskSnapshot(projectId: string, snapshot: CanvasSnapshot): void {
  const record = readProject(projectId)
  if (!record) throw new Error(`项目不存在: ${projectId}`)
  const payload = record.payload && typeof record.payload === 'object' ? { ...(record.payload as Record<string, unknown>) } : {}
  const selected = selectedDiskCanvas(payload)
  if (selected && Array.isArray(payload.generationCanvases)) {
    payload.generationCanvases = payload.generationCanvases.map(item => item === selected
      ? { ...selected, snapshot, updatedAt: Date.now() } : item)
    payload.activeGenerationCanvasId = selected.id
  }
  // Keep the legacy mirror consistent with the scene snapshot the UI restores.
  payload.generationCanvas = snapshot
  saveProject(projectId, { ...record, payload })
}

/**
 * 磁盘网关（B 模式：app 关着，headless host 内）。本进程无窗口可弹应用内确认卡，
 * 故付费授权认 env OXLYC_LOOP_SPEND_OK：它=「本次 host 调用已被显式授权」，两个合法来源——
 * ① 评测/CLI 脚本显式设（oxlycClient.mjs spawn host 时按本次调用注入）；进程内 MCP server 走的是
 *    makeConfirmedGateway（elicitation 真人确认后直铸令牌，mcpStdioServer.ts），不碰本 env。
 * 两者都是「真人/脚本显式授权」,模型自己设不了 env → 红队信任边界不破。无授权 → null → runTask 硬闸拦。
 */
export function createDiskGateway(projectId: string): ProjectGateway {
  return {
    async readDoc() {
      return readDiskSnapshot(projectId)
    },
    async apply(snapshot, expected) {
      if (expected && JSON.stringify(readDiskSnapshot(projectId)) !== JSON.stringify(expected)) throw new Error('画布已变化，保留组装结果，请重试交付')
      writeDiskSnapshot(projectId, snapshot)
    },
    async deliverGeneration(delivery) {
      if (delivery.projectId !== projectId) throw new Error('生成结果不属于当前项目')
      const current = readDiskSnapshot(projectId)
      const existing = inspectGenerationDelivery(current, delivery)
      if (existing) return existing
      writeDiskSnapshot(projectId, mergeGenerationDelivery(current, delivery))
      return { nodeIds: [delivery.nodeId], resultIds: delivery.results.map(result => result.id) }
    },
    async markGenerationPending(delivery, message) {
      const current = readDiskSnapshot(projectId)
      if (inspectGenerationDelivery(current, delivery)) return
      writeDiskSnapshot(projectId, { ...current, nodes: current.nodes.map(node => node.id === delivery.nodeId
        ? { ...node, status: 'recoverable', error: message, progress: undefined } : node) })
    },
    async confirmSpend(info) {
      return process.env.OXLYC_LOOP_SPEND_OK === '1' ? mintSpendGrant({ nodeIds: [info.nodeId] }) : null
    },
    async confirmPlan() {
      // 无窗口可弹方案卡（headless）。方案是免费可撤操作 → 放行（不像付费门要拒发）。
      return true
    },
  }
}

// 画布读写转发超时：界面 store 操作是本地同步的，15s 足够兜「渲染层卡住」。
const RENDERER_APPLY_TIMEOUT_MS = 15_000
// 付费确认等待：卡片自身 60s 倒计时，主进程这道兜底略长（65s），防渲染层异常永不应答（不死等）。
const RENDERER_SPEND_TIMEOUT_MS = 65_000

/**
 * Hermes 专用网关（Phase 4 oxlyc 工具桥·画布自动铺节点）。
 * 权限模型与产品决策一致（用户拍板）：
 *  - 创建/填写/修改画布节点（免费、可撤销）→ **自动执行，不弹方案卡**（confirmPlan 直放行）。
 *    导演组在 Hermes 完成分镜与提示词后自动铺到画布，不打断工作流。
 *  - 真正生成/批量生成（花钱）→ **必须用户确认**（confirmSpend 走渲染层实时卡，真人点了才铸令牌）。
 * 读/写画布与付费授权分别走盘与渲染层：app 开着时写走运行中 store（所见即所得），
 * 付费确认复用渲染层确认卡（与混合网关同一安全不变量：令牌只在真人点确认后由主进程铸）。
 * app 关着时（headless）读/写盘 + 付费只认 env 逃生口（与磁盘网关一致），
 * 方案门依旧放行（免费可撤操作无人值守不阻断）。
 */
export function createHermesGateway(projectId: string, projectOpen = true): ProjectGateway {
  const renderer = createRendererGateway(projectId)
  const disk = createDiskGateway(projectId)
  const available = () => isRendererAvailable()
  const canvas = available() && projectOpen ? renderer : disk
  return {
    readDoc: canvas.readDoc,
    apply: canvas.apply,
    deliverGeneration: canvas.deliverGeneration,
    markGenerationPending: canvas.markGenerationPending,
    // 免费可撤：不弹方案卡，自动放行（与磁盘网关同口径）。
    confirmPlan: () => Promise.resolve(true),
    // 付费必须确认：渲染层弹实时卡，真人点了才铸令牌；无 UI 时拒发（不死等、不静默花钱）。
    confirmSpend: available() ? renderer.confirmSpend : disk.confirmSpend,
  }
}

/**
 * 混合网关：窗口活着、但目标项目**没在前台**时用。
 * 读写走盘（绝不动非活动项目的运行中 store，免串台），但**付费确认走渲染层弹全局卡**
 * （用户拍板 A：全局确认、不打断）——治「外部 MCP 生成到非当前项目 → 静默黑洞」根因。
 * 安全不变量不破：令牌仍只在真人点确认卡后由主进程铸（复用 createRendererGateway.confirmSpend）。
 */
export function createHybridGateway(projectId: string): ProjectGateway {
  const disk = createDiskGateway(projectId)
  const renderer = createRendererGateway(projectId)
  return {
    readDoc: disk.readDoc,
    apply: disk.apply,
    deliverGeneration: disk.deliverGeneration,
    markGenerationPending: disk.markGenerationPending,
    confirmSpend: renderer.confirmSpend,
    confirmPlan: renderer.confirmPlan,
  }
}

/** 渲染层网关（A 模式）。读/写转发进运行中 store；付费确认弹实时卡，真人点了才在主进程铸令牌。 */
export function createRendererGateway(projectId: string): ProjectGateway {
  return {
    async readDoc(targetCanvasId) {
      return normalizeSnapshot(await requestRenderer('canvas.read-doc', { projectId, targetCanvasId }, RENDERER_APPLY_TIMEOUT_MS))
    },
    async apply(snapshot, expected, targetCanvasId) {
      await requestRenderer('canvas.apply', { projectId, snapshot, expected, targetCanvasId }, RENDERER_APPLY_TIMEOUT_MS)
    },
    async deliverGeneration(delivery, targetCanvasId) {
      if (delivery.projectId !== projectId) throw new Error('生成结果不属于当前项目')
      return await requestRenderer('canvas.generation-result', { projectId, delivery, targetCanvasId, requireReady: true }, RENDERER_APPLY_TIMEOUT_MS) as CanvasGenerationReceipt
    },
    async markGenerationPending(delivery, message, targetCanvasId) {
      await requestRenderer('canvas.generation-pending', { projectId, delivery, message, targetCanvasId, requireReady: true }, RENDERER_APPLY_TIMEOUT_MS)
    },
    async confirmSpend(info) {
      try {
        const reply = (await requestRenderer('spend.confirm', info, RENDERER_SPEND_TIMEOUT_MS)) as { confirmed?: boolean } | null
        // 真人点确认才到这里；铸令牌发生在主进程、消费仍在 runTask 硬闸（信任边界不破）。
        return reply?.confirmed ? mintSpendGrant({ nodeIds: [info.nodeId] }) : null
      } catch {
        // 超时/渲染层不可用 → 当作未确认（不死等，把干净错误透传给 agent）。
        return null
      }
    },
    async confirmPlan(info) {
      try {
        const reply = (await requestRenderer('plan.confirm', info, RENDERER_SPEND_TIMEOUT_MS)) as { confirmed?: boolean } | null
        return Boolean(reply?.confirmed)
      } catch {
        // 弹卡失败/超时 → 当未确认（不静默落一堆节点；用户可让 agent 再试）。
        return false
      }
    },
  }
}
