import { describe, expect, it } from 'vitest'
import { encodeMention } from '../../assets/promptMentions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildProjectReferenceCandidates } from './magicReferenceLinks'
import { manualReferenceIntents } from './manualMagicReferences'

const url = (path: string) => 'oxlyc-local://asset/project/' + path
const image = (id: string, title: string, file: string): GenerationCanvasNode => ({
  id, title, kind: 'asset', position: { x: 0, y: 0 },
  result: { id, type: 'image', url: file, createdAt: 0 },
})
const canvas = (id: string, name: string, nodes: GenerationCanvasNode[]) => ({
  id, name, createdAt: 0, updatedAt: 0, snapshot: { nodes, edges: [], groups: [] },
})
const shot = (prompt: string): GenerationCanvasNode => ({ id: 'shot', kind: 'video', title: '镜头', position: { x: 0, y: 0 },
  prompt, meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } })

describe('smart-link picker', () => {
  it.each(['站位', 'Blocking'])('limits %s to this scene, including scene files without a node', name => {
    const here = image('here', name, url('1-14/images/here.png'))
    const away = image('away', name, url('1-2/images/away.png'))
    const file = url('1-14/images/stand.png')
    const target = shot('@' + name + '。')
    const nodes = [target, here, { ...away, id: 'copied' }]
    const input = { activeCanvasId: 'a', targetNodeId: target.id, currentNodes: nodes,
      canvases: [canvas('a', '1-14', nodes), canvas('b', '1-2', [away, image('copy-of-file', name, file)])],
      projectAssets: [{ id: 'file', name, relativePath: '1-14/images/stand.png', kind: 'image' as const, url: file },
        { id: 'shared', name, relativePath: 'assets/stand.png', kind: 'image' as const, url: url('assets/stand.png') }] }
    const choices = (source: typeof input) => manualReferenceIntents(target, source.currentNodes, [], buildProjectReferenceCandidates(source))[0].candidates
    expect(choices(input).map(item => item.url)).toEqual([here.result!.url, file])
    expect(choices({ ...input, currentNodes: [target], projectAssets: [] })).toEqual([])
  })

  it('shows one choice per file on plain, pinned and edge-only references, preferring the connected node', () => {
    const rink = '滨河展馆西厅'
    const file = url('.oxlyc/drama-media/ice.png')
    const first = image('first', rink, file)
    const connected = image('connected', rink, file)
    const other = image('other-file', rink, url('1-16/images/ice.png'))
    const choicesFor = (prompt: string) => {
      const target = shot(prompt)
      const nodes = [target, first, connected]
      const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'a', targetNodeId: target.id, currentNodes: nodes,
        canvases: [canvas('a', '1-14', nodes), canvas('b', '1-16', [image('duplicate', rink, file), other]),
          canvas('c', '1-17', [image('encoded-copy', rink, url('.oxlyc/drama-media/%69ce.png'))])] })
      return manualReferenceIntents(target, nodes, [{ id: 'wire', source: connected.id, target: target.id, mode: 'reference' }], candidates)[0]
    }
    for (const prompt of ['@' + rink, encodeMention(file), '冰场全景']) {
      const intent = choicesFor(prompt)
      expect(intent.candidates.map(row => row.nodeId)).toEqual(['connected', 'other-file'])
      expect(intent.connectedKey).toBe(intent.candidates[0].key)
    }
  })
})
