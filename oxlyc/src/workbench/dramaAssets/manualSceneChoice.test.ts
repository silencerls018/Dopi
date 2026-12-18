import { describe, expect, it } from 'vitest'
import { resolveSceneChoice, sceneLabel } from './manualSceneChoice'

const options = [{ id: '1-1', name: '进站' }, { id: '2-1', name: '离开' }]
const first = { ids: ['1-1'], added: [], input: '' }

describe('manual asset scene selection', () => {
  it('submits a pending manual scene with the existing selections without creating it while typing', () => {
    const choice = resolveSceneChoice(options, { ...first, input: '第2集第2场 雨夜' })
    expect(choice.ids).toEqual(['1-1', '2-2'])
    expect(choice.added).toEqual([{ id: '2-2', name: '雨夜' }])
    expect(choice.options.has('2-2')).toBe(false)
    expect(choice.error).toBe('')
    expect(options).toHaveLength(2)
  })
  it('uses an existing scene once, including repeated manual entries before saving', () => {
    const choice = { ids: ['1-1', '3-4'], added: [{ id: '3-4', name: '重逢' }], input: '03-04' }
    expect(resolveSceneChoice(options, choice)).toMatchObject({ ids: choice.ids, added: choice.added, error: '' })
    expect(resolveSceneChoice(options, { ...first, input: '进站' }).ids).toEqual(['1-1'])
    expect(resolveSceneChoice(options, { ...first, input: '离开' }).ids).toEqual(['1-1', '2-1'])
    expect(sceneLabel({ id: '重逢', name: '重逢' })).toBe('重逢')
  })
  it('blocks stale or conflicting assignments instead of overwriting them', () => {
    expect(resolveSceneChoice([], first).error).toBeTruthy()
    expect(resolveSceneChoice(options, { ...first, input: '2-1 改名' }).error).toBeTruthy()
    expect(resolveSceneChoice(options, { ...first, added: [{ id: '1-1', name: '新戏' }] }).error).toBeTruthy()
    expect(resolveSceneChoice([], { ...first, ids: [], input: '   ' }).ids).toEqual([])
  })
})
