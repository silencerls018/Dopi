import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
const state = vi.hoisted(() => ({ isPackaged: false, appPath: '', getAppPath: () => state.appPath }))
vi.mock('electron', () => ({ app: state }))
import { nodeRuntimeEnvironment, resolveNodeRuntime, utilityWorkerEnvironment, verifyBundledRuntimeFile } from './nodeRuntime'

const roots: string[] = []
const resourcesDescriptor = Object.getOwnPropertyDescriptor(process, 'resourcesPath')
afterEach(() => {
  vi.restoreAllMocks(); state.isPackaged = false
  if (resourcesDescriptor) Object.defineProperty(process, 'resourcesPath', resourcesDescriptor)
  else Reflect.deleteProperty(process, 'resourcesPath')
  for (const root of roots.splice(0)) {
    if (path.dirname(root) !== os.tmpdir()) throw new Error('Unexpected fixture root')
    fs.rmSync(root, { recursive: true, force: true })
  }
})
function resourceRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-runtime-test-')); roots.push(root)
  Object.defineProperty(process, 'resourcesPath', { configurable: true, value: root })
  state.appPath = path.join(root, 'app'); fs.mkdirSync(state.appPath)
  fs.writeFileSync(path.join(state.appPath, 'runtime-integrity.cjs'), `exports.verifyRuntimeFile=(app,root,relative)=>{
    if(require('fs').readFileSync(require('path').join(root,relative),'utf8')!=='fixture') throw Error('Integrity mismatch');
  }`)
  return root
}

describe('installed Node runtime boundary', () => {
  it('uses the current host only in development', () => {
    expect(resolveNodeRuntime()).toBe(process.execPath)
  })
  it('uses the shipped runtime in a packaged app instead of PATH or the app executable', () => {
    state.isPackaged = true
    const root = resourceRoot(), binary = path.join(root, 'node-runtime', process.platform === 'win32' ? 'node.exe' : 'node')
    fs.mkdirSync(path.dirname(binary)); fs.writeFileSync(binary, 'fixture')
    expect(resolveNodeRuntime()).toBe(binary)
  })
  it('refuses a missing packaged runtime even when the development host is available', () => {
    state.isPackaged = true; resourceRoot()
    expect(() => resolveNodeRuntime()).toThrow('内置运行组件缺失')
  })
  it('does not accept a directory masquerading as the bundled executable', () => {
    state.isPackaged = true
    const root = resourceRoot()
    fs.mkdirSync(path.join(root, 'node-runtime', process.platform === 'win32' ? 'node.exe' : 'node'), { recursive: true })
    expect(() => resolveNodeRuntime()).toThrow('内置运行组件缺失')
  })
  it('revalidates runtime integrity after startup, without accepting a later replacement', () => {
    state.isPackaged = true
    const root = resourceRoot(), binary = path.join(root, 'node-runtime', process.platform === 'win32' ? 'node.exe' : 'node')
    fs.mkdirSync(path.dirname(binary)); fs.writeFileSync(binary, 'fixture')
    expect(resolveNodeRuntime()).toBe(binary)
    fs.writeFileSync(binary, 'replacement')
    expect(() => resolveNodeRuntime()).toThrow('Integrity mismatch')
  })
  it('never extends the built-in integrity boundary to an external user executable', () => {
    state.isPackaged = true
    const root = resourceRoot()
    expect(() => verifyBundledRuntimeFile(path.join(root, '..', 'user-node.exe'))).toThrow('DOPI_RUNTIME_INTEGRITY_FAILED')
  })
  it('strips inherited Node preload controls without mutating the original environment', () => {
    state.isPackaged = true
    const original = { NODE_OPTIONS: '--require attacker.cjs', node_path: 'attacker-modules', ELECTRON_RUN_AS_NODE: '1', PATH: 'normal', NODE_USE_SYSTEM_CA: '1' }
    expect(nodeRuntimeEnvironment(original)).toEqual({ PATH: 'normal', NODE_USE_SYSTEM_CA: '1' })
    expect(original.NODE_OPTIONS).toContain('--require')
    expect(utilityWorkerEnvironment(original)).toEqual({ PATH: 'normal', NODE_USE_SYSTEM_CA: '1' })
  })
})
