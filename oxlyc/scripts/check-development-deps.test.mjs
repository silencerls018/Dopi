import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { it, expect } from 'vitest'
import { dependencyFingerprint } from './development-dependencies.mjs'

it('rejects changed lock contents and missing Electron even when directories and timestamps survive', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi deps '))
  try {
    const app = path.join(root, 'oxlyc')
    fs.mkdirSync(path.join(app, 'scripts'), { recursive: true })
    fs.mkdirSync(path.join(app, 'node_modules/electron'), { recursive: true })
    fs.mkdirSync(path.join(root, '.runtime'))
    const script = path.join(app, 'scripts/check-development-deps.mjs')
    fs.copyFileSync(fileURLToPath(new URL('./check-development-deps.mjs', import.meta.url)), script)
    fs.copyFileSync(fileURLToPath(new URL('./development-dependencies.mjs', import.meta.url)), path.join(app, 'scripts/development-dependencies.mjs'))
    fs.writeFileSync(path.join(app, 'package.json'), '{}')
    const lock = path.join(app, 'pnpm-lock.yaml')
    fs.writeFileSync(lock, 'original')
    const binary = path.join(app, 'electron.exe')
    fs.writeFileSync(binary, '')
    fs.writeFileSync(path.join(app, 'node_modules/electron/index.js'), `module.exports=${JSON.stringify(binary)}`)
    fs.writeFileSync(path.join(root, '.runtime/oxlyc-dependencies.sha256'), dependencyFingerprint(app))
    const check = () => spawnSync(process.execPath, [script], { windowsHide: true }).status
    expect(check()).toBe(0)
    fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ version: '9.9.9', build: { files: ['new-filter'] } }))
    expect(check()).toBe(0)
    fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ dependencies: { 'new-package': '1.0.0' } }))
    expect(check()).toBe(1)
    fs.writeFileSync(path.join(app, 'package.json'), '{}')
    const time = fs.statSync(lock).mtime
    fs.writeFileSync(lock, 'modified')
    fs.utimesSync(lock, time, time)
    expect(check()).toBe(1)
    fs.writeFileSync(lock, 'original')
    fs.unlinkSync(binary)
    expect(check()).toBe(1)
  } finally { fs.rmSync(root, { recursive: true, force: true }) }
})
