import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode, GenerationNodeResult } from './generationCanvasTypes'
import { buildCanvasChatAttachment, buildNativeCanvasChatAttachment } from './canvasChatAttachment'

function node(input: Partial<GenerationCanvasNode> & Pick<GenerationCanvasNode, 'kind'>): GenerationCanvasNode {
  return { id: 'node-1', title: '素材', position: { x: 0, y: 0 }, ...input }
}

function result(type: GenerationNodeResult['type'], url?: string): GenerationNodeResult {
  return { id: 'result-1', type, url, createdAt: 1 }
}

describe('buildCanvasChatAttachment', () => {
  it('attaches the current document, never the generation request or a deleted draft', () => {
    const scope = { projectId: 'p', canvasId: 'c' }
    const source = node({ kind: 'text', prompt: '请续写', contentJson: { type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: '窗外有星光。' }] },
    ] } })
    expect(buildCanvasChatAttachment(source)?.content).toBe('窗外有星光。')
    expect(buildNativeCanvasChatAttachment(source, scope)?.content).toBe('窗外有星光。')
    source.contentJson = { type: 'doc', content: [] }
    expect(buildCanvasChatAttachment(source)).toBeNull()
    expect(buildNativeCanvasChatAttachment(source, scope)?.content).not.toContain('请续写')
  })
  it('keeps the existing Markdown attachment behavior', () => {
    expect(buildCanvasChatAttachment(node({ kind: 'text', title: '最终提示词', prompt: '\n# 正文\n' }))).toEqual({
      fileName: '最终提示词.md',
      contentType: 'text/markdown',
      content: '\n# 正文\n',
    })
  })

  it.each([
    ['image', 'oxlyc-local://asset/project/hero.webp', 'hero.webp', 'image/webp'],
    ['video', 'oxlyc-local://asset/project/shot.mp4', 'shot.mp4', 'video/mp4'],
    ['audio', 'oxlyc-local://asset/project/voice.wav', 'voice.wav', 'audio/wav'],
  ] as const)('connects a %s result as an existing ready attachment', (type, url, fileName, contentType) => {
    expect(buildCanvasChatAttachment(node({ kind: 'asset', result: result(type, url) }))).toEqual({
      fileName,
      contentType,
      url,
    })
  })

  it('uses imported file metadata and does not require a matching node kind', () => {
    expect(
      buildCanvasChatAttachment(
        node({
          kind: 'image',
          title: '配音',
          meta: { fileName: '旁白.m4a', contentType: 'audio/mp4' },
          result: result('audio', 'oxlyc-local://asset/project/blob'),
        }),
      ),
    ).toMatchObject({ fileName: '旁白.m4a', contentType: 'audio/mp4' })
  })

  it('rejects unfinished media nodes without a file URL', () => {
    expect(buildCanvasChatAttachment(node({ kind: 'video', result: result('video') }))).toBeNull()
  })
  it('attaches an unfinished native node as data without creating media or changing its prompt', () => {
    const source = node({ kind: 'video', title: '第三镜', prompt: '甲：你来了。\n乙：我没答应。' })
    const value = buildNativeCanvasChatAttachment(source, { projectId: 'p', canvasId: 'c' })
    expect(value).toMatchObject({ fileName: '第三镜.md', contentType: 'text/markdown', source: { projectId: 'p', canvasId: 'c', nodeId: source.id } })
    expect(value?.content).toContain(source.prompt)
    expect(source.result).toBeUndefined()
    expect(buildNativeCanvasChatAttachment(source, { projectId: '', canvasId: 'c' })).toBeNull()
  })
})
