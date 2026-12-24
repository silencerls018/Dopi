import { expect, it } from 'vitest'
import { imagePromptBody } from './imagePromptBody'

it.each(['  纸质车票\r\n---\r\n负面提示词：水印\r\n ', 'ticket --no watermark --ar 3:2', '水印', ''])('单份正文原样返回 %j', prompt => {
  expect(imagePromptBody({ prompt })).toBe(prompt)
})

it.each(['车票\n负面提示词：水印', '车票\r\n**Negative prompt:** 水印\r\n--ar 3:2', '车票 --no 水印 --ar 3:2'])('旧项目已包含相同内容时保留原文 %j', prompt => {
  expect(imagePromptBody({ prompt, negativePrompt: '水印' })).toBe(prompt)
})

it('旧项目有独立字段时兼容读取，保留不同内容、已有标题与换行格式', () => {
  const old = { prompt: '纸质车票\r\n右下角印有水印', negativePrompt: '负面提示词：裂口' }
  expect(imagePromptBody(old)).toBe(old.prompt + '\r\n\r\n' + old.negativePrompt)
  expect(imagePromptBody({ ...old, negativePrompt: '水印' })).toBe(old.prompt + '\r\n\r\nNegative prompt: 水印')
})
