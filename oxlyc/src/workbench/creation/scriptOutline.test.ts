import { describe, expect, it } from 'vitest'
import { parseScriptScenes, replaceScriptSceneText, scriptTextToTiptapContent, shotBelongsToScene } from './scriptOutline'

describe('parseScriptScenes', () => {
  it('parses numbered production scene headings', () => {
    const scenes = parseScriptScenes('1-1 日 外 街道\n人物走来。\n1-2 夜 内 房间\n人物坐下。')
    expect(scenes.map((scene) => scene.code)).toEqual(['1-1', '1-2'])
    expect(scenes[0]).toMatchObject({ startLine: 0, endLine: 1 })
  })

  it('parses Chinese and English headings', () => {
    expect(parseScriptScenes('第三场：仓库\n动作\nSCENE 4: ROOF').map((scene) => scene.code)).toEqual(['第三场', 'SCENE4'])
  })

  it('does not force a split when no scene heading exists', () => {
    expect(parseScriptScenes('这是一个没有场次标记的完整剧本。\n人物：你好。')).toEqual([])
    expect(parseScriptScenes('1. 买菜\n2. 回家')).toEqual([])
  })

  it('does not typeset literal scene headings inside dialogue as new scenes', () => {
    const rows = scriptTextToTiptapContent('1-1 塔台\n他念着：“开头是\n夜 内 教室\n接着就没了。”\n夜 内 车站')
    expect(rows.map(r => r.type)).toEqual(['heading', 'paragraph', 'paragraph', 'paragraph', 'heading'])
  })

  it('keeps every imported script line as an independent editor block', () => {
    const blocks = scriptTextToTiptapContent('1-1 日 外 街道\n人物走来。\n1-2 夜 内 房间')
    expect(blocks).toHaveLength(3)
    expect(blocks[0]).toMatchObject({ type: 'heading', attrs: { level: 3 } })
    expect((blocks[1].content as Array<{ text: string }>)[0].text).toBe('人物走来。')
  })

  it('writes an independently edited scene back into the full script', () => {
    const full = '1-1 日 外 街道\n人物走来。\n1-2 夜 内 房间\n人物坐下。'
    const first = parseScriptScenes(full)[0]
    expect(replaceScriptSceneText(full, first, '1-1 日 外 街道\n人物奔跑。')).toBe(
      '1-1 日 外 街道\n人物奔跑。\n1-2 夜 内 房间\n人物坐下。',
    )
  })

  it('does not write through a stale scene position after an insertion', () => {
    const original = '1-1 日 外 街道\n人物走来。'
    const first = parseScriptScenes(original)[0]
    const next = '1-0 夜 外 公园\n有人来过。\n' + original
    expect(replaceScriptSceneText(next, first, '改写。')).toBe(next)
  })

  it('supports explicit manual lines in plain prose without rewriting the opening', () => {
    const draft = '她推门进去。\n铃声停止了。'
    const options = { splitBefore: [1] }
    const selected = parseScriptScenes(draft, options)[1]
    expect(replaceScriptSceneText(draft, selected, '电话还在响。', options)).toBe('她推门进去。\n电话还在响。')
  })

  it('keeps positional IDs distinct from normalized scene slates', () => {
    const [first, second] = parseScriptScenes('01-01A 车站\n第一场 机库')
    const shot = { index: 1, sceneId: 'scene-1', durationSec: 4, anchorIds: [], prompt: '' }
    expect(shotBelongsToScene(shot, first)).toBe(true)
    expect(shotBelongsToScene(shot, second)).toBe(false)
    expect(shotBelongsToScene({ ...shot, sceneId: '1－1a' }, first)).toBe(true)
    expect(shotBelongsToScene({ ...shot, sceneId: '1-1' }, first)).toBe(false)
  })
})
