import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => { vi.unstubAllGlobals(); vi.resetModules() })

describe('video prompt section preferences', () => {
  it('retains independent compact and archived customizations across a reload', async () => {
    const storage = new Map<string, string>()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) }, addEventListener: vi.fn() })
    const prefs = await import('./videoPromptSectionPreference')
    const legacy = [prefs.createVideoPromptSectionRule('我的旧栏目')]
    prefs.setVideoPromptSectionRules(legacy)
    const rules = prefs.defaultVideoPromptSectionRules('compact').filter(rule => rule.id !== 'prompt-section-sound-light')
    const compact = rules.map(rule => rule.id === 'prompt-section-performance' ? { ...rule, color: '#123456', defaultCollapsed: true } : rule)
    prefs.setVideoPromptSectionRules(compact, 'compact')
    vi.resetModules()
    const reloaded = await import('./videoPromptSectionPreference')
    expect(reloaded.readVideoPromptSectionRules('compact')).toEqual(compact)
    expect(reloaded.readVideoPromptSectionRules()).toEqual(legacy)
    reloaded.setVideoPromptSectionRules([], 'compact')
    expect(reloaded.readVideoPromptSectionRules()).toEqual(legacy)
    expect(reloaded.readVideoPromptSectionRules('compact')).toEqual([])
  })
  it('migrates v2 default titles once without resetting custom titles, colors, folds or deleted rules', async () => {
    const saved = [
      { id: 'prompt-section-8', parentId: null, title: '焦段与焦点', color: '#123456', darkColor: '#abcdef', defaultCollapsed: true, tone: 'lens' },
      { id: 'prompt-section-10', parentId: null, title: '我的构图说明', color: '#654321', tone: 'composition' },
    ]
    const storage = new Map([['oxlyc.video-prompt-sections.v2', JSON.stringify(saved)]])
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) }, addEventListener: vi.fn() })
    const prefs = await import('./videoPromptSectionPreference')
    const rules = prefs.readVideoPromptSectionRules()
    expect(rules).toHaveLength(2)
    expect(rules[0]).toEqual({ ...saved[0], title: '运镜与焦点' })
    expect(rules[1]).toMatchObject(saved[1])
    expect(prefs.videoPromptSectionTitles(rules[1])).toEqual(['我的构图说明'])
    prefs.setVideoPromptSectionRules([])
    vi.resetModules()
    expect((await import('./videoPromptSectionPreference')).readVideoPromptSectionRules()).toEqual([])
    expect(JSON.parse(storage.get('oxlyc.video-prompt-sections.v2')!)).toEqual(saved)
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

  it('migrates saved edits and removes retired defaults without bringing back deleted rows', async () => {
    const storage = new Map<string, string>([['oxlyc.video-prompt-sections.v1', JSON.stringify([
      { id: 'prompt-section-1', title: '第二部分：逐镜描述', tone: 'part', level: 0 },
      { id: 'prompt-section-2', title: '镜头{n} / Shot {n}', tone: 'shot', level: 1 },
      { id: 'prompt-section-8', title: '焦段与焦点 / Lens & Focus', tone: 'lens', level: 2, color: '#123456', darkColor: '#abcdef' },
      { id: 'retired', title: '旧模板字段', legacy: true, level: 1 },
      { id: 'mine', title: '自定义细节', level: 3, color: '#765432' },
    ])]])
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) }, addEventListener: vi.fn() })
    const prefs = await import('./videoPromptSectionPreference')
    const rules = prefs.readVideoPromptSectionRules()
    expect(rules.map(rule => rule.id)).toEqual(['prompt-section-1', 'prompt-section-2', 'prompt-section-8', 'mine', 'prompt-section-movement'])
    expect(rules[2]).toMatchObject({ title: '运镜与焦点', parentId: 'prompt-section-2', color: '#123456', darkColor: '#abcdef' })
    expect(rules[3].parentId).toBe('prompt-section-8')
    expect(JSON.parse(storage.get(prefs.VIDEO_PROMPT_SECTION_STORAGE_KEY)!)).toEqual(rules)
    prefs.setVideoPromptSectionRules([])
    vi.resetModules()
    expect((await import('./videoPromptSectionPreference')).readVideoPromptSectionRules()).toEqual([])
  })

  it('upgrades the old tree once, retains preferences and backups, and reuses custom template children', async () => {
    const prefsBefore = await import('./videoPromptSectionPreference')
    const previousIds = Array.from({ length: 14 }, (_, index) => `prompt-section-${index}`).concat(['prompt-section-lens-depth', 'prompt-section-focus'])
    const previousRules = prefsBefore.rulesForVideoPromptMatching(prefsBefore.defaultVideoPromptSectionRules())
    const saved = previousIds.map(id => ({ ...previousRules.find(rule => rule.id === id)! }))
    saved.find(rule => rule.id === 'prompt-section-8')!.color = '#123456'
    saved.find(rule => rule.id === 'prompt-section-8')!.defaultCollapsed = true
    saved.push({ ...prefsBefore.createVideoPromptSectionRule('空间层次', 'prompt-section-10'), id: 'my-layers', color: '#654321' })
    saved.push({ ...prefsBefore.createVideoPromptSectionRule('我的说明', 'prompt-section-8'), id: 'my-note' })
    const backup = JSON.stringify(saved), storage = new Map([['oxlyc.video-prompt-sections.v3', backup]])
    vi.resetModules()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) }, addEventListener: vi.fn() })
    const prefs = await import('./videoPromptSectionPreference'), rules = prefs.readVideoPromptSectionRules()
    expect(rules.filter(rule => rule.parentId === 'prompt-section-2').map(rule => rule.title)).toEqual(['起幅画面', '动作与表演', '运镜与焦点', '落幅画面', '声音细节', '灯光设计'])
    expect(rules.find(rule => rule.id === 'prompt-section-8')).toEqual(saved.find(rule => rule.id === 'prompt-section-8'))
    expect(rules.find(rule => rule.id === 'my-note')).toEqual(saved.find(rule => rule.id === 'my-note'))
    expect(rules.filter(rule => rule.title === '空间层次')).toHaveLength(1)
    expect(rules.find(rule => rule.id === 'prompt-section-foreground')?.parentId).toBe('my-layers')
    expect(rules.find(rule => rule.id === 'my-layers')?.color).toBe('#654321')
    expect(storage.get('oxlyc.video-prompt-sections.v3')).toBe(backup)
    expect(JSON.parse(storage.get(prefs.VIDEO_PROMPT_SECTION_STORAGE_KEY)!)).toEqual(rules)
    prefs.setVideoPromptSectionRules(rules.filter(rule => rule.id !== 'prompt-section-movement'))
    vi.resetModules()
    expect((await import('./videoPromptSectionPreference')).readVideoPromptSectionRules().some(rule => rule.id === 'prompt-section-movement')).toBe(false)
    expect(storage.get('oxlyc.video-prompt-sections.v3')).toBe(backup)
  })

  it('does not recreate deleted branches or add template children under user-renamed branches', async () => {
    const before = await import('./videoPromptSectionPreference')
    const saved = before.defaultVideoPromptSectionRules().filter(rule => /^prompt-section-\d+$/.test(rule.id) && rule.id !== 'prompt-section-10')
      .map(rule => rule.id === 'prompt-section-8' ? { ...rule, title: '我的摄影说明' } : rule)
    const storage = new Map([['oxlyc.video-prompt-sections.v3', JSON.stringify(saved)]])
    vi.resetModules()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) }, addEventListener: vi.fn() })
    const rules = (await import('./videoPromptSectionPreference')).readVideoPromptSectionRules()
    expect(rules.some(rule => rule.id === 'prompt-section-10' || rule.parentId === 'prompt-section-10' || rule.parentId === 'prompt-section-8')).toBe(false)
    expect(rules.find(rule => rule.id === 'prompt-section-8')?.title).toBe('我的摄影说明')
  })

  it('leaves a customized v4 tree and its original storage unchanged', async () => {
    const before = await import('./videoPromptSectionPreference')
    const oldRules = [{ ...before.createVideoPromptSectionRule('我的节点位置'), id: 'prompt-section-6', defaultCollapsed: true }]
    const raw = JSON.stringify(oldRules), storage = new Map([['oxlyc.video-prompt-sections.v4', raw]])
    vi.resetModules()
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) }, addEventListener: vi.fn() })
    const prefs = await import('./videoPromptSectionPreference')
    expect(prefs.readVideoPromptSectionRules()).toEqual(oldRules)
    expect(storage.get('oxlyc.video-prompt-sections.v4')).toBe(raw)
  })

  it.each(['第一部分：基础设定与本段起始状态', '我的段落说明', null])('updates only the former default setup caption from v5 (%s)', async title => {
    const before = await import('./videoPromptSectionPreference')
    const rules = before.defaultVideoPromptSectionRules().filter(rule => rule.id === 'prompt-section-0' && title !== null)
      .map(rule => ({ ...rule, title: title!, color: '#123456', darkColor: '#abcdef', defaultCollapsed: true }))
    const backup = JSON.stringify(rules)
    const storage = new Map([['oxlyc.video-prompt-sections.v5', backup]])
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value) }, addEventListener: vi.fn() })
    vi.resetModules()
    const prefs = await import('./videoPromptSectionPreference')
    const expected = title === '第一部分：基础设定与本段起始状态' ? [{ ...rules[0], title: '第一部分：本段设定' }] : rules
    expect(prefs.readVideoPromptSectionRules()).toEqual(expected)
    expect(storage.get('oxlyc.video-prompt-sections.v5')).toBe(backup)
    expect(JSON.parse(storage.get(prefs.VIDEO_PROMPT_SECTION_STORAGE_KEY)!)).toEqual(expected)
  })

  it('hides only the unedited space check from saved settings and keeps user overrides and child rules', async () => {
    const prefs = await import('./videoPromptSectionPreference')
    const defaults = prefs.defaultVideoPromptSectionRules()
    const archived = prefs.rulesForVideoPromptMatching(defaults).find(rule => rule.id === 'prompt-section-spatial-continuity')!
    expect(prefs.normalizeVideoPromptSectionRules([...defaults, archived])).toEqual(defaults)
    const changed = { ...archived, color: '#123456', defaultCollapsed: true }
    expect(prefs.normalizeVideoPromptSectionRules([...defaults, changed])).toContainEqual(changed)
    const child = prefs.createVideoPromptSectionRule('我自己的镜头标记', archived.id)
    expect(prefs.normalizeVideoPromptSectionRules([...defaults, archived, child])).toEqual([...defaults, archived, child])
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
    storageChanged({ key: prefs.VIDEO_PROMPT_SECTION_STORAGE_KEY, storageArea: localStorage })
    expect(listener).toHaveBeenCalledTimes(1)
    expect(prefs.readVideoPromptSectionRules()).toEqual([])
    raw = null
    storageChanged({ key: null, storageArea: localStorage })
    expect(prefs.readVideoPromptSectionRules()).toEqual(prefs.defaultVideoPromptSectionRules())
  })
})
