import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
import { cruiseProgress, cruiseSeconds, flightPose } from './path'

describe('Vesper deep flight', () => {
  it('moves through the interior and looks back from the far side', () => {
    const start = flightPose(0, 0, 0, 1)
    const inside = flightPose(8 / 13, 0, 0, 1)
    const end = flightPose(1, 0, 0, 1)
    expect(start.eye[2]).toBeCloseTo(2.6)
    expect(inside.eye[2]).toBeCloseTo(-0.045)
    expect(end.eye[2]).toBeCloseTo(-2.84)
    expect(start.target[2]).toBeLessThan(start.eye[2])
    expect(end.target[2]).toBeGreaterThan(end.eye[2])
  })

  it('seeks to the same view in both directions and turns without a cut', () => {
    expect(cruiseProgress(0)).toBe(0)
    expect(cruiseProgress(52)).toBe(1)
    expect(cruiseProgress(104)).toBe(0)
    expect(cruiseProgress(0.01)).toBeLessThan(1e-7)
    expect(1 - cruiseProgress(51.99)).toBeLessThan(1e-7)
    let previous = -1
    for (let percent = 0; percent <= 100; percent++) {
      const p = percent / 100
      const seconds = cruiseSeconds(p)
      expect(seconds).toBeGreaterThan(previous)
      expect(cruiseProgress(seconds)).toBeCloseTo(p, 10)
      expect(cruiseProgress(104 - seconds)).toBeCloseTo(p, 10)
      previous = seconds
    }
  })

  it('moves along the current sight line on zoom, even when facing backwards', () => {
    for (let i = 0; i <= 100; i++) {
      const p = i / 100
      const base = flightPose(p, 0, 0, 1)
      const target = new Vector3().fromArray(base.target)
      const distance = (zoom: number) => {
        const pose = flightPose(p, 0, 0, zoom)
        expect(pose.tan).toBeGreaterThan(0)
        return new Vector3().fromArray(pose.eye).distanceTo(target)
      }
      expect(distance(3)).toBeLessThan(distance(1))
      expect(distance(0.2)).toBeGreaterThan(distance(1))
      const pointer = flightPose(p, 1, -1, 3)
      expect(pointer.eye.every(Number.isFinite)).toBe(true)
      expect(new Vector3().fromArray(pointer.eye).distanceTo(target)).toBeGreaterThan(0.2)
    }
  })

  it('keeps invalid input from poisoning the next frame', () => {
    expect(flightPose(NaN, NaN, Infinity, NaN)).toEqual(flightPose(0, 0, 0, 1))
    expect(cruiseProgress(Infinity)).toBe(0)
    expect(cruiseSeconds(-1)).toBe(0)
    expect(cruiseSeconds(10)).toBe(52)
  })
})
