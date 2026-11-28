export const SELECTION_PROMPT_SAVE_REQUEST_EVENT = 'oxlyc:selection-prompt-save-request'

export type SelectionPromptSaveRequest = {
  nodeId: string
  text: string
}

export function requestSelectionPromptSave(request: SelectionPromptSaveRequest): void {
  window.dispatchEvent(new CustomEvent<SelectionPromptSaveRequest>(SELECTION_PROMPT_SAVE_REQUEST_EVENT, {
    detail: request,
  }))
}

