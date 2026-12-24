import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

describe('video prompt section preferences', () => {
  it('loads only the existing BOT settings and leaves unrelated saved preferences untouched', async () => {
    const key = 'oxlyc.video-prompt-sections.compact.v1'
    const saved = [
      { id: 'prompt-section-shots', title: '我的逐镜拍摄', color: '#123456', darkColor: '#abcdef',
        tone: 'overview', parentId: null, defaultCollapsed: true },
      { id: 'my-note', title: '镜头备注', color: '#223344', darkColor: '#eeffff',
        tone: 'custom', parentId: 'prompt-section-shots', defaultCollapsed: false },
    ]
    const getItem = vi.fn((name: string) => name === key ? JSON.stringify(saved) : '[]')
    const setItem = vi.fn()
    vi.stubGlobal('window', { localStorage: { getItem, setItem }, addEventListener: vi.fn() })
    const prefs = await import('./videoPromptSectionPreference')
    expect(prefs.readVideoPromptSectionRules()).toEqual(saved)
    expect(getItem.mock.calls).toEqual([[key]])
    expect(setItem).not.toHaveBeenCalled()
    prefs.setVideoPromptSectionRules([])
    expect(setItem.mock.calls).toEqual([[key, '[]']])
  })

  it.each([null, '{', '{}'])('uses only the current defaults when saved rules are missing or invalid (%s)', async raw => {
    const getItem = vi.fn((key: string) => key === 'oxlyc.video-prompt-sections.compact.v1' ? raw : '[]')
    const setItem = vi.fn()
    vi.stubGlobal('window', { localStorage: { getItem, setItem }, addEventListener: vi.fn() })
    const prefs = await import('./videoPromptSectionPreference')
    const rules = prefs.readVideoPromptSectionRules()
    expect(rules).toEqual(prefs.defaultVideoPromptSectionRules())
    expect(rules.filter(rule => !rule.parentId).map(rule => rule.title)).toEqual(['开场接戏', '素材与声音规则', '逐镜拍摄', '收尾接戏'])
    expect(rules.filter(rule => rule.defaultCollapsed).map(rule => rule.title)).toEqual(['开场接戏', '素材与声音规则', '画面', '声光', '收尾接戏'])
    expect(getItem.mock.calls).toEqual([[prefs.VIDEO_PROMPT_SECTION_STORAGE_KEY]])
    expect(setItem).not.toHaveBeenCalled()
  })

  it('persists edits and intentional removal of every default across reloads', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) }, addEventListener: vi.fn() })
    const first = await import('./videoPromptSectionPreference')
    expect(first.readVideoPromptSectionRules()).toEqual(first.defaultVideoPromptSectionRules())
    const custom = { ...first.createVideoPromptSectionRule('自定义栏目'), color: '#123456', defaultCollapsed: true }
    const listener = vi.fn()
    const unsubscribe = first.subscribeVideoPromptSectionRules(listener)
    first.setVideoPromptSectionRules([custom])
    expect(listener).toHaveBeenCalledTimes(1)
    unsubscribe()
    vi.resetModules()
    const second = await import('./videoPromptSectionPreference')
    expect(second.readVideoPromptSectionRules()).toEqual([custom])
    second.setVideoPromptSectionRules([])
    vi.resetModules()
    const third = await import('./videoPromptSectionPreference')
    expect(third.readVideoPromptSectionRules()).toEqual([])
  })

  it('normalizes stored colors and bounds while keeping separate IDs', async () => {
    const { normalizeVideoPromptSectionRules, defaultVideoPromptSectionRules } = await import('./videoPromptSectionPreference')
    const rules = normalizeVideoPromptSectionRules([{ id: 'x', title: '名字\n内容', color: 'red;display:none', darkColor: '#abcdef', parentId: 'missing', tone: '__proto__' }, { id: 'x' }, null])
    expect(rules).toHaveLength(2)
    expect(rules[0]).toMatchObject({ title: '名字内容', color: '#315bb1', darkColor: '#abcdef', parentId: null, tone: 'custom', defaultCollapsed: false })
    expect(new Set(rules.map(rule => rule.id)).size).toBe(2)
    expect(normalizeVideoPromptSectionRules(null)).toEqual(defaultVideoPromptSectionRules())
    expect(normalizeVideoPromptSectionRules([{ defaultCollapsed: 'true' }, { defaultCollapsed: true }]).map(rule => rule.defaultCollapsed)).toEqual([false, true])
  })

  it('repairs invalid parents, derives deep hierarchy and deletes only a selected subtree', async () => {
    const prefs = await import('./videoPromptSectionPreference')
    const root = prefs.createVideoPromptSectionRule('根')
    const unrelated = prefs.createVideoPromptSectionRule('其他')
    const rules = [root]
    for (let index = 0; index < 8; index++) rules.push(prefs.createVideoPromptSectionRule(`子${index}`, rules[rules.length - 1].id))
    rules.push(unrelated)
    expect(prefs.videoPromptSectionEntries(rules).map(entry => entry.level)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 0])
    const removed = prefs.videoPromptSectionSubtreeIds(rules, rules[1].id)
    expect(rules.filter(rule => !removed.has(rule.id))).toEqual([root, unrelated])
    const invalid = prefs.normalizeVideoPromptSectionRules([{ id: 'a', parentId: 'b' }, { id: 'b', parentId: 'a' }, { id: 'c', parentId: 'c' }])
    expect(prefs.videoPromptSectionEntries(invalid)).toHaveLength(3)
    expect(invalid.find(rule => rule.id === 'c')?.parentId).toBeNull()
  })

  it('refreshes subscribers when another window changes preferences', async () => {
    let raw: string | null = null
    const localStorage = { getItem: () => raw, setItem: (_key: string, value: string) => { raw = value } }
    let storageChanged: (event: { key: string | null; storageArea: typeof localStorage }) => void = () => undefined
    vi.stubGlobal('window', { localStorage, addEventListener: (_type: string, listener: typeof storageChanged) => { storageChanged = listener } })
    const prefs = await import('./videoPromptSectionPreference')
    const listener = vi.fn()
    prefs.subscribeVideoPromptSectionRules(listener)
    expect(prefs.readVideoPromptSectionRules().length).toBeGreaterThan(0)
    raw = '[]'
    storageChanged({ key: 'oxlyc.video-prompt-sections.v6', storageArea: localStorage })
    expect(listener).not.toHaveBeenCalled()
    expect(prefs.readVideoPromptSectionRules().length).toBeGreaterThan(0)
    storageChanged({ key: prefs.VIDEO_PROMPT_SECTION_STORAGE_KEY, storageArea: localStorage })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(prefs.readVideoPromptSectionRules()).toEqual([])
    raw = null
    storageChanged({ key: null, storageArea: localStorage })
    expect(prefs.readVideoPromptSectionRules()).toEqual(prefs.defaultVideoPromptSectionRules())
  })
})
