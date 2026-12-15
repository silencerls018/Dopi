// 能力核 · app 集成（见 docs/archive/plan/2026-06-20-capability-core-headless-exposure.md §S4）。
//
// 把 RPC server + token + 实例广告接到运行中的 oxlyc app：启动时拉起 RPC（127.0.0.1）、ensureToken、
// 写 instance.json 让外部 CLI/MCP 探测得到「app 开着」；退出时清广告 + 关 server。
// 还维护「当前哪个项目正在窗口里打开」（renderer 经 IPC 上报）供 A/B 守卫用——避免外部直写正在
// 编辑的工程被内存 store 覆盖（rpcServer 注释详述）。
//
// 这里只做接线，不碰 main.ts 的其它职责（保持 main.ts 精简、单一关注点）。
import { app } from 'electron'
import { startRpcServer, type RpcServerHandle } from './rpcServer'
import { startMcpHttpServer, type McpHttpServerHandle } from './mcpHttpServer'
import { ensureToken } from './security'
import { clearInstanceAdvertisement, writeInstanceAdvertisement } from './lockfile'
import type { FetchTaskResultFn, RunTaskFn } from './core'

let handle: RpcServerHandle | null = null
let mcpHandle: McpHttpServerHandle | null = null
let openProjectId = ''
let projectOpening = 0

/** renderer 上报当前打开的项目（打开/切换=id，关闭=''）。A/B 守卫据此拒绝直写打开中的工程。 */
export function setOpenProjectId(projectId: string): void {
  const previous = openProjectId
  openProjectId = String(projectId || '').trim()
  if (previous !== openProjectId) {
    projectOpening++
    if (openProjectId) resumeCrewDelivery(openProjectId, projectOpening)
  }
}

function resumeCrewDelivery(projectId: string, opening: number): void {
  const isCurrent = () => openProjectId === projectId && projectOpening === opening
  void Promise.all([import('./crewDelivery'), import('./crewDeliveryResume'), import('./rendererBridge')]).then(async ([crew, recovery, bridge]) => {
    await recovery.resumeCrewDeliveryWhenReady(projectId, isCurrent, bridge.requestRenderer,
      (id, gateway, current) => crew.resumePendingCrewDeliveries(id, gateway, undefined, current))
  }).catch(error => console.warn('[oxlyc:crew] 已保存的交付暂未恢复:', error instanceof Error ? error.message : String(error)))
}

/** 当前进程 RPC 端口（未启动=null）。「接入助手卡」据此显示能力核就绪态。 */
export function getCapabilityPort(): number | null {
  return handle?.port ?? null
}

/** 当前进程 MCP HTTP server 端口（未启动=null）。oxlyc 侧注册进 Hermes config.yaml 用。 */
export function getMcpHttpPort(): number | null {
  return mcpHandle?.port ?? null
}

/**
 * 启动能力核对外口。绝不拖垮 app 启动：任何失败只记日志、不抛（fail-open，与 applySystemProxy 同纪律）。
 */
export async function startCapabilityCore(runTask: RunTaskFn, fetchTaskResult: FetchTaskResultFn): Promise<void> {
  try {
    const token = ensureToken()
    handle = await startRpcServer({
      runTask,
      fetchTaskResult,
      isProjectOpen: (id) => Boolean(openProjectId) && id === openProjectId,
    })
    writeInstanceAdvertisement({
      pid: process.pid,
      port: handle.port,
      token,
      startedAt: Date.now(),
      version: app.getVersion(),
    })
    console.log(`[oxlyc:capability-core] RPC 监听 127.0.0.1:${handle.port}`)
    // Phase 4 工具桥：同时起 MCP HTTP server（Hermes 经 config.yaml 注册后连它）。
    // 失败只记日志不抛（与 RPC server 同纪律）——不拖垮主流程。
    try {
      mcpHandle = await startMcpHttpServer()
      console.log(`[oxlyc:capability-core] MCP HTTP 监听 127.0.0.1:${mcpHandle.port}/mcp`)
      // 把 oxlyc MCP 端点注册进 Hermes profile config.yaml（mcp_servers.oxlyc）。
      // Hermes gateway 启动时 discover 到它 → 生成区 agent 可调画布工具。
      // 注册失败只记日志：Hermes 下次 /mcp 重连或手动重启可自愈，不阻断 app。
      try {
        const { registerOxlycMcpInHermes } = await import('./hermesMcpRegistration')
        const registration = registerOxlycMcpInHermes({
          url: `http://127.0.0.1:${mcpHandle.port}/mcp`, token, officialWebapp: true,
        })
        if (registration) console.log(`[oxlyc:capability-core] 已注册 Hermes MCP server -> ${registration.configPath}`)
        else console.warn('[oxlyc:capability-core] Hermes MCP 注册失败（不影响 app）')
        // Refresh existing roles too, before gateway discovery snapshots their MCP settings.
        const { syncLibtvMcpProfiles } = await import('../catalog/libtvMcpProfiles')
        syncLibtvMcpProfiles()
      } catch (error) {
        console.error('[oxlyc:capability-core] Hermes MCP 注册异常（不影响 app）:', error)
      }
    } catch (error) {
      console.error('[oxlyc:capability-core] MCP HTTP server 启动失败（不影响 app）:', error)
    }
  } catch (error) {
    console.error('[oxlyc:capability-core] 启动失败（不影响 app）:', error)
  }
}

/** 退出清理：清广告 + 关 server。同步触发、不抛，绝不卡退出。 */
export function stopCapabilityCore(): void {
  projectOpening++
  clearInstanceAdvertisement()
  if (mcpHandle) {
    void mcpHandle.close()
    mcpHandle = null
  }
  if (handle) {
    void handle.close()
    handle = null
  }
}
