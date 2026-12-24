/** Creation chat is project-scoped. A turn can return an unapplied canvas preview only. */
export const creationCanvasLimits = { actions: 12, title: 120, prompt: 12000, id: 200, ref: 64 } as const
export const creationCanvasRef = /^[a-zA-Z0-9_-]{1,64}$/u

export type CreationCanvasQuery = {
  kind: 'summary' | 'nodes'
  nodeIds?: string[]
  search?: string
}

export type CreationCanvasSnapshot = {
  canvasId: string
  canvasName: string
  nodeCount: number
  edgeCount: number
  selectedNodeIds: string[]
  nodes?: {
    id: string
    kind: string
    title: string
    prompt?: string
    shotIndex?: number
    locked?: boolean
    status?: string
  }[]
  edges?: { source: string; target: string }[]
}

export type CreationCanvasAction =
  | { type: 'create'; kind: 'text' | 'image' | 'video'; title: string; prompt: string; ref?: string }
  | { type: 'update'; nodeId: string; prompt: string }
  | { type: 'connect'; source: string; target: string }
  | { type: 'focus'; nodeId: string }

export type CreationCanvasProposal = { canvasId: string; actions: CreationCanvasAction[] }

export type CreationAgentRequest = {
  requestId: string
  projectId: string
  canvasId: string
  vendorKey: string
  modelKey: string
  message: string
  history?: { role: 'user' | 'assistant'; content: string }[]
  reference?: { label: string; text: string }
  language?: string
}

export type CreationAgentResult = { text: string; proposal?: CreationCanvasProposal }

export type CreationAgentHandlers = {
  onDelta?: (text: string) => void
  onActivity?: (kind: 'reading' | 'proposing') => void
  queryCanvas?: (query: CreationCanvasQuery) => Promise<CreationCanvasSnapshot>
  readScene?: (code: string) => Promise<{ label: string; text: string }>
}

export type CreationAgentBridge = {
  run: (request: CreationAgentRequest, handlers?: CreationAgentHandlers) => Promise<CreationAgentResult>
  cancel: (requestId: string) => Promise<void>
}

// A quoted or reported example does not grant access to the project.
export const reported = /^(?:[「『“"]|比如|例如|示例|举例|假设|假如|如果|(?:帮我|请)?(?:转述|复述|解释|翻译)|(?:我|你|他|她|用户)(?:曾经?|刚才)?说|for example|what if)|这句话(?:是|怎么|的|什么)/iu
