import { shotDiagramSectionTitle, videoImageReferenceRange } from './assetReferenceName'

const sourceLabel = /^(?:(?:本|当前)(?:视频节点|节点|镜头|镜段|镜|组|片段|段)(?:对应的?|的)?)?(?:剧本原文(?:片段|节选)?|原始剧本|原剧本|剧本(?:片段|摘录)|原文(?:片段|摘录|节选)?|script excerpt|original script)$/iu
const sceneScope = /整场|全场|全剧|全集|全篇|全文|本场完整|背景参考|上下文|whole scene|full (?:scene|script)/iu
const contextLabel = /^(?:(?:整场|全场|全剧|全集|全篇|本场完整)(?:戏的?|的)?(?:原始?)?(?:剧本(?:全文|原文)?|原文|背景|参考)|剧本全文|上下文|背景参考|剧情背景|剧情概述|whole scene|full (?:scene|script))$/iu
const guidanceLabel = /^(?:影片风格|视觉风格|素材引用|场景与动作连续性|固定文字|剪辑方式|分镜要求|镜头要求|机位|运镜|机位与运镜|声音要求|声音设计|负面提示词|制作备注|备注|Style|Camera|BGM\s*&\s*SOUND|Audio|Sound)$/iu
const actionLabel = /^(?:本组镜头|本镜(?:头)?(?:动作|画面|说明)|本节点动作|镜头说明|镜头描述|镜头运动|镜头提示词|视频提示词)$/iu

type Section = 'script' | 'action' | 'context'

function readHeading(line: string): { section: Section; body: string } | undefined {
  const field = line.trim().replace(/^#{1,6}[ \t]+|^(?:[-+*]|\d+[.)、])[ \t]+/u, '')
  // A standalone diagram subsection can follow the script directly in a custom template.
  if (field === shotDiagramSectionTitle || videoImageReferenceRange(line)) return { section: 'context', body: '' }
  // A field can be bracketed, bold or followed by a colon. Treat surrounding Markdown
  // as presentation without stripping any formatting from the body of the script.
  const bracket = /^(?:\*\*|__)?(?:\[([^\]]{1,80})\]|【([^】]{1,80})】)(?:\*\*|__)?\s*[:：]?\s*(.*)$/u.exec(field)
  const label = bracket ? bracket[1] || bracket[2] : field.split(/[:：]/u, 1)[0]
  if (label.length > 80) return
  const title = label.replace(/\*\*|__/gu, '').trim().replace(/[:：]$/u, '').trim()
  const name = title.replace(/[（(][^）)]*[）)]\s*$/u, '').trim()
  const source = sourceLabel.test(name)
  if (contextLabel.test(name) || guidanceLabel.test(name) || (source && sceneScope.test(title))) return { section: 'context', body: '' }
  if (!source && !actionLabel.test(name)) return
  const body = bracket ? bracket[3] : field.slice(label.length).replace(/^[:：](?:\*\*|__)?\s*/u, '')
  if (source && /^[（(][^）)]*(?:整场|全场|全剧|全集|上下文|背景参考)[^）)]*[）)]/u.test(body)) return { section: 'context', body: '' }
  return { section: source ? 'script' : 'action', body }
}

function readSectionText(prompt: string, wanted: Section): string {
  const lines: string[] = []
  let section: Section = 'action' // An unstructured node prompt is its own description.
  let fence = ''
  for (const line of prompt.split(/\r?\n/u)) {
    const delimiter = /^\s*(\x60{3,}|~{3,})(?:[a-z0-9_-]+)?\s*$/iu.exec(line)
    if (delimiter) {
      if (fence && delimiter[1].startsWith(fence)) { section = 'context'; fence = '' }
      else if (!fence) fence = delimiter[1]
      continue
    }
    const heading = readHeading(line)
    if (heading) {
      section = heading.section
      if (section === wanted && heading.body.trim()) lines.push(heading.body)
    } else if (section === wanted) lines.push(line)
  }
  return lines.join('\n').trim()
}

/** Read the node's own script sections in order. Scene headings and screenplay cues inside the excerpt are part of the script. */
export function readBlockingNodeExcerpt(prompt: string): string {
  if (!/原文|剧本|script/iu.test(prompt)) return ''
  return readSectionText(prompt, 'script')
}

/** Unlabelled node text and explicitly shot-specific descriptions; excludes all script, asset and guidance fields. */
export function blockingNodeActionText(prompt: string): string {
  return readSectionText(prompt, 'action')
}
