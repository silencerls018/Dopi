import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { discoverWorkspacesOnce, findMovedWorkspace, markWorkspaceRemoved, resetWorkspaceDiscovery } from './workspaceDiscovery'
import { initializeWorkspace } from './workspaceManifest'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-discovery-'))
afterEach(() => {
  vi.restoreAllMocks()
  resetWorkspaceDiscovery()
  fs.rmSync(root, { recursive: true, force: true })
})

it('scans each root once, skips removed entries and never reads standalone payloads', () => {
  const current = path.join(root, 'current')
  const record = initializeWorkspace(current, { payload: { generationCanvas: { nodes: [] } } })
  const standalone = path.join(root, 'old')
  fs.mkdirSync(standalone)
  const file = path.join(standalone, 'project.json')
  fs.writeFileSync(file, '{"id":"legacy","version":1}')
  expect(() => initializeWorkspace(standalone)).toThrow()
  const read = vi.spyOn(fs, 'readFileSync')
  expect(discoverWorkspacesOnce(root).map(item => item.id)).toEqual([record.id])
  expect(discoverWorkspacesOnce(root)).toEqual([])
  expect(findMovedWorkspace(root, 'legacy')).toBeNull()
  expect(read.mock.calls.some(([name]) => name === file)).toBe(false)
  expect(fs.readdirSync(standalone)).toEqual(['project.json'])
  markWorkspaceRemoved(current)
  resetWorkspaceDiscovery()
  expect(discoverWorkspacesOnce(root)).toEqual([])
  expect(findMovedWorkspace(root, record.id)).toBeNull()
})
