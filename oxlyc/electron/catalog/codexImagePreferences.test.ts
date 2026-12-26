import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { spawn } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('node:child_process', async original => ({ ...await original<typeof import('node:child_process')>(), spawn: vi.fn() }))
vi.mock('../ai/nativeMedia/service', () => ({ getNativeMediaStatus: async () => ({ capabilities: [{ kind: 'image', available: true, enabled: true,
  models: [{ parameters: { text_to_image: [], image_edit: [] } }] }] }) }))
import { CODEX_IMAGE_PROMPT_CONTROLS, codexImagePromptPreferences } from './codexImagePreferences'
import { buildCodexImagePrompt, startCodexImageOperation } from './codexCli'
import { accountInUse, beginAccountChange } from '../ai/nativeCanvas/usage'
import { executeProcessOperation } from './processOperation'
import { taskTemplateParams } from './taskParams'
import { nativeParameterValues } from '../ai/nativeMedia/parameters'
import { CODEX_IMAGEGEN_ARCHETYPE } from '../../src/config/modelArchetypes/codexImagegen'
import { nativeMediaArchetype } from '../../src/config/modelArchetypes/nativeMedia'
import { buildModelControls } from '../../src/workbench/generationCanvas/nodes/controls/parameterControlModel'
import { parameterGroup } from '../../src/workbench/generationCanvas/nodes/groupedParameterModel'
import { buildCatalogTaskRequest } from '../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'

let root: string
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-prompt-options-'))
  vi.stubEnv('CODEX_HOME', root)
  vi.stubEnv('CODEX_BIN', path.join(root, 'mock-codex.exe'))
})
afterEach(() => { vi.unstubAllEnvs(); vi.clearAllMocks(); fs.rmSync(root, { recursive: true, force: true }) })

describe('Codex image account use', () => {
  const input = () => ({ prompt: 'fixture', projectId: 'fixture', writeAsset: vi.fn() })

  it('blocks image startup during sign-out and releases the login after a preflight failure', async () => {
    const done = beginAccountChange('codex')!
    try {
      await expect(startCodexImageOperation(input())).rejects.toThrow('账号操作')
      expect(spawn).not.toHaveBeenCalled()
    } finally { done() }
    await expect(startCodexImageOperation({ ...input(), params: { codex_prompt_resolution: '8K' } })).rejects.toThrow('重新选择')
    expect(accountInUse('codex')).toBe(false)
    expect(spawn).not.toHaveBeenCalled()
  })

  it('prevents switching through launch and after queued receipts until the last child exits', async () => {
    const first = new EventEmitter(), second = new EventEmitter()
    vi.mocked(spawn).mockReturnValueOnce(first as never).mockReturnValueOnce(second as never)
    const preparing = startCodexImageOperation(input())
    expect(accountInUse('codex')).toBe(true)
    await preparing
    await startCodexImageOperation(input())
    expect(beginAccountChange('codex')).toBeUndefined()
    first.emit('error', new Error('spawn failed'))
    first.emit('close', 1)
    expect(accountInUse('codex')).toBe(true)
    second.emit('close', 1)
    expect(accountInUse('codex')).toBe(false)
  })
})

