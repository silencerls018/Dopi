import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveWorkspaceRelativePath } from '../workspace/workspacePaths'
import { uniqueNodeCanvas } from '../shared/canvasNodeLocation'
import type { CanvasSnapshot } from './canvasGraph'
import { canvasPromptVersion } from './canvasReadView'
import { crewWork } from './crewWork'
import { boundWork, readWork, type WorkCaller } from './crewWorkStore'
import type { ProjectGateway } from './gateway'

let root: string, canvas: CanvasSnapshot, gateway: ProjectGateway
vi.mock('../projects/repository', () => ({
  projectDirById: () => root,
  resolveProjectRelativePath: (_id: string, relative: string) => resolveWorkspaceRelativePath(root, relative),
}))
const caller: WorkCaller = { projectId: 'p', sessionId: 'session', turnId: 'turn', role: 'director' }
const text = '前场。'.repeat(1100) + '\r\n门响。\r\n乙转头。\r\n后场。'
const source = { nodeId: 'script', version: canvasPromptVersion(text), startLine: 2, endLine: 3 }
const start = (input: unknown) => crewWork({ ...caller, action: 'start', source: input }, gateway, () => root) as Promise<{workRef: string}>
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-script-'))
  canvas = { capabilityCanvasId: 'scene', nodes: [
    { id: 'script', kind: 'text', title: '门前', prompt: text, position: { x: 0, y: 0 } },
  ], edges: [] }
  gateway = {
    locateNode: vi.fn(async () => 'scene'), readDoc: vi.fn(async () => structuredClone(canvas)),
    apply: vi.fn(), confirmPlan: vi.fn(), confirmSpend: vi.fn(),
  }
})
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('director screenplay from a canvas text node', () => {
  it('uses the same edited text and line breaks as the assistant', async () => {
    const body = '第一场\n门响。\n乙转头。'
    canvas.nodes[0].contentJson = { type: 'doc', content: body.split('\n').map(line =>
      ({ type: 'paragraph', content: [{ type: 'text', text: line }] })) }
    const { workRef } = await start({ ...source, version: canvasPromptVersion(body) })
    const work = readWork(root, caller.projectId, workRef)
    expect(fs.readFileSync(path.join(root, work.source.path), 'utf8')).toBe(body)
    expect(gateway.apply).not.toHaveBeenCalled()
  })
  it('freezes the original beyond page one, binds absolute line citations and never edits the canvas', async () => {
    const {workRef} = await start(source)
    expect(gateway.readDoc).toHaveBeenCalledWith('scene')
    const work = readWork(root, caller.projectId, workRef)
    expect(work.source.path).toMatch(/^\.oxlyc\/crew-inputs\/[a-f0-9]{64}\.txt$/)
    expect(fs.readFileSync(path.join(root, work.source.path), 'utf8')).toBe(text)
    expect(fs.readFileSync(path.join(root, work.snapshotPath), 'utf8')).toBe('门响。\n乙转头。')
    expect(work.sceneLabel).toBe('门前')
    expect((await start({ ...source, targetCanvasId: 'scene' })).workRef).toBe(workRef)
    canvas.nodes[0].prompt = '已修改现场文本'
    const result = await crewWork({ ...caller, action: 'submit', workRef, payload: {
      contexts: [{ id: 'A', title: '门前', air: '晴', ambience: '风声', positions: '乙在门外', axis: '乙与门', eyelines: '乙看门', references: [{ name: '门前', category: 'scene', description: '木门' }] }],
      shotBriefs: [{ id: 'P', contextId: 'A', summary: '乙闻声转头' }],
      handoff: { synopsis: '乙在门外', notes: '留住听见门响的反应', analysis: [
        { source: { startLine: 3, endLine: 3 }, interpretation: '乙在等人', intent: '听见门响后回应', parentShotIds: ['P'] },
      ] },
    } }, gateway, () => root) as {workRef: string}
    const director = readWork(root, caller.projectId, result.workRef).sources.director!
    expect(director.payload.handoff).toMatchObject({
      sourceOrigin: work.source, source: {path: work.snapshotPath}, analysis: [{ source: {quote: '乙转头。'} }],
    })
    expect(gateway.apply).not.toHaveBeenCalled()
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
  })

  it('returns actionable source instructions with no inferred input or binding', async () => {
    await expect(start(undefined)).resolves.toMatchObject({status: 'needs_source', saved: false, note: expect.stringContaining('nodeId')})
    expect(boundWork(root, caller)).toBeUndefined()
    expect(gateway.readDoc).not.toHaveBeenCalled()
    await expect(start({ ...source, path: 'script.txt' })).rejects.toThrow('不能混用')
    await expect(start({ path: '../script.txt' })).rejects.toThrow('inside')
    await expect(crewWork({ ...caller, role: 'acting', action: 'start', source }, gateway, () => root)).rejects.toThrow('导演')
    expect(gateway.readDoc).not.toHaveBeenCalled()
  })

  it('rejects ambiguous, mismatched, stale, empty and non-text targets before saving', async () => {
    const duplicate = ['other','scene'].map(id => ({ id, nodes: canvas.nodes }))
    gateway.locateNode = async id => uniqueNodeCanvas(id, duplicate)
    await expect(start(source)).rejects.toThrow('targetCanvasId')
    await expect(start({ ...source, targetCanvasId: 'other' })).rejects.toThrow('画布已变化')
    const explicit = { ...source, targetCanvasId: 'scene' }
    await expect(start({ ...explicit, version: 'outdated' })).rejects.toThrow('节点已变化')
    canvas.nodes[0].kind = 'video'
    await expect(start(explicit)).rejects.toThrow('文本节点')
    canvas.nodes[0].kind = 'text'
    canvas.nodes[0].prompt = ' '
    await expect(start(explicit)).rejects.toThrow('正文')
    expect(fs.readdirSync(root)).toEqual([])
  })
})
