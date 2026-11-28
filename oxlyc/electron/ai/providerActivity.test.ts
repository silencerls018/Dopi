import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { ProviderActivities } from './providerActivity'
const home = path.resolve('isolated-profile')
const route = (session = 's', profile = home) => Buffer.from(JSON.stringify({ home: profile, session })).toString('base64url')

describe('request-scoped provider activity', () => {
  it('isolates profiles/sessions and never resurrects ended or superseded requests', () => {
    const activities = new ProviderActivities()
    const first = activities.begin(route(), 'old')!
    const other = activities.begin(route('s', path.resolve('other-profile')), 'other')!
    first.update({ phase: 'queued', queueCount: 9 })
    const newer = activities.begin(route(), 'new')!
    first.end()
    first.update({ phase: 'retrying' })
    expect(activities.read(home, 's')).toMatchObject({ phase: 'waiting', requestId: 'new' })
    newer.end()
    first.update({ phase: 'queued' })
    expect(activities.read(home, 's')).toBeNull()
    expect(activities.read(path.resolve('other-profile'), 's')?.requestId).toBe('other')
    other.end()
  })
  it('rejects incomplete or unbounded routing metadata', () => {
    const activities = new ProviderActivities()
    for (const header of [undefined, ['x'], 'not-json', 'x'.repeat(8193),
      Buffer.from(JSON.stringify({ home: 'relative', session: 's' })).toString('base64url'), route('')]) {
      expect(activities.begin(header, 'request')).toBeUndefined()
    }
  })
})
