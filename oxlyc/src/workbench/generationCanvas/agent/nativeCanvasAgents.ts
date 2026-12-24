import { getDesktopBridge } from '../../../desktop/bridge'
import { supportsDoubaoDesktop } from '../../../../electron/shared/canvasClientSetup'
import codexLogo from '../../../assets/account-login/codex.svg'
import workbuddyLogo from '../../../assets/account-login/workbuddy.png'
import qoderLogo from '../../../assets/account-login/qoder.svg'
import doubaoLogo from '../../../assets/vendor-logos/doubao.png'
import antigravityLogo from '../../../assets/account-login/antigravity.svg'
import geminiLogo from '../../../assets/account-login/gemini.svg'
import traeLogo from '../../../assets/account-login/trae.svg'
import minimaxLogo from '../../../assets/account-login/minimax.svg'
import zcodeLogo from '../../../assets/account-login/zcode.png'
import type { NativeCanvasAgent } from './nativeCanvasClient'
import { NATIVE_CANVAS_AGENT_NAMES } from '../../../../electron/shared/nativeCanvas'

export const nativeCanvasAgentNames: Record<NativeCanvasAgent, string> = NATIVE_CANVAS_AGENT_NAMES
export const nativeCanvasAgentChoices = [
  { id: 'codex', name: 'Codex', logo: codexLogo, supported: true },
  { id: 'workbuddy', name: 'WorkBuddy', logo: workbuddyLogo, supported: true },
  { id: 'qoder', name: 'Qoder', logo: qoderLogo, supported: true },
  { id: 'gemini', name: 'Gemini', logo: antigravityLogo, supported: true, source: 'Antigravity' },
  { id: 'doubao', name: '豆包', logo: doubaoLogo, get supported() { return supportsDoubaoDesktop(getDesktopBridge()?.platform) } },
  { id: 'doubaocli', name: NATIVE_CANVAS_AGENT_NAMES.doubaocli, logo: doubaoLogo, supported: true },
  { id: 'traedesktop', name: 'TRAE CN', logo: traeLogo, supported: true, source: '个人桌面' },
  { id: 'trae', name: 'TRAE', logo: traeLogo, supported: true, source: '企业 CLI' },
  { id: 'minimax', name: 'MiniMax Code', logo: minimaxLogo, supported: true, source: '官方 CLI' },
  { id: 'zcode', name: NATIVE_CANVAS_AGENT_NAMES.zcode, logo: zcodeLogo, supported: true, source: '桌面版' },
] as const

// Chat identifies the agent. Account setup identifies the sign-in client.
export const canvasChatAgents = nativeCanvasAgentChoices.map(choice =>
  choice.id === 'gemini' ? { ...choice, logo: geminiLogo } : choice)
