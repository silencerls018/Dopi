import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { hermesRuntimeUpdateMarkerPath, readHermesRuntimeUpdateMarker } from './runtimeUpdateMarker'

const roots: string[] = []

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('Hermes runtime update marker', () => {
  it('reads the installed archive SHA instead of reducing identity to a semantic version', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-hermes-marker-'))
    roots.push(root)
    const python = path.join(root, 'Scripts', 'python.exe')
    fs.mkdirSync(path.dirname(python), { recursive: true })
    fs.writeFileSync(python, '')
    fs.writeFileSync(hermesRuntimeUpdateMarkerPath(python), JSON.stringify({
      sha: '21b2095d00a98b8ad7b5c60b10587619c852cdb8',
      version: '0.21.0',
      source: 'editable-archive',
    }))

    expect(readHermesRuntimeUpdateMarker(python)).toEqual({
      sha: '21b2095d00a98b8ad7b5c60b10587619c852cdb8',
      version: '0.21.0',
      source: 'editable-archive',
    })
  })

  it('rejects missing or malformed markers', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-hermes-marker-'))
    roots.push(root)
    const python = path.join(root, 'Scripts', 'python.exe')
    fs.mkdirSync(path.dirname(python), { recursive: true })
    fs.writeFileSync(python, '')
    expect(readHermesRuntimeUpdateMarker(python)).toBeNull()
    fs.writeFileSync(hermesRuntimeUpdateMarkerPath(python), '{"sha":"short","version":"0.21.0"}')
    expect(readHermesRuntimeUpdateMarker(python)).toBeNull()
  })
})
