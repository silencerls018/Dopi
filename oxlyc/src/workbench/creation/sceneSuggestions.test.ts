import { describe, expect, it } from 'vitest'
import { parseScriptScenes } from './scriptOutline'
import { parseSceneSuggestions, reviewSource, sceneReviewPrompt } from './sceneSuggestions'

describe('review of additional scene boundaries', () => {
  const script = '1-1 窗外\n别处的对白。\n1-2 车站\n他走出候车室。\n\n海面上只剩半艘船。\n水消失了。'
  const scenes = parseScriptScenes(script)
  const scope = reviewSource(script, scenes[1], scenes)
  it('restricts input to the visible scene and uses only positions from the current source', () => {
    expect(sceneReviewPrompt(scope)).not.toContain('别处的对白')
    const suggestion = parseSceneSuggestions('{"cuts":[{"line":4,"reason":"time","text":"不得替换进原稿"}]}', scope)
    expect(suggestion).toEqual([{ line: 5, reason: 'time', previous: '他走出候车室。', opening: '海面上只剩半艘船。' }])
  })
  it('rejects missing lines, titles, blank paragraphs, existing manual merges, fabricated reasons and malformed output', () => {
    for (const line of [0, 1, 2, 3, '4', 98])
      expect(parseSceneSuggestions(JSON.stringify({ cuts: [{ line, reason: 'time' }] }), scope)).toBeNull()
    const locked = reviewSource(script, scenes[1], scenes, [{ line: 5, action: 'merge', fingerprint: 'saved' }])
    expect(parseSceneSuggestions('{"cuts":[{"line":4,"reason":"time"}]}', locked)).toBeNull()
    expect(parseSceneSuggestions('{"cuts":[{"line":4,"reason":"invented"}]}', scope)).toBeNull()
    expect(parseSceneSuggestions('not JSON', scope)).toBeNull()
    expect(parseSceneSuggestions('{"cuts":[]}', scope)).toEqual([])
  })
  it('keeps a paragraph of quoted dialogue together and enforces the length limits', () => {
    const quoted = reviewSource('“等着看吧。\n从那时起，我一直记得。\n你知道吗？”', null, [])
    expect(quoted.rows.some(row => row.eligible)).toBe(false)
    expect(reviewSource('长'.repeat(24001), null, []).tooLong).toBe(true)
    expect(reviewSource('行\n'.repeat(700), null, []).tooLong).toBe(true)
  })
})
