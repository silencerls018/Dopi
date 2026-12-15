import { describe, expect, it } from 'vitest'
import { buildStudioUrl } from './appRoutes'

describe('buildStudioUrl', () => {
  it('opens the studio without a query for an absent or blank project', () => {
    expect(buildStudioUrl()).toBe('/studio')
    expect(buildStudioUrl(null)).toBe('/studio')
    expect(buildStudioUrl('  ')).toBe('/studio')
  })

  it('keeps a project identifier in one query parameter', () => {
    const id = '第一幕 / 01?#&key=2'
    const url = new URL(buildStudioUrl(`  ${id}  `), 'https://oxlyc.local')
    expect(url.pathname).toBe('/studio')
    expect([...url.searchParams]).toEqual([['projectId', id]])
    expect(url.hash).toBe('')
  })
})
