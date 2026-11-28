/** Only results created by the local attachment reader can carry MCP media blocks. */
export type CanvasAttachmentContent = { type: 'text'; text: string } | { type: 'image'; mimeType: 'image/jpeg'; data: string }
export type CanvasAttachmentResult = { content: CanvasAttachmentContent[]; attachment: { id: string; fileName: string }; isError?: boolean }
const trustedResults = new WeakSet<object>()
export function canvasAttachmentResult(attachment: CanvasAttachmentResult['attachment'], content: CanvasAttachmentContent[], isError = false): CanvasAttachmentResult {
  const result: CanvasAttachmentResult = { attachment: { id: attachment.id, fileName: attachment.fileName }, content, ...(isError ? { isError: true } : {}) }
  trustedResults.add(result)
  return result
}
export function isCanvasAttachmentResult(value: unknown): value is CanvasAttachmentResult {
  return !!value && typeof value === 'object' && trustedResults.has(value)
}
