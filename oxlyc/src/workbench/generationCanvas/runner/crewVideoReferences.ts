import { CREW_COMPACT_PARTS } from '../../../../electron/shared/crewPromptPresentation'
import { decodePromptMentionUrl, parseDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { parseSwsPromptLayout } from '../../../../electron/kanban/swsPromptLayout'

/** Required shot bindings must be validated, never offered as disposable inline mentions. */
export function* crewVideoReferenceDeclarations(prompt: string, meta: Record<string, unknown>) {
  if (!meta.crewKey || typeof meta.crewItemId !== 'string' || !meta.crewItemId.startsWith('unit:') || !prompt.includes('@[asset:')) return
  const text = prompt.replace(/\r\n/g, '\n')
  const lines = text.split('\n')
  const start = lines.indexOf(CREW_COMPACT_PARTS[1])
  const rule = lines.findIndex((line, i) => i > start && line.startsWith('- 声音规则：'))
  const section = start >= 0 && rule > start ? lines.slice(start + 1, rule).join('\n') : parseSwsPromptLayout(text)?.references.body
  if (!section) return
  const requests = Array.isArray(meta.crewReferenceRequests) ? meta.crewReferenceRequests : []
  const declaredFirst = /^\s*- 首帧素材：(.+)（已绑定）$/mu.exec(text)?.[1]
  for (const row of section.matchAll(/^- @\[asset:([^\]\r\n]+)\](?: ([^：:\r\n]+))?[：:]/gmu)) {
    const url = decodePromptMentionUrl(row[1]), name = row[2]?.trim()
    // The project card resolver checks these after resolving the card to its published file.
    if (parseDramaCardReference(url)) continue
    const mode = name ? requests.find(request => request?.name === name)?.mode : undefined
    yield { url, name, mode: name && declaredFirst === name ? 'first_frame' : mode }
  }
}

/** Validate the bound pictures declared in the editable list against the active model's actual slots. */
export function checkCrewVideoReferences(prompt: string, meta: Record<string, unknown>, images: readonly string[],
  firstFrame: string, lastFrame: string): void {
  for (const { url, name, mode } of crewVideoReferenceDeclarations(prompt, meta)) {
    if (mode === 'first_frame') {
      if (url !== firstFrame) throw new Error(`「${name}」在本段被指定为首帧，请检查当前模型的首帧槽和连线。`)
    } else if (mode === 'last_frame') {
      if (url !== lastFrame) throw new Error(`「${name}」在本段被指定为尾帧，请检查当前模型的尾帧槽和连线。`)
    } else if (!images.includes(url) && url !== firstFrame && url !== lastFrame) {
      throw new Error(`「${name || '已绑定图片'}」未进入当前模型的参考槽。请核对图片连线、槽位数量和模型模式。`)
    }
  }
}
