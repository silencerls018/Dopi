import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_CHARACTER_TURNAROUND_PROMPT,
  readCharacterTurnaroundPrompt,
  resetCharacterTurnaroundPrompt,
  writeCharacterTurnaroundPrompt,
} from './characterTurnaroundPromptPreference'
import { LEGACY_CHARACTER_TURNAROUND_PROMPTS } from './legacyCharacterTurnaroundPrompts'

const values = new Map<string, string>()
const storageKey = 'oxlyc.creation-presets.character-turnaround-prompt.v1'
// A preference saved by the previous release, independent of the new default.
const savedLegacyPrompt = `专业角色设定参考图。纯平背景色 #808080，无渐变、无场景陈设。左右分栏构图。

完全依照参考图中人物的五官、穿着、配饰以及一些特征（比如疤痕、纹身、发型），不要有任何添加，也不要有任何删除，保证五官的清晰和准确。

【左栏 · 面部特写】
仅头部与面部特写。脸（含必要发际到下巴）须约占左栏面积 95%。超写实皮肤：毛孔、轻微肤色不均、绒毛与自然瑕疵。眼神看向镜头。

【右栏 · 同一行三个等宽竖槽】
槽1：正面全身站立。
槽2：背面全身站立。禁止侧面全身。
槽1 脸部用与背景同色的实心 #808080 方块遮挡五官（禁止纯黑块）。

【整体风格】
影棚均光、轻微立体感、8K、真实摄影质感，干净设定表，背景 #808080。

【禁止显示】
纯白背景，渐变背景，侧面全身，纯黑遮脸条，塑料皮肤，磨皮，卡通，插画，3D渲染，模糊，完美皮肤，娃娃脸，畸形手指，多余肢体，场景化杂乱背景。`

beforeEach(() => {
  values.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
  resetCharacterTurnaroundPrompt()
})

describe('character turnaround prompt preference', () => {
  it('uses the built-in prompt by default', () => {
    expect(readCharacterTurnaroundPrompt()).toBe(DEFAULT_CHARACTER_TURNAROUND_PROMPT)
    expect(readCharacterTurnaroundPrompt()).toContain('2x2 grid')
    expect(readCharacterTurnaroundPrompt()).toContain('#3E4652')
    expect(readCharacterTurnaroundPrompt()).not.toMatch(/\[(?:style_mode|CHARACTER_DESCRIPTION|OUTFIT_DESCRIPTION|TITLE|SUBTITLE)\b/)
    expect(readCharacterTurnaroundPrompt()).not.toMatch(/Victorian|noblewoman|peonies|high lace collar/)
  })

  it('persists an edited prompt and can restore the default', () => {
    expect(writeCharacterTurnaroundPrompt('  我的三视图提示词  ')).toBe('我的三视图提示词')
    expect(readCharacterTurnaroundPrompt()).toBe('我的三视图提示词')
    expect(resetCharacterTurnaroundPrompt()).toBe(DEFAULT_CHARACTER_TURNAROUND_PROMPT)
    expect(readCharacterTurnaroundPrompt()).toBe(DEFAULT_CHARACTER_TURNAROUND_PROMPT)
  })

  it('enlarges both head portraits and the complete rear figure while keeping the front body crop', () => {
    const sections = readCharacterTurnaroundPrompt().split('\n\n')
    const faceFront = sections.find(section => section.startsWith('1. Top-left'))
    const faceSide = sections.find(section => section.startsWith('2. Top-right'))
    const front = sections.find(section => section.startsWith('3. Bottom-left'))
    const back = sections.find(section => section.startsWith('4. Bottom-right'))
    expect(faceFront).toContain('85–90%')
    expect(faceSide).toContain('85–90%')
    expect(sections[0]).toContain('upper third of the neck')
    expect(sections[0]).toContain('both in the top row')
    expect(front).toContain('neck enters directly from the border')
    expect(front).not.toMatch(/blank|featureless|mannequin/i)
    expect(back).toContain('top of the hair to the soles')
    expect(back).toContain('92%')
  })

  it('upgrades a saved legacy default, including Windows line endings', () => {
    values.set(storageKey, `  ${savedLegacyPrompt.replace(/\n/g, '\r\n')}  `)
    expect(readCharacterTurnaroundPrompt()).toBe(DEFAULT_CHARACTER_TURNAROUND_PROMPT)
  })

  it.each([
    ['costume example', LEGACY_CHARACTER_TURNAROUND_PROMPTS[1]],
    ['blank-face reference sheet', LEGACY_CHARACTER_TURNAROUND_PROMPTS[2]],
    ['reference sheet with a 75% rear view', LEGACY_CHARACTER_TURNAROUND_PROMPTS[3]],
    ['reference sheet with the below-chin crop', LEGACY_CHARACTER_TURNAROUND_PROMPTS[4]],
  ])('upgrades the saved %s while preserving custom edits', (_label, previousPrompt) => {
    values.set(storageKey, previousPrompt.replace(/\n/g, '\r\n'))
    expect(readCharacterTurnaroundPrompt()).toBe(DEFAULT_CHARACTER_TURNAROUND_PROMPT)
    const custom = `${previousPrompt}\nKeep my custom instruction.`
    values.set(storageKey, custom)
    expect(readCharacterTurnaroundPrompt()).toBe(custom)
  })

  it('preserves a customized version of the legacy prompt verbatim', () => {
    const custom = `${savedLegacyPrompt}\n保留我指定的蓝色背景。`
    values.set(storageKey, custom)
    expect(readCharacterTurnaroundPrompt()).toBe(custom)
  })

  it('resolves the saved legacy default when storage is unavailable', () => {
    vi.stubGlobal('localStorage', undefined)
    expect(writeCharacterTurnaroundPrompt(savedLegacyPrompt)).toBe(DEFAULT_CHARACTER_TURNAROUND_PROMPT)
    expect(readCharacterTurnaroundPrompt()).toBe(DEFAULT_CHARACTER_TURNAROUND_PROMPT)
    writeCharacterTurnaroundPrompt('我的自定义发型要求')
    expect(readCharacterTurnaroundPrompt()).toBe('我的自定义发型要求')
  })
})
