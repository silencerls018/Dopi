import { expect, it, vi } from 'vitest'
import { textFile, WorkspaceDrafts } from './drafts'

it('rejects unsafe or ambiguous names, malformed text and collisions without applying half a batch', () => {
  const drafts = new WorkspaceDrafts()
  drafts.merge([textFile('old.txt', 'one')], true)
  for (const name of ['../escape', 'D:/test', 'a\\b', 'CON.txt', '/etc', 'stream:secret', 'file.', 'a/', 'a/\u202Etxe',
    '__proto__/item', 'assets/constructor', 'prototype', 'a\0b']) {
    expect(() => textFile(name, 'value'), name).toThrow()
  }
  for (const content of ['bad\0text', 'bad\ud800']) expect(() => textFile('file', content)).toThrow('有效文本')
  const batch = [textFile('new.txt', 'ok'), textFile('old.txt', 'two')]
  expect(() => drafts.merge(batch, false)).toThrow('同名')
  expect(() => drafts.merge([...batch, textFile('OLD.txt', 'three')], true)).toThrow('重名')
  expect(() => drafts.merge([...batch, textFile('new.txt/sub', 'three')], true)).toThrow('路径冲突')
  expect(drafts.list()).toEqual({ bytes: 3, files: [{ path: 'old.txt', bytes: 3 }] })
  expect(drafts.read()).toBe('one')
})

it('bounds file count, total bytes and text sent to the guest separately', () => {
  const drafts = new WorkspaceDrafts()
  const size = 1024 * 1024
  expect(() => drafts.merge(Array.from({ length: 257 }, (_, i) => textFile(String(i), 'data')), true)).toThrow('256')
  drafts.merge([textFile('full.txt', 'x'.repeat(2 * size)), { relativePath: 'binary.bin', bytes: Buffer.alloc(6 * size) }], true)
  expect(Object.keys(drafts.inputs())).toEqual(['full.txt'])
  expect(() => drafts.merge([textFile('more', 'a')], true)).toThrow('8 MB')
  expect(drafts.list().bytes).toBe(8 * size)
  drafts.merge([textFile('binary.bin', 'a')], true)
  expect(() => drafts.inputs()).toThrow('2 MB')
})

it('makes repeated ZIP exports byte-identical across different timestamps until the content changes', () => {
  const drafts = new WorkspaceDrafts()
  drafts.merge([textFile('notes.txt', 'draft')], true)
  vi.useFakeTimers({ toFake: ['Date'] })
  try {
    vi.setSystemTime(new Date(2025, 1, 2))
    const first = drafts.archive().zipped
    vi.setSystemTime(new Date(2025, 1, 3))
    expect(drafts.archive().zipped.equals(first)).toBe(true)
    drafts.merge([textFile('notes.txt', 'final')], true)
    expect(drafts.archive().zipped.equals(first)).toBe(false)
  } finally { vi.useRealTimers() }
})

it('requires a usable Skill with a single entry, metadata and instructions even for implicit Skill archives', () => {
  const drafts = new WorkspaceDrafts()
  expect(() => drafts.archive()).toThrow('空')
  drafts.merge([textFile('notes.txt', 'draft')], true)
  expect(() => drafts.archive(true)).toThrow('SKILL.md')
  const front = '---\nname: scene-notes\ndescription: 整理场次\n---\n'
  for (const invalid of ['# 无元数据', front + '  ']) {
    drafts.merge([textFile('SKILL.md', invalid)], true)
    expect(() => drafts.archive()).toThrow()
  }
  drafts.merge([textFile('SKILL.md', front + '将场次按顺序排列。')], true)
  expect(drafts.archive().skillName).toBe('scene-notes')
  drafts.merge([textFile('second/SKILL.md', front + '重复入口。')], true)
  expect(() => drafts.archive(true)).toThrow('多个')
})
