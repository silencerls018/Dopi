type MarkdownNode = {
  type: string
  value?: string
  lang?: string
  children?: MarkdownNode[]
}

// Older replies often put a prompt label and a single paragraph before the
// explanation. Only promote explicitly labelled text, never a whole reply.
const label = /^(?:(?:正向|负向|负面|英文|中文|绘图|图片|视频|生图)?提示词|(?:(?:negative|positive|image|video)\s+)?prompt)(?:\s*#?\d+)?/iu
const titleSuffix = /^(?:[：:]|[—–\-｜|·]\s*.+)?$/u

function plainText(node: MarkdownNode): string | undefined {
  if (node.type === 'text' || node.type === 'inlineCode') return node.value
  if (node.type === 'break') return '\n'
  if (!node.children || !['paragraph', 'heading', 'strong', 'emphasis'].includes(node.type)) return
  const parts = node.children.map(plainText)
  // Leave links, image previews and other interactive content to their renderers.
  if (!parts.includes(undefined)) return parts.join('')
}

function promptBlock(value: string): MarkdownNode {
  return { type: 'code', lang: 'prompt', value }
}

export function canvasPromptRemarkPlugin() {
  return (tree: unknown) => {
    const root = tree as MarkdownNode
    if (!root.children) return
    let followsTitle = false
    root.children = root.children.flatMap(node => {
      const expectPrompt = followsTitle
      followsTitle = false
      if (node.type === 'code' && node.lang?.toLowerCase() === 'prompt') node.lang = 'prompt'
      if (node.type !== 'paragraph' && node.type !== 'heading') return [node]
      const text = plainText(node)?.trim()
      if (!text) return [node]
      const prefix = label.exec(text)?.[0]
      if (!prefix) return expectPrompt && node.type === 'paragraph' ? [promptBlock(text)] : [node]

      const firstLine = text.split(/\r?\n/, 1)[0]
      const suffix = firstLine.slice(prefix.length).trim()
      const standalone = titleSuffix.test(suffix)
      if (!standalone && !/^[：:]/u.test(suffix)) return [node]
      const title = standalone ? firstLine : prefix + suffix[0]
      const body = standalone ? text.slice(firstLine.length).trim() : text.slice(text.indexOf(suffix[0]) + 1).trim()
      if (!body) {
        followsTitle = true
        return [node]
      }
      return [{ ...node, children: [{ type: 'text', value: title }] }, promptBlock(body)]
    })
  }
}
