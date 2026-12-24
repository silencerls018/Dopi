import { outfitSlot, showOutfitSlot } from '../../../electron/shared/drama/outfitSlot'

/** Only a chosen suggestion inserts an instruction. Manual input stays verbatim. */
export function fillOutfitSlot(text: string, choice: string) {
  return showOutfitSlot(text).replace(outfitSlot, () => choice)
}

/** Only prefill an untouched field. An intentionally empty draft stays empty. */
export function outfitEditorText(text: string, missing: boolean, edited: boolean) {
  if (!missing || edited) return text
  return text.trim() ? showOutfitSlot(text) : outfitSlot
}

/** Use the textarea's own delete operation so the cursor and undo history stay native. */
export function selectOutfitForDeletion(field: HTMLTextAreaElement, key: string) {
  if (key !== 'Backspace' && key !== 'Delete') return
  const { value, selectionStart: from, selectionEnd: to } = field
  const start = value.indexOf(outfitSlot)
  const end = start + outfitSlot.length
  if (start < 0) return
  const left = from === to && key === 'Backspace' ? from - 1 : from
  const right = from === to && key === 'Delete' ? to + 1 : to
  if (left >= end || right <= start) return
  const before = value.slice(0, start).endsWith('换上') ? start - 2 : start
  const after = /[，。]/u.test(value.charAt(end)) ? end + 1 : end
  field.setSelectionRange(Math.min(from, before), Math.max(to, after))
}
