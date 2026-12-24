import type { CreationAgentResult, CreationCanvasQuery } from '../../shared/creationAgent'

export const creationIpc = {
  run: 'oxlyc:creation-agent:run',
  cancel: 'oxlyc:creation-agent:cancel',
  event: (id: string) => 'oxlyc:creation-agent:event:' + id,
  reply: (nonce: string) => 'oxlyc:creation-agent:reply:' + nonce,
}

export type CreationAgentEvent =
  | { kind: 'delta'; text: string }
  | { kind: 'activity'; activity: 'reading' | 'proposing' }
  | { kind: 'canvas'; nonce: string; query: CreationCanvasQuery }
  | { kind: 'scene'; nonce: string; code: string }

export type CreationAgentResponse = { ok: true; result: CreationAgentResult } | { ok: false; message: string }
export type CreationCapabilities = { canvas: boolean; scene: boolean }
