import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PetPlasmaReaction } from './PetPlasmaReaction'
import { petFreeForKitten } from './usePetPlasma'
import type { PetFrame } from './petFrames'

describe('garden kitten interactions', () => {
  it('borrows a quiet beat without interrupting a trip, a task or a user gesture', () => {
    expect(petFreeForKitten({ pose: 'idle' })).toBe(true)
    expect(petFreeForKitten({ pose: 'toyHug', plaything: 'yarn' })).toBe(true)
    expect(petFreeForKitten({ pose: 'land', pastime: 'tower' })).toBe(true)
    const busy: PetFrame[] = [
      { pose: 'reach', pastime: 'flowers', duet: true },
      { pose: 'land' }, { pose: 'walk' }, { pose: 'bunnyNap' }, { pose: 'sleep' },
      { pose: 'idle', menu: { x: 30, y: 40 } }, { pose: 'idle', work: 'writing' },
      { pose: 'peek', peek: 'eyes' }, { pose: 'reach', knock: 'left' },
      { pose: 'wink', story: 'pat' }, { pose: 'gift', playingWithGift: true },
      { pose: 'wave', duet: true }, { pose: 'idle', romp: { animal: 'dog', beat: 'hat' } },
    ]
    for (const frame of busy) expect(petFreeForKitten(frame)).toBe(false)
  })

  it('keeps a single handoff point and never paints two kittens during a leap', () => {
    for (const pose of [undefined, 'reach', 'catch', 'stroke', 'release', 'spark', 'pet', 'tickle', 'sneeze', 'play', 'delight'] as const) {
      const markup = renderToStaticMarkup(<PetPlasmaReaction pose={pose} />)
      expect(markup.match(/data-cat-cradle/g)).toHaveLength(1)
      const held = pose === 'catch' || pose === 'stroke'
      expect(markup.includes('data-kitten-sprite="cuddle"')).toBe(held)
      expect(markup.includes('pet-kitten-arms')).toBe(pose === 'stroke')
      expect(markup.includes('pet-hair-spark')).toBe(pose === 'spark')
    }
  })
})
