import { canvasScriptLimit, canvasScriptRequest, scriptReadNotice, type CanvasScriptReceipt,
  type CanvasScriptReference } from '../../../../electron/shared/canvasScriptReference'
import type { CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { extractWorkbenchDocumentText } from '../../creation/creationAiModes'
import { deliveryFingerprint } from '../../creation/directorDeliveryRevision'
import { normalizeSceneCode } from '../../creation/scriptOutline'
import { parseDocumentScenes } from '../../creation/scriptStructure'
import type { WorkbenchDocument } from '../../workbenchTypes'

function locate(doc: WorkbenchDocument, code: string) {
  const text = extractWorkbenchDocumentText(doc).replace(/\r\n?/gu, '\n')
  if (!text) return
  const scenes = parseDocumentScenes(doc, text)
  if (!scenes.length) return
  const matches = scenes.filter(scene => {
    const key = normalizeSceneCode(scene.code)
    return key === code || (!code.includes('-') && key.endsWith('-' + code))
  })
  if (matches.length !== 1) return { error: matches.length ? 'ambiguous' as const : 'missing' as const }
  const scene = matches[0]
  const lines = text.split('\n')
  if (scene.startLine < 0 || scene.endLine < scene.startLine || scene.endLine >= lines.length)
    return { error: 'missing' as const }
  const body = lines.slice(scene.startLine, scene.endLine + 1).join('\n').trim()
  if (!body) return { error: 'missing' as const }
  if (body.length > canvasScriptLimit) return { error: 'long' as const }
  return { scene, body, version: deliveryFingerprint(body) }
}

type Result = {
  sceneReference: CanvasScriptReference
  notice: CanvasChatActivity
} | { error: 'missing' | 'ambiguous' | 'multiple' | 'long' | 'unavailable'; code: string }

/** Called at actual submission, including retry and queue drain. No script lookup for general chat. */
export function readCanvasScriptScene(message: string, projectId: string, document: () => WorkbenchDocument | undefined): Result | undefined {
  const request = canvasScriptRequest(message)
  if (!request) return
  const { code } = request
  const doc = document()
  if (!doc) return { error: 'unavailable', code }
  if (!code) {
    // Existing projects can still use a script attachment or an asset-library script.
    if (request.explicit || extractWorkbenchDocumentText(doc)) return { error: 'multiple', code }
    return
  }
  const source = locate(doc, code)
  if (!source) return request.explicit ? { error: 'missing', code } : undefined
  if (source.error) return { error: source.error, code }
  const { scene, body, version } = source
  const title = scene.title.trim()
  // Keep the passage itself out of conversation receipts, including a virtual scene's opening line.
  const label = scene.virtual || scene.inferred || !title ? scene.code
    : (title.startsWith(scene.code) ? title : scene.code + ' · ' + title).slice(0, 90)
  return {
    sceneReference: { projectId, code, text: body },
    notice: {
      id: crypto.randomUUID(), toolName: scriptReadNotice, kind: 'notice', status: 'done',
      label: label || code, scriptReceipt: { projectId, code: normalizeSceneCode(scene.code), version },
    },
  }
}

export function resolveScriptReceipt(receipt: CanvasScriptReceipt, projectId: string, doc: WorkbenchDocument) {
  if (receipt.projectId !== projectId) return
  const source = locate(doc, receipt.code)
  if (source?.version === receipt.version) return source.scene
}
