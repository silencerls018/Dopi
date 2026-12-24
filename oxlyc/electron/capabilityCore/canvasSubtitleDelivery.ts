import fs from 'node:fs/promises'
import { readPlainScriptText } from '../files/scriptMarkup'
import { resolveCanvasAttachmentFile } from './canvasAttachmentReader'
import { listCanvasScriptAttachments, resolveCanvasAssistantAttachment } from './canvasAssistantScope'
import type { CanvasFileInput } from '../shared/canvasFileTool'
import { parseCanvasSrt as cues } from './canvasFileDelivery'
import { CANVAS_ATTACHMENT_FILE_MAX_BYTES } from '../shared/canvasAttachments'

/** Corrections address the original order, even with duplicate or discontinuous subtitle numbers. */
export function reviseSrt(source: string, input: Pick<CanvasFileInput, 'content' | 'edits'>) {
  const original = cues(source)
  if (input.content !== undefined) {
    let i = 0
    for (const cue of cues(input.content)) {
      while (i < original.length && original[i].key !== cue.key) i++
      if (i++ >= original.length) throw new Error('字幕时间码与原文件不符。请改用 edits 按原顺序修改或删除台词。')
    }
    return input.content
  }
  const changed = new Map<number, string>()
  for (const { cue, text } of input.edits ?? []) {
    if (!Number.isInteger(cue) || cue < 1 || cue > original.length || changed.has(cue))
      throw new Error('字幕位置重复或越界。请使用原文件从 1 开始的条目位置。')
    const lines = text.replace(/\r\n?/gu, '\n').trim()
    if (/\n[ \t]*\n/u.test(lines) || lines.includes('-->')) throw new Error('edits.text 只接受单条字幕正文，不含时间码或空白分段。')
    changed.set(cue, lines)
  }
  const output: string[] = []
  original.forEach(({ time, text }, i) => {
    const value = changed.get(i + 1) ?? text
    if (value) output.push([output.length + 1, time, value].join('\n'))
  })
  if (!output.length) throw new Error('无法交付空字幕。请核对删除范围。')
  const result = output.join('\n\n') + '\n'
  return source.includes('\r\n') ? result.replaceAll('\n', '\r\n') : result
}

export async function canvasFileContent(params: Record<string, unknown>, input: CanvasFileInput) {
  if (!/\.srt$/iu.test(input.fileName)) {
    if (input.sourceAttachmentId || input.edits) throw new Error('逐条修改仅适用于 SRT，请提供完整文件正文。')
    return input.content!
  }
  const sources = (scope: 'current' | 'prior') => listCanvasScriptAttachments(params, scope).filter(item => /\.srt$/iu.test(item.title))
  const current = sources('current')
  const available = current.length ? current : sources('prior')
  if (!available.length && input.content !== undefined && !input.sourceAttachmentId) return input.content
  const id = input.sourceAttachmentId ?? (available.length === 1 ? available[0].attachmentId : undefined)
  if (!id || !available.some(a => a.attachmentId === id)) throw new Error('请从本轮可读字幕中选择一份 SRT 的 sourceAttachmentId。')
  const { attachment, signal } = resolveCanvasAssistantAttachment({ ...params, attachmentId: id }, 'read')
  const file = await resolveCanvasAttachmentFile(attachment, String(params.projectId))
  if ((await fs.stat(file)).size > CANVAS_ATTACHMENT_FILE_MAX_BYTES) throw new Error('原字幕过大，请分段处理。')
  const raw = await fs.readFile(file, { signal })
  return reviseSrt(readPlainScriptText(raw), input)
}
