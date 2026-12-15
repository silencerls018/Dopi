import { execHermesPython } from './portableRuntimeProcess';
import type { ExecFileException } from 'node:child_process'

export const MCP_DEPENDENCY_CHECK = [
  'import hermes_cli.main',
  'from importlib import import_module, util',
  'modern = util.find_spec("tools.mcp") and util.find_spec("tools.mcp.connection")',
  'client = import_module("tools.mcp.connection" if modern else "tools.mcp_tool")',
  'assert client._ensure_mcp_sdk() and (callable(client.streamable_http_client) if modern else client._MCP_HTTP_AVAILABLE), "OXLYC MCP HTTP dependency check failed after CLI activation"',
].join('\n')
const MCP_IMPORT_TIMEOUT_MS = 90_000

/** No network or package mutation at startup; reject incomplete runtimes before model calls. */
export async function assertHermesMcpDependencies(python: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  try {
    await execHermesPython(python, ['-c', MCP_DEPENDENCY_CHECK], { env, ...(signal ? { signal } : {}), windowsHide: true, timeout: MCP_IMPORT_TIMEOUT_MS })
  } catch (error) {
    signal?.throwIfAborted()
    const failure = error as ExecFileException | undefined
    if (failure?.code === 'ETIMEDOUT' || (failure?.killed && failure.signal === 'SIGTERM' && failure.code == null)) {
      throw new Error(`Hermes 的 MCP 画布依赖检查在 ${MCP_IMPORT_TIMEOUT_MS / 1000} 秒内未完成，请重试。`, { cause: error })
    }
    throw new Error('Hermes 的 MCP 画布依赖缺失或无法加载，已停止启动，避免角色无工具运行。请在设置中重新准备 Hermes，完成后重试。', { cause: error })
  }
}

/** Read the candidate's actual primary adapter configuration before changing pip or stopping services. */
export async function assertHermesGatewayConfiguration(python: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  const script = [
    'from gateway.run import load_gateway_config_for_runner',
    'from gateway.config import Platform',
    'import importlib.util',
    'config = load_gateway_config_for_runner()',
    'if importlib.util.find_spec("gateway.run_bootstrap"):',
    '    from gateway import run_bootstrap',
    '    guard = getattr(run_bootstrap, "_launch_home_may_multiplex", None)',
    '    if guard and config.multiplex_profiles: guard(config)',
    'c = config.platforms.get(Platform.API_SERVER)',
    'assert c and c.enabled, "OXLYC: candidate has no enabled API server in its primary profile scope"',
  ].join('\n')
  try {
    await execHermesPython(python, ['-c', script], {
      env: { ...env, HERMES_DISABLE_LAZY_INSTALLS: '1', PYTHONUTF8: '1' },
      ...(signal ? { signal } : {}), windowsHide: true, timeout: 60_000, maxBuffer: 1024 * 1024,
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`Hermes 候选版本启动配置检查失败，尚未停止旧版或修改依赖：${reason}`, { cause: error })
  }
}

/** Candidate imports run in a throwaway home, before stopping or replacing the working runtime. */
export async function assertHermesDesktopImports(python: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<void> {
  const script = 'import os, sys, tempfile; assert sys.version_info[:2] == (3,14), "Hermes 0.22 requires the OXLYC Python 3.14 environment"; t = tempfile.TemporaryDirectory(prefix="oxlyc-hermes-import-"); os.environ["HERMES_HOME"] = t.name; import tui_gateway.methods_onboarding; import tui_gateway.server; import hermes_cli.web_server'
  try {
    await execHermesPython(python, ['-B', '-c', script], {
      env: { ...env, HERMES_DISABLE_LAZY_INSTALLS: '1', PYTHONUTF8: '1' },
      ...(signal ? { signal } : {}), windowsHide: true, timeout: 90_000, maxBuffer: 1024 * 1024,
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    throw new Error(`Hermes 候选后端加载检查失败，旧运行时保持运行：${reason}`, { cause: error })
  }
}
