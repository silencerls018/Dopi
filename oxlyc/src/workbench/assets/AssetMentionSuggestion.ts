import { Extension } from '@tiptap/core'
import Suggestion, { exitSuggestion, SuggestionPluginKey } from '@tiptap/suggestion'
import { ReactRenderer } from '@tiptap/react'
import AssetMentionSuggestionList, { type MentionSuggestionItem, type MentionSuggestionListRef } from './AssetMentionSuggestionList'
import type { PromptMentionReference } from './promptMentions'
import { onOutsideAssetPicker, positionAssetPicker } from './assetPickerPlacement'

// 打 @ 唤起 suggestion(规范 §4 快捷路径)。候选由 getCandidates(query) 注入 —— 三组：
// 「当前参考」(已在 image_ref 槽里、与发送投影同一数组) / 「画布」已出图的节点 / 「素材库」。
// 后两组选中后**会先真的建立引用**(建边 / 落上传槽)再插 chip，由调用方的 onSelect 负责(见 mentionCandidates.ts)。
// query 现在**参与过滤**(候选多了、有名字可搜)，与旧版「打 @ 即全列」不同。
// 下拉用 ReactRenderer 渲染到 body(逃 composer overflow 裁剪)+ 向上翻转 + 视口 clamp(规范 §5 / 本会话遮挡教训)。

export const ASSET_MENTION_ALLOWED_PREFIXES: string[] | null = null

function keepMentionFocus(event: MouseEvent) {
  // Clicking a tab, tile or version must not move the insertion point. Native
  // controls, including their labels, still need their normal mouse behavior.
  if (event.button !== 0 || !(event.target instanceof Element)) return
  if (!event.target.closest('input, select, textarea, label, [contenteditable=true]')) event.preventDefault()
}

export function createAssetMentionSuggestion(options: {
  getCandidates: (query: string, insideAssetSection: boolean) => MentionSuggestionItem[]
  isEnabled?: () => boolean
  /**
   * 选中一条候选。返回该 chip 的**最终引用**（编号 + 档案措辞；建边/落槽后算出来的）；
   * 返回 null = 没插成（如能力校验没过）。
   */
  onSelect: (item: MentionSuggestionItem) => PromptMentionReference | null
}): Extension {
  return Extension.create({
    name: 'assetMentionSuggestion',
    addProseMirrorPlugins() {
      return [
        Suggestion({
          editor: this.editor,
          char: '@',
          // 提示词不是邮箱地址输入框：中文文字、英文、全角/半角标点后都允许直接 @ 素材。
          // Tiptap 默认只允许行首或半角空格后触发，正是此前“有时弹、有时不弹”的根因。
          allowedPrefixes: ASSET_MENTION_ALLOWED_PREFIXES,
          allowSpaces: false,
          startOfLine: false,
          allow: () => options.isEnabled?.() ?? true,
          // The mounted picker owns the live catalog, including late-arriving files.
          command: ({ editor, range, props }) => {
            const item = props as MentionSuggestionItem
            // Only replace the typed query after a reference has been accepted.
            const reference = options.onSelect(item)
            if (!reference) { exitSuggestion(editor.view); editor.commands.focus(); return }
            const chain = editor.chain().focus().deleteRange(range)
            chain.insertAssetMention(item.url, reference.index, reference.kind, reference.label).run()
          },
          render: () => {
            let renderer: ReactRenderer<MentionSuggestionListRef> | null = null
            let clientRect: (() => DOMRect | null) | null | undefined
            let placement: ReturnType<typeof positionAssetPicker> | undefined
            let cleanup: (() => void) | undefined
            const close = () => {
              cleanup?.()
              cleanup = undefined
              placement = undefined
              clientRect = undefined
              renderer?.destroy()
              renderer = null
            }
            return {
              onStart: (props) => {
                close()
                const { editor } = props
                if (editor.isDestroyed || !SuggestionPluginKey.getState(editor.state)?.active) return
                renderer = new ReactRenderer(AssetMentionSuggestionList, { props: { ...props, search: options.getCandidates }, editor: props.editor })
                const el = document.createElement('div')
                // The expanded prompt's capture listener yields Escape to this
                // layer first, including when focus is in a picker control.
                el.dataset.assetPickerPopover = 'mention'
                document.body.appendChild(el)
                el.appendChild(renderer.element)
                clientRect = props.clientRect
                const tracker = positionAssetPicker(el, editor.view.dom, () => editor.isDestroyed
                  ? null : clientRect?.() ?? editor.view.coordsAtPos(editor.state.selection.from))
                placement = tracker
                const dismiss = () => { if (!editor.isDestroyed) exitSuggestion(editor.view) }
                const stop = onOutsideAssetPicker(el, dismiss)
                el.addEventListener('mousedown', keepMentionFocus)
                // A picker search field (or the body after closing the full asset
                // browser) does not send keys to ProseMirror.
                const onKey = (event: KeyboardEvent) => {
                  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return
                  if (event.target !== document.body && !(event.target instanceof Node && el.contains(event.target))) return
                  event.preventDefault()
                  event.stopPropagation()
                  dismiss()
                  if (!editor.isDestroyed) editor.commands.focus()
                }
                document.addEventListener('keydown', onKey)
                cleanup = () => {
                  document.removeEventListener('keydown', onKey)
                  tracker.destroy()
                  stop()
                  el.remove()
                }
              },
              onUpdate: (props) => {
                clientRect = props.clientRect
                renderer?.updateProps(props)
                placement?.schedule()
              },
              onKeyDown: (props) => {
                if (props.event.key === 'Escape') return true // Suggestion dispatches its own exit.
                return renderer?.ref?.onKeyDown({ event: props.event }) ?? false
              },
              onExit: close,
            }
          },
        }),
      ]
    },
  })
}
