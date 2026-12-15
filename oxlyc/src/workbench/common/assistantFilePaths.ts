import { c0Control } from '../../../electron/shared/textCharacters'
import { isAssistantDocumentPath, isAssistantImagePath } from '../../../electron/shared/assistantFiles'

type MarkdownNode = {
  type: string
  value?: string
  url?: string
  alt?: string
  identifier?: string
  children?: MarkdownNode[]
  position?: { start: { offset?: number }; end: { offset?: number } }
  data?: { hProperties?: Record<string, string> }
}

function projectImagePath(url: string): string | undefined {
  if (/^oxlyc-local:\/\/asset\//i.test(url)) return isAssistantImagePath(url) ? url : undefined
  // Markdown image destinations can also be plain project-relative filenames.
  const explicit = /^(?:file:|[a-z]:|[\\/]|\.{1,2}[\\/]|\.oxlyc[\\/])/i.test(url)
  if (!explicit && /^[a-z][\w+.-]*:/i.test(url)) return
  const path = localPath(explicit ? url : './' + url, true)
  return path && isAssistantImagePath(path) ? path : undefined
}

function localPath(input: string, markdownUrl = false): string | undefined {
  let path = input
  try {
    if (/^file:\/\//i.test(path)) {
      const url = new URL(path)
      if (url.hostname && url.hostname !== 'localhost') return
      path = decodeURIComponent(url.pathname).replace(/^\/([a-z]:\/)/i, '$1')
    } else if (markdownUrl && /%[0-9a-f]{2}/i.test(path)) {
      path = decodeURIComponent(path)
    }
  } catch {
    return
  }
  if (!/^(?:[a-z]:[\\/]|\/(?![\\/])|\.[\\/]|\.oxlyc[\\/])/i.test(path)) return
  if (c0Control.test(path) || /[<>|"*?]/.test(path) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(path)) return
  if (path.replace(/^[a-z]:/i, '').includes(':')) return
  return isAssistantDocumentPath(path) ? path : undefined
}

function fileLink(path: string): MarkdownNode {
  return {
    type: 'link',
    url: '#assistant-file',
    data: { hProperties: { 'data-assistant-path': path } },
    children: [{ type: 'text', value: path.split(/[\\/]/).at(-1)! }],
  }
}

// In unquoted prose, stop at a filename boundary so the following instruction stays text.
// Quoted Markdown destinations and inline code already delimit the entire path.
function pathsInText(text: string): Array<{ start: number; end: number; path: string }> {
  const starts = [...text.matchAll(/(?:^|[\s：:“‘"'（(【[，,；;])((?:file:\/\/|[a-z]:[\\/]|\/(?![\\/])|\.[\\/]|\.oxlyc[\\/]))/gi)]
    .map(match => match.index! + match[0].length - match[1].length)
  const found = []
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i]
    const candidate = text.slice(start, starts[i + 1]).split(/[\n\r\t<>|"“”‘’。，；！？]/, 1)[0]
    for (const suffix of candidate.matchAll(/\.[a-z0-9]+(?=$|[\s,;:!?'"）)】\]]|\.(?=$|\s))/gi)) {
      const end = suffix.index! + suffix[0].length
      const path = localPath(candidate.slice(0, end))
      if (path) {
        found.push({ start, end: start + end, path })
        break
      }
    }
  }
  return found
}

function textNodes(value: string, source?: string): MarkdownNode[] {
  // CommonMark drops a Windows separator before punctuation (for example "\\.oxlyc").
  // Recover it from the original span, while preserving the rendered surrounding prose.
  const raw = source || value
  const nodes: MarkdownNode[] = []
  let cursor = 0
  for (const match of pathsInText(raw)) {
    const original = raw.slice(match.start, match.end)
    const rendered = raw === value ? original : original.replace(/\\([!-/:-@[-`{-~])/g, '$1')
    const index = value.indexOf(rendered, cursor)
    if (index < 0) continue
    if (index > cursor) nodes.push({ type: 'text', value: value.slice(cursor, index) })
    nodes.push(fileLink(match.path))
    cursor = index + rendered.length
  }
  if (cursor < value.length) nodes.push({ type: 'text', value: value.slice(cursor) })
  return nodes
}

export function assistantFileRemarkPlugin() {
  return (tree: unknown, file?: { value?: unknown }) => {
    const source = typeof file?.value === 'string' ? file.value : ''
    const rawSource = (node: MarkdownNode) => {
      const start = node.position?.start.offset
      const end = node.position?.end.offset
      return start != null && end != null ? source.slice(start, end) : undefined
    }
    // mdast unescapes backslashes before punctuation. Preserve separators in authored drive paths.
    const destination = (node: MarkdownNode) => {
      const url = node.url || ''
      if (!/^[a-z]:/i.test(url)) return url
      const windows = [...(rawSource(node) || '').matchAll(/\](?:\(|:)\s*(?:<([a-z]:\\[^>]+)>|([a-z]:\\[^\s)]+))/gi)].at(-1)
      return windows?.[1] || windows?.[2] || url
    }
    const definitions = new Map<string, MarkdownNode>()
    const findDefinitions = (node: MarkdownNode) => {
      if (node.type === 'definition' && node.identifier && !definitions.has(node.identifier)) definitions.set(node.identifier, node)
      node.children?.forEach(findDefinitions)
    }
    findDefinitions(tree as MarkdownNode)
    const transform = (node: MarkdownNode, inLink = false): MarkdownNode[] => {
      const raw = rawSource(node)
      if (node.type === 'image' || node.type === 'imageReference') {
        const target = node.type === 'image' ? node : definitions.get(node.identifier || '')
        if (!target?.url) return [node]
        const path = projectImagePath(destination(target))
        if (!path) return [node]
        return [{ type: 'image', alt: node.alt, url: '#assistant-image', data: { hProperties: {
          'data-assistant-image': path, ...(inLink && { 'data-assistant-linked': 'true' }),
        } } }]
      }
      if (node.type === 'text' && node.value) return textNodes(node.value, raw)
      if (node.type === 'inlineCode' || node.type === 'link' || node.type === 'linkReference') {
        let path: string | undefined
        if (node.type === 'inlineCode') {
          path = localPath(node.value || '')
        } else if (node.url) {
          path = localPath(destination(node), true)
        }
        const hasImage = node.children?.some(child => child.type === 'image' || child.type === 'imageReference')
        if (hasImage && node.children) {
          const children = node.children.flatMap(child => child.type === 'image' || child.type === 'imageReference' ? transform(child, !path) : [child])
          if (path) return [...children, fileLink(path)]
          node.children = children
        }
        return [path ? fileLink(path) : node]
      }
      if (node.children && node.type !== 'code' && node.type !== 'html') {
        node.children = node.children.flatMap(child => transform(child))
      }
      return [node]
    }
    transform(tree as MarkdownNode)
  }
}
