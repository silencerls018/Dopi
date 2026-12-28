import type { ProviderKind } from './providerKind'
import type { BlockingShotTarget, CanvasAssistantWire, CanvasQueuedMessage } from '../../electron/shared/canvasAssistantQueue'
import type { NativeCanvasMessageSkill } from '../../electron/shared/nativeCanvas'
import type { CanvasChatActivity, CanvasChatReference, CanvasChoiceReply } from '../../electron/shared/canvasChat'
import type { PersistedCanvasAttachment } from '../../electron/shared/canvasAttachments'

export type { ProviderKind }
export type { DesktopAdapterModeResult, DesktopProviderAdapterRun } from './onboardingBridgeTypes'
export type { ScreenshotHotkeyStatus } from './bridgeMedia'

/** 落盘的对话消息；已发送的项目附件保留，草稿和临时预览不落盘。 */
export type PersistedAiMessage = {
  id: string; role: string; content: string; createdAt?: number
  directorHandoff?: { taskId: string; delivery: 'task_note' | 'revision' }
  directorHandoffError?: string
  truncated?: boolean
  nativeSkill?: NativeCanvasMessageSkill
  canvasChoice?: CanvasChoiceReply
  canvasRequest?: import('../../electron/shared/canvasAssistantQueue').CanvasRequestTarget
  blockingShotTarget?: BlockingShotTarget
  retrySelectedNodeIds?: string[]
  attachments?: PersistedCanvasAttachment[]
  canvasActivity?: CanvasChatActivity[]
  canvasReferences?: CanvasChatReference[]
  status?: 'pending' | 'streaming' | 'done' | 'error' | 'cancelled'
}

/** 一条会话线程(v2 会话历史)。messages=该线程气泡;title=一句话摘要(首句兜底)。 */
export type PersistedThread = {
  id: string
  title: string
  createdAt: number
  updatedAt: number
  messages: PersistedAiMessage[]
  canvasQueue?: CanvasQueuedMessage[]
  canvasWires?: CanvasAssistantWire[]
  canvasUnread?: string[]
  doubaoAccountKey?: string
}
/** 一个面板(创作/画布)的会话列表 + 当前活动线程。 */
export type PersistedConversationArea = { activeId: string | null; threads: PersistedThread[] }
/** conversations.json v3:两个面板各一份会话列表。 */
export type PersistedConversationsV3 = {
  v: 3
  roles: Record<string, { creation: PersistedConversationArea; generation: PersistedConversationArea }>
  committedProposal?: unknown
}

/** 代理三态：跟随系统探测 / 只对 oxlyc 生效的自定义地址 / 强制直连。 */
export type DesktopProxyMode = 'system' | 'custom' | 'off'

/** 用户选了什么 × 实际生效什么。两者不一致时正是用户最需要看见的（如探到 SOCKS 但用不了）。 */
export type DesktopProxyStatus = {
  mode: DesktopProxyMode
  customUrl: string
  /** 实际生效的代理地址；直连时空串。 */
  activeUrl: string
  /** 探到但本版用不了（SOCKS 等）的人话详情；否则空串。 */
  unsupported: string
  source: 'env' | 'system' | 'custom' | ''
}

export type DesktopProxyProbeAttempt = { target: string; ok: boolean; ms: number; error: string }
/** ok = 上传链里**任一** host 可达（那就送得出图）；tried 逐项留痕，用来看「是不是已经断了一半」。 */
export type DesktopProxyProbe = {
  ok: boolean
  ms: number
  target: string
  error: string
  tried: DesktopProxyProbeAttempt[]
}

export type DesktopAssetDto = {
  id: string
  name: string
  userId: string
  projectId?: string | null
  createdAt: string
  updatedAt: string
  data: Record<string, unknown>
}

export type DesktopAssetFolder = {
  id: string
  label: string
  order: number
}

export type DesktopAssetFoldersState = {
  version: 1
  folders: DesktopAssetFolder[]
  /** 素材 renderUrl → folderId。 */
  assignments: Record<string, string>
}


/** 应用信息（功能需求1 查看版本号）。canAutoInstall：未签名 mac 无法就地装，走手动下载兜底（真相源在主进程）。 */
export type DesktopAppInfo = { version: string; platform: string; arch: string; canAutoInstall: boolean }

/** 主进程更新状态广播（功能需求2/3）。renderer 状态机纯 derive 自此事件。 */
export type DesktopUpdateEvent =
  | { type: 'checking' }
  | { type: 'up-to-date' }
  | { type: 'available'; version: string; notes: string }
  | { type: 'progress'; percent: number }
  | { type: 'downloaded'; version: string }
  | { type: 'error'; message: string }
