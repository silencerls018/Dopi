import { expect, it, vi } from 'vitest'
import { createBotSessionOpener } from '../hermes-embed/embed/bot-session-open'

function deferred() {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

it.each(['resolve', 'reject'])('does not replace a group or its draft when a background camera refresh %ss', async settle => {
  const read = deferred()
  const state = { generation: 3, workspace: 'group-a', draft: 'unsent group text', dm: null, opening: null }
  const foreground = vi.fn(async () => { state.generation++; state.workspace = null })
  const refresh = vi.fn(() => read.promise)
  const cache = vi.fn(() => ({ refresh }))
  const open = createBotSessionOpener(foreground, cache, () => 'oxlyc')
  const work = open('camera-chat', { profile: 'camera', refreshInPlace: true }).catch(error => error.message)
  expect(cache).toHaveBeenCalledWith('camera', 'camera-chat')
  expect(refresh).toHaveBeenCalledWith(true)
  read[settle](settle === 'reject' ? new Error('offline camera') : undefined)
  await work
  expect(state).toEqual({ generation: 3, workspace: 'group-a', draft: 'unsent group text', dm: null, opening: null })
  expect(foreground).not.toHaveBeenCalled()
})

it('keeps a concurrent foreground BOT open valid when a late background refresh fails', async () => {
  const background = deferred(), navigation = deferred()
  const state = { generation: 0, opening: null, dm: null }
  const foreground = vi.fn(async (stored, options) => {
    const generation = ++state.generation
    state.opening = options.profile
    await navigation.promise
    if (generation === state.generation) { state.dm = stored; state.opening = null }
  })
  const open = createBotSessionOpener(foreground, () => ({ refresh: () => background.promise }), () => 'oxlyc')
  const current = open('director-chat', { profile: 'director' })
  const passive = open('camera-chat', { profile: 'camera', refreshInPlace: true }).catch(error => error.message)
  background.reject(new Error('background unavailable'))
  expect(await passive).toBe('background unavailable')
  expect(state).toEqual({ generation: 1, opening: 'director', dm: null })
  navigation.resolve()
  await current
  expect(state).toEqual({ generation: 1, opening: null, dm: 'director-chat' })
  expect(foreground).toHaveBeenCalledOnce()
})

it('does not create a closed session and respects the explicit owner route', async () => {
  const foreground = vi.fn(), cache = vi.fn()
  const open = createBotSessionOpener(foreground, cache, () => 'oxlyc')
  await open('closed', { profile: 'director', route: { profile: 'root', targetProfile: 'camera' }, refreshInPlace: true })
  expect(cache).toHaveBeenCalledWith('camera', 'closed')
  expect(foreground).not.toHaveBeenCalled()
  await open('new-foreground', { profile: 'director' })
  expect(foreground).toHaveBeenCalledWith('new-foreground', { profile: 'director' })
})
