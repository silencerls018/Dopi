import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLinePicker, createSmallTalk } from './petChatter'
import { createLeisure } from './petLeisure'
import type { PetFrame, PetMemory } from './petFrames'
import type { Garden } from './petStage'
import { petWords, type PetLine } from './petWords'

const feet = { x: 410, y: 420 }
const field = (nodeCount: number) => ({
  width: 900, height: 600, raw: [], nodes: [], nodeCount, home: feet,
} as unknown as Garden)
const now = (h: number) => new Date(2026, 11, 17, h).getTime()
const ready = () => true
const zh = petWords('zh')
const en = petWords('en')

afterEach(() => { vi.restoreAllMocks() })

describe('pet dialogue', () => {
  it('pairs translations and exhausts every line before repeating, even across a refill', () => {
    const pick = createLinePicker(() => .9999)
    for (const key of Object.keys(zh)) {
      const line = key as PetLine
      if (!Array.isArray(zh[line])) continue
      expect(en[line]).toHaveLength(zh[line].length)
      const draw = () => {
        const i = pick({ pose: 'wink', line, bubble: feet })!
        expect(en[line][i]?.trim()).toBeTruthy()
        pick({ pose: 'idle' })
        return zh[line][i]
      }
      const spoken = zh[line].map(draw)
      expect(new Set(spoken)).toEqual(new Set(zh[line]))
      if (spoken.length > 1) expect(draw()).not.toBe(spoken.at(-1))
    }
    expect(zh.sneeze).toContain('鼻尖不是停机坪呀。')
  })

  it('keeps the same bubble through a lift, without spending a line on a memory or missing bubble', () => {
    const pick = createLinePicker(() => 0)
    expect(pick({ pose: 'pinch', line: 'pinched', bubble: feet })).toBe(0)
    expect(pick({ pose: 'squish', line: 'pinched', bubble: feet })).toBe(0)
    expect(pick({ pose: 'pinch', line: 'pinched' })).toBeUndefined()
    expect(pick({ pose: 'hug', line: 'pinched', bubble: feet, memoryLine: ['好', 'Hi'] })).toBeUndefined()
    expect(pick({ pose: 'pinch', line: 'pinched', bubble: feet })).toBe(1)
  })

  it.each([[5, 'night'], [6, 'morning'], [9, 'morning'], [10, 'tease'], [21, 'tease'], [22, 'night']])(
    'uses local hour %i without depending on a task or a saved book', (hour, line) => {
      vi.spyOn(Date, 'now').mockReturnValue(now(Number(hour)))
      expect(createSmallTalk({})(field(12), feet, 3000, ready)?.line).toBe(line)
    })

  it('rotates through eligible subjects, follows the current flower and drops stale topics', () => {
    let time = now(23)
    vi.spyOn(Date, 'now').mockImplementation(() => time)
    const memory: PetMemory = { flower: 0 }
    const talk = createSmallTalk(memory)
    const hear = (nodes = 13) => {
      const result = talk(field(nodes), feet, 3000, ready)?.line
      time += 150000
      return result
    }
    expect([hear(), hear(), hear(), hear()]).toEqual(['night', 'crowded', 'tease', 'starFlower'])
    time = now(14) + 86400000
    memory.flower = 1
    expect([hear(0), hear(0), hear(0)]).toEqual(['openSpace', 'bowFlower', 'openSpace'])
  })

  it('waits for quiet, room and a long enough pause without consuming the opportunity', () => {
    let time = now(13)
    vi.spyOn(Date, 'now').mockImplementation(() => time)
    const memory: PetMemory = { lastAside: time - 49000 }
    const talk = createSmallTalk(memory)
    const view = field(13)
    expect(talk(view, feet, 3000, ready)).toBeUndefined()
    time += 1000
    expect(talk(view, feet, 3000, () => false)).toBeUndefined()
    expect(talk(view, feet, 2100, ready)).toBeUndefined()
    const raw = [{ left: 0, top: 0, right: 900, bottom: 600 }]
    expect(talk({ ...view, raw }, feet, 3000, ready)).toBeUndefined()
    expect(memory.lastAside).toBe(time - 50000)
    expect(talk(view, feet, 3000, ready)?.line).toBe('crowded')
    expect(memory.lastAside).toBe(time)
    time += 130000
    expect(talk(view, feet, 3000, ready)).toBeUndefined()
  })

  it('reaches the eight original lines through real play breaks while keeping the same toy', () => {
    vi.spyOn(Math, 'random').mockReturnValue(.5)
    let time = now(22)
    vi.spyOn(Date, 'now').mockImplementation(() => time)
    const pick = createLinePicker(() => 0)
    const spoken = new Set<string>()
    const actor = { dataset: {} } as HTMLButtonElement
    let frame: PetFrame = { pose: 'idle' }
    const leisure = createLeisure({
      actor, memory: {}, field: field(13), feet, show: next => { frame = next },
      idle: vi.fn(), delayed: vi.fn(), busy: () => false, canSpeak: ready,
      story: vi.fn(), hide: vi.fn(), walk: vi.fn(), explore: vi.fn(),
    })
    const cards = { playToy: () => true } as unknown as Parameters<typeof leisure.play>[0]
    leisure.play(cards)
    for (let i = 0; i < 12; i++) {
      expect(leisure.rest(vi.fn())).toBe(true)
      expect(frame.pose).toBe('toyHug')
      expect(frame.plaything).toBe(actor.dataset.petSession)
      spoken.add(zh[frame.line!][pick(frame)!])
      time += 155000
    }
    for (const text of ['这版也叫「最终版」吗？', '导演，给我留个彩蛋位呗。', '我走了好多步，镜头还没动呢。',
      '你忙你的，我就路过。', '这里连下脚的地方都快没啦。', '这么多镜头，我要迷路了。',
      '嘘，兔兔睡着了。', '夜戏辛苦啦，给你留了一颗星。']) expect(spoken.has(text)).toBe(true)
  })
})
