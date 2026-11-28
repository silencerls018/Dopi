import { Decoration, type DecorationAttrs } from '@tiptap/pm/view'

/** Public presentation metadata lets static previews reuse editor decorations
 * without creating EditorViews or depending on ProseMirror's private types. */
export type PromptDisplayDecoration = { kind: 'block' | 'inline' | 'widget'; attrs: DecorationAttrs }

export function promptBlockDecoration(from: number, to: number, attrs: DecorationAttrs): Decoration {
  return Decoration.node(from, to, attrs, { promptDisplay: { kind: 'block', attrs } satisfies PromptDisplayDecoration })
}

export function promptInlineDecoration(from: number, to: number, attrs: DecorationAttrs): Decoration {
  return Decoration.inline(from, to, attrs, { promptDisplay: { kind: 'inline', attrs } satisfies PromptDisplayDecoration })
}
