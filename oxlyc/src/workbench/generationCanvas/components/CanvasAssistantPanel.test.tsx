import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { PetGreeting, PetPortrait } from './pet/PetGreeting'
import { petChatCopy } from './pet/petChat'

it.each([
  ['zh-CN', '我是冉冉，今天画什么？'],
  ['en', 'I’m 冉冉. What shall we draw?'],
])('keeps the expanded pet greeting free of starter prompts in %s', (language, title) => {
  const view = renderToStaticMarkup(<PetGreeting copy={petChatCopy(language)} hasDraft={false} />)
  expect(view).toContain(title)
  expect(view).toContain('data-pose="wave"')
  expect(view).not.toContain('<button')
  expect(view).not.toContain('canvas-assistant__suggestions')
})

it('still reacts to a draft without adding buttons', () => {
  const view = renderToStaticMarkup(<PetGreeting copy={petChatCopy('zh-CN')} hasDraft />)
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
