import { afterEach, expect, it, vi } from 'vitest'
import { readCanvasPetScale, setCanvasPetScale, readCanvasPetEnabled, setCanvasPetEnabled,
  readPuppyCaged, setPuppyCaged, readPetHandoffEffect, setPetHandoffEffect } from './petPreference'

afterEach(() => vi.unstubAllGlobals())

it('defaults to an antenna for older installations and keeps a chosen effect across pet mode changes', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('window', { localStorage: {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
  } })
  expect(readPetHandoffEffect()).toBe('wire')
  values.set('oxlyc.canvas-pet.handoff.v1', 'corrupt')
  expect(readPetHandoffEffect()).toBe('wire')
  setPetHandoffEffect('throw')
  setCanvasPetEnabled(false)
  setCanvasPetEnabled(true)
  expect(readPetHandoffEffect()).toBe('throw')
  vi.stubGlobal('window', { localStorage: { setItem: () => { throw new Error('blocked') } } })
  setPetHandoffEffect('throw')
  expect(readPetHandoffEffect()).toBe('throw')
  vi.stubGlobal('window', { localStorage: { setItem() {}, getItem: () => null } })
  setPetHandoffEffect('wire')
})

it('keeps the cage locked independently of project and pet visibility', () => {
  const values = new Map<string, string>()
  vi.stubGlobal('window', { localStorage: {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
  } })
  expect(readPuppyCaged()).toBe(false)
  setPuppyCaged(true)
  setCanvasPetEnabled(false)
  setCanvasPetEnabled(true)
  expect(readPuppyCaged()).toBe(true)
  setPuppyCaged(false)
  expect(readPuppyCaged()).toBe(false)
})

it('retains the door state in memory if storage is blocked', () => {
  vi.stubGlobal('window', { localStorage: { setItem: () => { throw new Error('blocked') } } })
  setPuppyCaged(true)
  expect(readPuppyCaged()).toBe(true)
  vi.stubGlobal('window', { localStorage: { setItem() {}, getItem: () => 'false' } })
  setPuppyCaged(false)
  expect(readPuppyCaged()).toBe(false)
})

it('keeps the normal assistant until the user opts in, even with invalid preferences', () => {
  expect(readCanvasPetEnabled()).toBe(false)
  const key = 'oxlyc.canvas-pet.v1'
  const values = new Map([['oxlyc.selection-focus.v1', 'wire']])
  vi.stubGlobal('window', { localStorage: {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
  } })
  expect(readCanvasPetEnabled()).toBe(false)
  values.set(key, 'invalid')
  expect(readCanvasPetEnabled()).toBe(false)
  setCanvasPetEnabled(true)
  expect(values.get(key)).toBe('true')
  expect(readCanvasPetEnabled()).toBe(true)
  setCanvasPetEnabled(false)
  expect(values.get(key)).toBe('false')
  expect(readCanvasPetEnabled()).toBe(false)
  expect(values.get('oxlyc.selection-focus.v1')).toBe('wire')
})

it('lets the user switch back immediately when storage refuses writes', () => {
  const setItem = vi.fn().mockImplementationOnce(() => { throw new Error('Quota exceeded') })
  vi.stubGlobal('window', { localStorage: { getItem: () => 'true', setItem } })
  setCanvasPetEnabled(false)
  expect(readCanvasPetEnabled()).toBe(false)
  setCanvasPetEnabled(true)
  expect(readCanvasPetEnabled()).toBe(true)
})

it('keeps the scale independent of pet visibility and handles bad or unavailable storage', () => {
  const values = new Map<string, string>()
  const key = 'oxlyc.canvas-pet.scale.v1'
  vi.stubGlobal('window', { localStorage: {
    getItem: (name: string) => values.get(name) ?? null,
    setItem: (name: string, value: string) => values.set(name, value),
  } })
  expect(readCanvasPetScale()).toBe(1)
  for (const [raw, expected] of [['broken', 1], ['-1', 1], ['1.81', 1.8], ['4', 3]] as const) {
    values.set(key, raw)
    expect(readCanvasPetScale()).toBe(expected)
  }
  setCanvasPetScale(2.4)
  setCanvasPetEnabled(false)
  setCanvasPetEnabled(true)
  expect(readCanvasPetScale()).toBe(2.4)
  vi.stubGlobal('window', { localStorage: { setItem: () => { throw new Error('blocked') } } })
  setCanvasPetScale(1.6)
  expect(readCanvasPetScale()).toBe(1.6)
  vi.stubGlobal('window', { localStorage: { setItem() {}, getItem: () => null } })
  setCanvasPetScale(1)
})
