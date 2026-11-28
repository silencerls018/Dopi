import { describe, expect, it } from 'vitest'
import { canvasReplySegment } from './canvasReplySegment'

describe('assistant output after an immediate follow-up', () => {
  it('does not cut a final-only Hermes reply using the earlier stream length', () => {
    const final = '原文如下：\n\n```text\nCinematic portrait, monastic tonsure\n```\n\n告诉我需要调整哪里。'
    expect(canvasReplySegment(final, '我正在生成图片，请稍等。')).toBe(final)
  })
  it('removes only an exact cumulative prefix and preserves an open code fence', () => {
    expect(canvasReplySegment('旧回复。新回复。', '旧回复。')).toBe('新回复。')
    expect(canvasReplySegment('```text\nfirst second\n```\n说明', '```text\nfirst ')).toBe('```text\nsecond\n```\n说明')
    expect(canvasReplySegment('```\nfirst\n```\n说明', '```\nfirst\n```\n')).toBe('说明')
  })
})
