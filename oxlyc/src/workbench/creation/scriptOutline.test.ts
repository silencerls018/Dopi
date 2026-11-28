import { describe, expect, it } from 'vitest'
import { parseScriptScenes, replaceScriptSceneText, scriptTextToTiptapContent } from './scriptOutline'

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
})
