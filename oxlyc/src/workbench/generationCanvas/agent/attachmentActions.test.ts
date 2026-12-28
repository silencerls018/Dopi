import { describe, expect, it } from 'vitest'
import type { CanvasAssistantAttachment } from '../../../../electron/shared/canvasAttachments'
import { attachmentActions, expandAttachmentAction, needsNodeVideo, pinnedAttachment } from './attachmentActions'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

const source = { projectId: 'pilot', canvasId: 'day', nodeId: 'frame' }
const image: CanvasAssistantAttachment = { id: 'picture', kind: 'image', fileName: 'frame.jpg', contentType: 'image/jpeg',
  url: 'oxlyc-local://asset/pilot/assets/imported/frame.jpg' }
const text: CanvasAssistantAttachment = { id: 'file', kind: 'file', fileName: 'dialogue.HTM', contentType: 'application/octet-stream',
  url: 'oxlyc-local://asset/pilot/assets/imported/dialogue.HTM' }
const node = { id: 'frame', kind: 'image', title: '落日', prompt: '海边栈桥上的蓝色长椅',
  result: { id: 'frame-result', type: 'image', url: image.url, createdAt: 10 } } as GenerationCanvasNode
const documentActions = ['assets', 'storyboard', 'imageNodes', 'videoNodes']

describe('attachment action routing', () => {
  it('only resolves a video file when processing an existing clip', () => {
    const video: GenerationCanvasNode = { ...node, kind: 'video', result: { ...node.result!, type: 'video', url: 'oxlyc-local://asset/pilot/shot.mp4' } }
    for (const message of ['压缩到 10 MB', '截取前 3 秒', '导出静音版', 'Convert to MP4', '不要改提示词，只压缩这段视频', '把这个节点的视频压缩到10MB'])
      expect(needsNodeVideo(video, message), message).toBe(true)
    for (const message of ['调整提示词，结尾静音', '怎么压缩这段视频？', '帮我检查原词', '请修改这个节点的提示词', '不要压缩', '把节点缩小一点', '帮我把视频窗口尺寸改小一点'])
      expect(needsNodeVideo(video, message), message).toBe(false)
    expect(needsNodeVideo({ ...video, result: undefined }, '压缩一下')).toBe(false)
    expect(needsNodeVideo(node, '压缩一下')).toBe(false)
  })
  it('offers document tools for a pinned rich text node even when the writing box is empty', () => {
    const pin: GenerationCanvasNode = { ...node, kind: 'text', result: undefined, prompt: '',
      contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '第一场' }] }] } }
    expect(attachmentActions([], pin)).toEqual(documentActions)
    expect(attachmentActions([], { ...pin, prompt: '续写', contentJson: { type: 'doc', content: [] } })).toEqual([])
  })
  it('passes an icon as a project-owned file and never substitutes the empty text node', async () => {
    const script: GenerationCanvasNode = { ...node, kind: 'text', prompt: '', result: undefined,
      meta: { source: 'script-file', scriptUrl: text.url, fileName: '对白.fdx', scriptSizeBytes: 1024 } }
    const attachment = await pinnedAttachment(script, 'pilot', 'day')
    expect(attachment).toMatchObject({ source, kind: 'file', url: text.url, fileName: '对白.fdx', sizeBytes: 1024 })
    expect(attachmentActions([], script)).toContain('readScript')
    const assets = expandAttachmentAction('assets', [attachment], [script])
    expect(assets).toContain('attachmentId')
    expect(assets).not.toContain('sourceNodeId=')
    const read = expandAttachmentAction('readScript', [attachment], [script])
    expect(read).toContain('nextOffset')
    expect(read).not.toMatch(/oxlyc_drama_analysis|oxlyc_read_canvas/)
    expect(() => expandAttachmentAction('assets', [{ ...attachment, url: image.url }], [script])).toThrow('原件')
    await expect(pinnedAttachment(script, 'elsewhere', 'day')).rejects.toThrow('当前项目')
    await expect(pinnedAttachment({ ...script, meta: { ...script.meta, scriptSizeBytes: 31 * 1024 ** 2 } }, 'pilot', 'day')).rejects.toThrow('分卷')
    for (const scriptUrl of ['', 'https://example.org/file', 'oxlyc-local://asset/pilot/../unknown']) {
      await expect(pinnedAttachment({ ...script, meta: { ...script.meta, scriptUrl } }, 'pilot', 'day')).rejects.toThrow('原件')
    }
  })
  it('uses the original image for a pet pin and does not infer a prompt from a caption', async () => {
    const file = await pinnedAttachment(node, 'pilot', 'day')
    expect(file).toMatchObject({ source, kind: 'image', url: image.url })
    expect(attachmentActions([file], node)).toEqual(['optimize', 'reverse'])
    expect(attachmentActions([], node)).toEqual(['optimize', 'reverse'])
    expect(attachmentActions([image])).toEqual(['reverse'])
    expect(attachmentActions([], { ...node, kind: 'asset' })).toEqual(['reverse'])
    expect(attachmentActions([], { ...node, prompt: '  ' })).toEqual(['reverse'])
    expect(attachmentActions([], { ...node, result: undefined })).toEqual(['optimize'])
    expect(expandAttachmentAction('optimize', [file], [node])).toContain(node.prompt)
    expect(expandAttachmentAction('reverse', [file], [node])).not.toContain(node.prompt)
    await expect(pinnedAttachment(node, 'other', 'day')).rejects.toThrow('当前项目')
  })
  it('keeps document actions away from synthetic node metadata and mixed media', () => {
    expect(attachmentActions([text])).toEqual(documentActions)
    expect(attachmentActions([], { ...node, kind: 'text', result: undefined })).toEqual(documentActions)
    expect(attachmentActions([text, image])).toEqual([])
    const synthetic = { ...text, fileName: 'video.md', source }
    expect(attachmentActions([synthetic], { ...node, kind: 'video', result: undefined })).toEqual([])
    expect(attachmentActions([{ ...text, fileName: 'package.zip' }])).toEqual([])
  })
  it('requires the original target, a single asset source, and an explicit storyboard Skill', () => {
    expect(() => expandAttachmentAction('optimize', [{ ...image, source }], [])).toThrow('节点')
    expect(() => expandAttachmentAction('optimize', [image], [node])).toThrow('节点')
    expect(() => expandAttachmentAction('assets', [text, text], [])).toThrow('一份剧本')
    expect(() => expandAttachmentAction('storyboard', [text], [])).toThrow('Skill')
    expect(expandAttachmentAction('assets', [text], [node])).toContain('attachmentId')
    expect(expandAttachmentAction('storyboard', [text], [], '剧集分镜')).toContain('剧集分镜')
  })
})
