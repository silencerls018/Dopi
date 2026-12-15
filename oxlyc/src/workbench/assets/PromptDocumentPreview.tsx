import React from 'react'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import type { Decoration, DecorationAttrs } from '@tiptap/pm/view'
import { promptToContent } from './promptEditorContent'
import type { PromptMentionReference } from './promptMentions'
import { AssetMentionDisplay } from './AssetMentionChip'
import { createVideoPromptHeadingHighlightPlugin, videoPromptHeadingHighlightPluginKey } from '../common/videoPromptHeadingHighlight'
import { createPromptTextColorHighlightPlugin, promptTextColorHighlightPluginKey } from '../common/promptTextColorHighlight'
import { useVideoPromptSectionRules } from '../common/videoPromptSectionPreference'
import { usePromptTextColorRules } from '../common/promptTextColorPreference'
import type { PromptDisplayDecoration } from '../common/promptDisplayDecoration'

// The prompt serialization has only paragraphs, text and reference atoms. A
// document state runs the same presentation plugins, without an editor/view,
// input handlers, suggestions, history, or per-node editor subscriptions.
const schema = new Schema({ nodes: {
  doc: { content: 'paragraph+' },
  paragraph: { content: 'inline*', group: 'block' },
  text: { group: 'inline' },
  assetMention: { inline: true, group: 'inline', atom: true, attrs: {
    url: { default: '' }, index: { default: null }, kind: { default: 'image' },
  } },
} })

function display(decoration: Decoration): PromptDisplayDecoration | undefined {
  return decoration.spec.promptDisplay
}

function attributes(decorations: Decoration[]): React.HTMLAttributes<HTMLElement> {
  const merged: DecorationAttrs = {}
  for (const decoration of decorations) for (const [key, value] of Object.entries(display(decoration)?.attrs ?? {})) {
    merged[key] = key === 'class' || key === 'style' ? [merged[key], value].filter(Boolean).join(key === 'style' ? ';' : ' ') : value
  }
  const { class: className, style: css, ...rest } = merged
  const style: Record<string, string> = {}
  for (const declaration of (css || '').split(';')) {
    const colon = declaration.indexOf(':')
    if (colon < 0) continue
    const property = declaration.slice(0, colon).trim()
    const key = property.startsWith('--') ? property : property.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase())
    style[key] = declaration.slice(colon + 1).trim()
  }
  return { ...rest, className, style }
}

export default function PromptDocumentPreview({ value, references, placeholder }: {
  value: string; references: PromptMentionReference[]; placeholder: string
}): JSX.Element {
  const sectionRules = useVideoPromptSectionRules()
  const compactRules = useVideoPromptSectionRules('compact')
  const colorRules = usePromptTextColorRules()
  const state = React.useMemo(() => EditorState.create({
    doc: schema.nodeFromJSON(promptToContent(value, references)),
    plugins: [createVideoPromptHeadingHighlightPlugin(), createPromptTextColorHighlightPlugin('generation')],
  // Shared plugins read the current rules internally; these snapshots invalidate the static view.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [value, references, sectionRules, compactRules, colorRules])
  const heading = videoPromptHeadingHighlightPluginKey.getState(state)
  const decorations = [...(heading?.decorations.find() ?? []), ...(promptTextColorHighlightPluginKey.getState(state)?.find() ?? [])]
  const paragraphs: React.ReactNode[] = []
  state.doc.forEach((paragraph, position) => {
    const local = decorations.filter(item => item.from >= position && item.to <= position + paragraph.nodeSize)
    const blocks = local.filter(item => display(item)?.kind === 'block' && item.from === position)
    const inline = local.filter(item => display(item)?.kind === 'inline')
    const contents: React.ReactNode[] = local.filter(item => display(item)?.kind === 'widget').map(item =>
      <span key={`fold-${item.from}`} {...attributes([item])} aria-hidden="true" />)
    paragraph.forEach((child, offset) => {
      const start = position + 1 + offset
      const end = start + child.nodeSize
      if (child.type.name === 'assetMention') {
        contents.push(<span key={start} {...attributes(inline.filter(item => item.from <= start && item.to >= end))}>
          <AssetMentionDisplay url={child.attrs.url} index={Number(child.attrs.index)} kind={child.attrs.kind}
            label={typeof child.attrs.label === 'string' ? child.attrs.label : undefined} />
        </span>)
      } else if (child.isText) {
        const boundaries = [...new Set([start, end, ...inline.flatMap(item => [item.from, item.to]).filter(at => at > start && at < end)])].sort((a, b) => a - b)
        for (let index = 0; index < boundaries.length - 1; index++) {
          const from = boundaries[index], to = boundaries[index + 1]
          contents.push(<span key={from} {...attributes(inline.filter(item => item.from <= from && item.to >= to))}>{child.text!.slice(from - start, to - start)}</span>)
        }
      }
    })
    paragraphs.push(<p key={position} {...attributes(blocks)}>{contents.length ? contents : <br />}</p>)
  })
  return <div className="prompt-document-preview" data-video-prompt-document={heading?.sections.length ? 'true' : undefined}>
    {value ? paragraphs : <span className="node-inline-composer__placeholder">{placeholder}</span>}
  </div>
}
