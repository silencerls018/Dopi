/**
 * 点击侧栏栏目只负责换内容，不得把“自动隐藏”偷偷改成“固定展开”。
 * 唯一例外：固定展开时再次点击当前栏目，沿用原交互将其收回自动隐藏状态。
 */
export function collapsedAfterRailSelection(collapsed: boolean, selectingActiveTab: boolean): boolean {
  return collapsed || selectingActiveTab
}

/** 原生输入法候选窗可能制造假的 pointerleave；输入尚未结束时不得收回侧栏。 */
export function shouldDeferSidebarAutoHide(input: {
  pointerInside: boolean
  composing: boolean
  editableFocused: boolean
}): boolean {
  return input.pointerInside || input.composing || input.editableFocused
}
