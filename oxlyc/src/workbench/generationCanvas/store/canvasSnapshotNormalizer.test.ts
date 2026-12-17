import { describe, expect, it } from 'vitest'
import { normalizeStoreSnapshot } from './canvasSnapshotNormalizer'
import { doubaoMediaPauseMessages } from '../../../../electron/shared/doubaoMediaPause'
import { encodeMention } from '../../assets/promptMentions'

// 重启收敛：磁盘里 status 仍 running/queued 的节点（上次退出时正在生成，已无活轮询循环）→
// 有 taskId 收敛成 recoverable（可重新拉取，重启后也能），无 taskId 收敛成 idle。progress 一律清空。
describe('normalizeStoreSnapshot — 重启收敛卡住的 mid-flight 节点', () => {
  function nodeWith(extra: Record<string, unknown>) {
    return { id: 'n1', kind: 'video', title: '镜头1', position: { x: 0, y: 0 }, ...extra }
  }

  it('running + runs[0].taskId → recoverable，progress 清空，run 记录同步 recoverable', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [nodeWith({
        status: 'running',
        progress: { phase: 'generating', message: '正在生成', updatedAt: 1, taskId: 'up-1' },
        runs: [{ id: 'r1', status: 'running', taskId: 'up-1', startedAt: 1, updatedAt: 2 }],
      })],
    })
    expect(snap.nodes).toHaveLength(1)
    expect(snap.nodes[0].status).toBe('recoverable')
    expect(snap.nodes[0].progress).toBeUndefined()
    expect(snap.nodes[0].runs?.[0].status).toBe('recoverable')
    expect(snap.nodes[0].runs?.[0].taskId).toBe('up-1')
  })

  it('restores a legacy Doubao prompt on the original task only, without treating a generic reply as confirmation', () => {
    const query = { vendor: 'doubao-native-video', modelKey: 'doubao-native-video/seedance-2.0-fast', taskKind: 'image_to_video', taskId: 'media-1' }
    const running = nodeWith({ status: 'running', runs: [{ id: 'r1', status: 'running', taskId: query.taskId, query, startedAt: 1, updatedAt: 2 }] })
    const progress = { phase: 'still-generating', message: '请查看豆包回复，画布仍在查询', updatedAt: 1, taskId: query.taskId }
    const { nodes } = normalizeStoreSnapshot({ nodes: [
      { ...running, progress },
      { ...running, id: 'ask', progress: { ...progress, message: '请在豆包中确认，画布会继续查询' } },
      { ...running, id: 'stale', progress: { ...progress, taskId: 'different' } },
      { ...running, id: 'unrelated', runs: [], progress },
    ] })
    expect(nodes[0]).toMatchObject({ status: 'recoverable', error: doubaoMediaPauseMessages.attention, runs: [{ query }] })
    expect(nodes[1].error).toBe(doubaoMediaPauseMessages.confirmation)
    expect(nodes[2].error).toBeUndefined()
    expect(nodes[3].error).toBeUndefined()
  })

  it('queued 但无 taskId（从没真发出去）→ idle，run 记录收敛 cancelled', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [nodeWith({
        status: 'queued',
        progress: { phase: 'queued', message: '准备生成', updatedAt: 1 },
        runs: [{ id: 'r1', status: 'queued', startedAt: 1, updatedAt: 2 }],
      })],
    })
    expect(snap.nodes[0].status).toBe('idle')
    expect(snap.nodes[0].progress).toBeUndefined()
    expect(snap.nodes[0].runs?.[0].status).toBe('cancelled')
  })

  it('终态节点（success / error）不被动到', () => {
    const snap = normalizeStoreSnapshot({
      nodes: [
        nodeWith({ id: 'ok', status: 'success', result: { id: 'res', type: 'video', url: 'x', createdAt: 1 } }),
        nodeWith({ id: 'bad', status: 'error', error: '失败了' }),
      ],
    })
    expect(snap.nodes.find((n) => n.id === 'ok')?.status).toBe('success')
    expect(snap.nodes.find((n) => n.id === 'bad')?.status).toBe('error')
  })
})

describe('normalizeStoreSnapshot — 连线身份修复', () => {
  it('旧快照中同两点多语义边的重复 id 会被确定性拆开', () => {
    const snapshot = normalizeStoreSnapshot({
      nodes: [
        { id: 'src', kind: 'image', title: 'src', position: { x: 0, y: 0 } },
        { id: 'dst', kind: 'video', title: 'dst', position: { x: 400, y: 0 } },
      ],
      edges: [
        { id: 'edge-src-dst', source: 'src', target: 'dst', mode: 'first_frame', order: 0 },
        { id: 'edge-src-dst', source: 'src', target: 'dst', mode: 'last_frame', order: 1 },
      ],
      groups: [],
    })

    expect(snapshot.edges).toHaveLength(2)
    expect(new Set(snapshot.edges.map((edge) => edge.id)).size).toBe(2)
    expect(snapshot.edges.map((edge) => edge.mode)).toEqual(['first_frame', 'last_frame'])
  })
})

describe('normalizeStoreSnapshot — 清理旧 LibTV 输入素材污染', () => {
  it('视频历史只移除被误记为成品的 upload-images .bin，真实 MP4 与普通历史保留', () => {
    const snapshot = normalizeStoreSnapshot({
      nodes: [{
        id: 'video', kind: 'video', title: '视频', position: { x: 0, y: 0 }, status: 'success',
        result: { id: 'real', type: 'video', url: 'oxlyc-local://asset/p/result.mp4', createdAt: 1 },
        history: [
          { id: 'real', type: 'video', url: 'oxlyc-local://asset/p/result.mp4', createdAt: 1 },
          { id: 'bad', type: 'video', url: 'https://libtv-res.liblib.art/upload-images/p/reference.bin', createdAt: 1 },
          { id: 'old', type: 'video', url: 'https://cdn.example/old.mp4', createdAt: 1 },
        ],
      }],
      edges: [], groups: [], selectedNodeIds: [],
    })
    expect(snapshot.nodes[0].result?.id).toBe('real')
    expect(snapshot.nodes[0].history?.map((result) => result.id)).toEqual(['real', 'old'])
  })
})

describe('normalizeStoreSnapshot — 导演引用升级', () => {
  it('重新加载时把已连接成品图的逻辑标签恢复为真实 @ 引用块', () => {
    const snapshot = normalizeStoreSnapshot({
      nodes: [
        {
          id: 'asset', kind: 'image', title: '窗前女人人物图', position: { x: 0, y: 0 }, prompt: '',
          result: { id: 'image-result', type: 'image', url: 'oxlyc-local://woman.png', createdAt: 1 },
          meta: { assetId: 'asset-woman', referenceTag: '@窗前女人人物图', assetType: 'character' },
        },
        {
          id: 'video', kind: 'video', title: '视频', position: { x: 100, y: 0 },
          prompt: '当前有效参考素材 / ACTIVE REFERENCES\n@窗前女人人物图',
          meta: { directorReferenceTags: ['@窗前女人人物图'], directorReferenceBindings: [{ tag: '@窗前女人人物图', assetId: 'asset-woman' }] },
        },
      ],
      edges: [{ id: 'edge', source: 'asset', target: 'video', mode: 'character_ref' }],
      groups: [], selectedNodeIds: [],
    })
    expect(snapshot.nodes.find((node) => node.id === 'video')?.prompt)
      .toContain(encodeMention('oxlyc-local://woman.png'))
  })
})
