import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { PetGreeting, PetPortrait } from './pet/PetGreeting'
import { petChatCopy } from './pet/petChat'

it.each([
  ['zh-CN', '今天画什么', '画一张插画', '拆成三个镜头', '吐槽一下画布'],
  ['en', 'What shall we draw?', 'Draw an illustration', 'Plan three shots', 'Roast my canvas'],
])('offers three editable starter drafts in %s without submitting a task', (language, title, ...ideas) => {
  const onPick = vi.fn()
  const view = renderToStaticMarkup(<PetGreeting copy={petChatCopy(language)} disabled={false} hasDraft={false} onPick={onPick} />)
  expect(view).toContain(title)
  for (const idea of ideas) expect(view).toContain(idea)
  expect(view.match(/type="button"/g)).toHaveLength(3)
  expect(view).not.toContain('type="submit"')
  expect(onPick).not.toHaveBeenCalled()
})

it('keeps an existing draft out of reach of quick suggestions', () => {
  const view = renderToStaticMarkup(<PetGreeting copy={petChatCopy('zh-CN')} disabled={false} hasDraft onPick={vi.fn()} />)
  expect(view).not.toContain('<button')
  expect(view).toContain('data-pose="wink"')
})

it.each([
  [true, true, true, 'think'],
  [false, true, true, 'wink'],
  [false, false, true, 'cheer'],
  [false, false, false, 'wave'],
] as const)('matches the portrait to the current conversation (%s, %s, %s)', (busy, writing, answered, pose) => {
  const view = renderToStaticMarkup(<PetPortrait busy={busy} writing={writing} answered={answered} />)
  expect(view).toContain(`data-pose="${pose}"`)
})
