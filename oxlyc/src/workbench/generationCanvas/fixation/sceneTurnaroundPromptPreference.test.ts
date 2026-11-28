import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_SCENE_TURNAROUND_PROMPT,
  readSceneTurnaroundPrompt,
  resetSceneTurnaroundPrompt,
  writeSceneTurnaroundPrompt,
} from './sceneTurnaroundPromptPreference'

const values = new Map<string, string>()

beforeEach(() => {
  values.clear()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  })
  resetSceneTurnaroundPrompt()
})

describe('scene turnaround prompt preference', () => {
  it('uses a reusable three-panel scene reference prompt by default', () => {
    expect(readSceneTurnaroundPrompt()).toBe(DEFAULT_SCENE_TURNAROUND_PROMPT)
    expect(readSceneTurnaroundPrompt()).toContain('上方 50% · 广角平视图')
    expect(readSceneTurnaroundPrompt()).toContain('下左 25% · 垂直俯视图')
    expect(readSceneTurnaroundPrompt()).toContain('下右 25% · 低机位仰视图')
    expect(readSceneTurnaroundPrompt()).not.toContain('黄金岛')
  })

  it('persists an edited prompt and can restore the default', () => {
    expect(writeSceneTurnaroundPrompt('  我的场景三视图预设  ')).toBe('我的场景三视图预设')
    expect(readSceneTurnaroundPrompt()).toBe('我的场景三视图预设')
    expect(resetSceneTurnaroundPrompt()).toBe(DEFAULT_SCENE_TURNAROUND_PROMPT)
    expect(readSceneTurnaroundPrompt()).toBe(DEFAULT_SCENE_TURNAROUND_PROMPT)
  })
})
