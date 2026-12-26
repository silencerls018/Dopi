export type PromptReceipt = { assetId: string; fingerprint: string }

/** Persist identifiers only. Recheck the exact text against the current project's copy before quoting it. */
export function promptReceiptInput(projectId: string, assetId: string, prompt: string, editPrompt?: string) {
  return [projectId, assetId, prompt, editPrompt || '']
}

export function readPromptReceipts(input: unknown): PromptReceipt[] | undefined {
  if (!Array.isArray(input) || !input.length || input.length > 500) return
  const receipts: PromptReceipt[] = []
  for (const item of input) {
    if (!item || typeof item !== 'object' || typeof item.assetId !== 'string' || !item.assetId.trim() ||
        item.assetId.length > 2048 || typeof item.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(item.fingerprint)) return
    receipts.push({ assetId: item.assetId, fingerprint: item.fingerprint })
  }
  return receipts
}
