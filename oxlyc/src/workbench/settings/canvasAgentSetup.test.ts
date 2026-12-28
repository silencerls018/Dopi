import { describe, expect, it } from 'vitest'
import { NATIVE_CANVAS_AGENTS } from '../../../electron/shared/nativeCanvas'
import { TRAE_CN_DESKTOP_VERSIONS } from '../../../electron/shared/canvasClientSetup'
import { enModelConnections, zhModelConnections } from '../../i18n/locales/modelConnections'
import { canvasAgentConnectionState, canvasAgentSetup } from './canvasAgentSetup'

describe('canvas agent connection evidence', () => {
  it('lists every supported TRAE CN release in setup and update guidance', () => {
    for (const { canvasAgents } of [zhModelConnections, enModelConnections]) {
      for (const version of TRAE_CN_DESKTOP_VERSIONS) {
        expect(canvasAgents.instructions.traedesktop).toContain(version)
        expect(canvasAgents.manualUpdates.traedesktop).toContain(version)
      }
    }
  })
  it('keeps every native canvas provider and only official setup links', () => {
    expect(Object.keys(canvasAgentSetup).sort()).toEqual([...NATIVE_CANVAS_AGENTS].sort())
    for (const setup of Object.values(canvasAgentSetup)) expect(new URL(setup.docsUrl).protocol).toBe('https:')
    expect(canvasAgentSetup.gemini.media).toBe('antigravity')
    expect(canvasAgentSetup.workbuddy.docsUrl).toContain('codebuddy.cn')
    expect(canvasAgentSetup.minimax.login).toBe(true)
    expect(canvasAgentSetup.trae.login).toBe(true)
    expect(canvasAgentSetup.traedesktop.login).toBe(true)
    expect(canvasAgentSetup.zcode).toEqual({ docsUrl: 'https://zcode.z.ai/cn', login: true })
    expect(canvasAgentSetup.doubaocli).toEqual({ docsUrl: 'https://www.doubao.com/work/docs/zh-cn/doubao-cli', login: true, network: 'doubaocli' })
    expect(canvasAgentSetup.doubao.docsUrl).toBe('https://www.doubao.com/download')
  })
  it('never treats an installed client or a successful login without models as ready', () => {
    expect(canvasAgentConnectionState(null)).toBe('unchecked')
    expect(canvasAgentConnectionState({ installed: false, authState: 'unknown', message: '' })).toBe('notInstalled')
    expect(canvasAgentConnectionState({ installed: true, authState: 'unknown', message: '' })).toBe('installed')
    expect(canvasAgentConnectionState({ installed: true, authState: 'unknown', modelCount: 0, message: 'Start Plan' })).toBe('noModels')
    expect(canvasAgentConnectionState({ installed: true, authState: 'required', message: '' })).toBe('needLogin')
    expect(canvasAgentConnectionState({ installed: true, authState: 'verified', modelCount: 0, message: 'Models unavailable' })).toBe('modelsPending')
    expect(canvasAgentConnectionState({ installed: true, authState: 'verified', modelCount: 2, message: '' })).toBe('ready')
  })
  it('keeps probe failures separate from missing installation or a prior successful login', () => {
    expect(canvasAgentConnectionState({ installed: true, authState: 'error', message: 'Probe failed' })).toBe('error')
    expect(canvasAgentConnectionState({ installed: true, authState: 'verified', modelCount: 2, message: '' }, 'New probe failed')).toBe('error')
  })
})
