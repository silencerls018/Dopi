import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'

/** Recheck a bundled executable/entry immediately before handing it to a child. */
export function verifyBundledRuntimeFile(file: string): void {
  if (app.isPackaged !== true) return
  const relative = path.relative(process.resourcesPath, file).split(path.sep).join('/')
  if (!relative || relative.startsWith('../') || path.isAbsolute(relative)) throw new Error('DOPI_RUNTIME_INTEGRITY_FAILED')
  // eslint-disable-next-line @typescript-eslint/no-require-imports -- Packaged-only audited entry.
  require(path.join(app.getAppPath(), 'runtime-integrity.cjs'))
    .verifyRuntimeFile(app.getAppPath(), process.resourcesPath, relative)
}

/** External official CLIs need real stdio. Never use the hardened app as Node. */
export function resolveNodeRuntime(): string {
  if (app.isPackaged === true) {
    const relative = `node-runtime/${process.platform === 'win32' ? 'node.exe' : 'node'}`
    const binary = path.join(process.resourcesPath, relative)
    if (!fs.existsSync(binary) || !fs.statSync(binary).isFile()) {
      throw new Error('Dopi 内置运行组件缺失，请重新安装完整安装包。')
    }
    // The verifier and expected digest are covered by the executable's ASAR
    // integrity. Recheck before each launch; startup checks alone permit a swap.
    verifyBundledRuntimeFile(binary)
    return binary
  }
  // Development and node-hosted tests retain their current runtime. This branch
  // is never a fallback for a missing installed runtime.
  return process.execPath
}

/** Child runtimes must not inherit preload hooks from the launching shell. */
export function nodeRuntimeEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = { ...base }
  for (const key of Object.keys(env)) {
    if (/^(?:NODE_OPTIONS|NODE_PATH|ELECTRON_RUN_AS_NODE)$/i.test(key)) delete env[key]
  }
  if (app.isPackaged !== true && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1'
  return env
}

/** Utility services already contain Node; they must never re-enter app Node mode. */
export function utilityWorkerEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = nodeRuntimeEnvironment(base)
  delete env.ELECTRON_RUN_AS_NODE
  return env
}