describe('Codex prompt preferences', () => {
  it('shows both controls for old and refreshed text/edit models while retaining native defaults', () => {
    const dynamic = nativeMediaArchetype('codex-local', 'codex-imagegen', { nativeMedia: { modes: ['text_to_image', 'image_edit'], parameters: {} } })!
    for (const archetype of [CODEX_IMAGEGEN_ARCHETYPE, dynamic]) for (const mode of archetype.modes) {
      const controls = buildModelControls({ parameterControls: mode.params }, true, false)
      expect(controls.map(c => c.defaultValue)).toEqual(['', ''])
      expect(controls.map(parameterGroup)).toEqual(['ratio', 'resolution'])
      const ratios = controls[0].options.map(option => typeof option === 'string' ? option : option.value)
      for (const ratio of ['1:2', '6:11', '9:21']) expect(ratios.filter(value => value === ratio)).toHaveLength(1)
      expect(controls[1].options).toEqual([{ value: '', label: '原生默认' }, ...['1K', '2K', '4K'].map(value => ({ value, label: value }))])
    }
    expect(nativeMediaArchetype('qoder-native-image', 'default', { nativeMedia: { modes: ['text_to_image'] } })!.modes[0].params).toEqual([])
  })

  it.each([
    ['16:9', '1K'], ['16:9', '2K'], ['16:9', '4K'],
    ['1:2', '1K'], ['6:11', '2K'], ['9:21', '4K'],
  ])('carries %s at %s from node metadata into actual CLI stdin, keeping native arguments separate', async (aspectRatio, resolution) => {
    const node = { ...createGenerationNode({ id: 'codex-preference', kind: 'image' }), prompt: '一只橘猫', meta: {
      modelVendor: 'codex-local', vendor: 'codex-local', modelKey: 'codex-imagegen',
      archetype: { id: 'codex-imagegen', modeId: 't2i' }, codex_prompt_aspect_ratio: aspectRatio, codex_prompt_resolution: resolution,
      aspect_ratio: aspectRatio, aspect_ratio_user_set: true,
    } }
    const { request } = buildCatalogTaskRequest(node), params = taskTemplateParams(request)
    const stdin = { end: vi.fn() }, child = Object.assign(new EventEmitter(), { stdin, stdout: new EventEmitter(), stderr: new EventEmitter() })
    vi.mocked(spawn).mockReturnValue(child as never)
    const result = await executeProcessOperation({ process: { bin: 'codex', parser: 'codex-cli-image', args: [] },
      context: { request: { ...request, params } }, projectId: 'fixture', writeAsset: vi.fn() })
    try {
      const sent = stdin.end.mock.calls[0][0] as string
      expect(sent).toContain(`期望画幅比例：${aspectRatio}`)
      expect(sent.split(aspectRatio)).toHaveLength(2)
      expect(sent).toContain(`期望分辨率档位：${resolution}`)
      expect(sent).toContain('请写入 imagegen 的 prompt')
      expect(sent).not.toContain('Required native generation tool arguments')
      expect(sent.match(/期望分辨率档位/g)).toHaveLength(1)
      expect(result.request).toMatchObject({ parameters: {}, promptPreferences: { aspectRatio, resolution } })
      expect(request.prompt).toBe('一只橘猫'); expect(node.prompt).toBe('一只橘猫')
    } finally { child.emit('close', 1) }
  })

  it('supports editing, keeps background as a real native argument, and clears preferences independently', () => {
    const params = { codex_prompt_aspect_ratio: '9:16', codex_prompt_resolution: '4K', native_transparent_background: true }
    const native = nativeParameterValues([{ key: 'native_transparent_background', nativeKey: 'transparent_background', label: '背景', type: 'boolean', options: [] }], params)
    expect(native).toEqual({ transparent_background: true })
    const prompt = buildCodexImagePrompt('保留人物', true, native, codexImagePromptPreferences(params))
    expect(prompt).toContain('基于附件图片'); expect(prompt).toContain('9:16'); expect(prompt).toContain('"transparent_background":true')
    expect(codexImagePromptPreferences({ ...params, codex_prompt_resolution: '' })).toEqual({ aspectRatio: '9:16' })
    expect(buildCodexImagePrompt('保留人物', false, {}, codexImagePromptPreferences({}))).toBe(buildCodexImagePrompt('保留人物'))
    expect(codexImagePromptPreferences({ aspectRatio: '16:9', resolution: '4K', size: '4096x4096' })).toEqual({})
  })

  it('rejects unsupported or malformed saved choices instead of injecting them into a prompt', () => {
    for (const value of ['8K', false, '4K\nother instructions']) expect(() => codexImagePromptPreferences({ codex_prompt_resolution: value })).toThrow('重新选择')
    expect(CODEX_IMAGE_PROMPT_CONTROLS.every(control => control.description?.includes('以生成结果为准'))).toBe(true)
  })
})
