import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { resolveAssistantFile } from '../workspace/assistantFile'
import { parseCanvasSrt, writeCanvasDelivery } from './canvasFileDelivery'

let base: string, root: string
const srt = '\uFEFF1\r\n00:00:12,166 --> 00:00:13,866\r\nEnergy at three percent.\r\n能量剩余百分之三。\r\n\r\n' +
  '3\r\n00:00:14,533 --> 00:00:16,933\r\nCore shield is currently offline.\r\n'
const save = (fileName: string, content: string) => writeCanvasDelivery(root, { fileName, content }, () => {})

beforeEach(() => {
  const tmp = path.resolve('.tmp')
  fs.mkdirSync(tmp, { recursive: true })
  base = fs.mkdtempSync(path.join(tmp, 'canvas-delivery-'))
  root = path.join(base, '项目')
  fs.mkdirSync(root)
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(base, { recursive: true, force: true })
})

it('writes UTF-8 inside this project and preserves subtitle timing, line endings and original bytes across collisions', () => {
  const first = save('字幕 (校对).srt', srt)
  expect(first).toEqual({
    ok: true, path: './exports/画布助手/字幕 (校对).srt', fileName: '字幕 (校对).srt', bytes: Buffer.byteLength(srt),
  })
  const second = save('字幕 (校对).srt', srt.replaceAll('\r\n', '\n'))
  expect(second.fileName).toBe('字幕 (校对) (2).srt')
  expect(fs.readFileSync(resolveAssistantFile(root, first.path), 'utf8')).toBe(srt)
  expect(fs.readFileSync(resolveAssistantFile(root, second.path), 'utf8')).toBe(srt.replaceAll('\r\n', '\n'))
})

it('creates only supported documents and returns project-relative paths accepted by the existing UI', () => {
  for (const ext of ['txt', 'md', 'tsv', 'csv', 'vtt', 'ass', 'ssa', 'JSON']) {
    const content = ext === 'JSON' ? '{"测试":true}' : '一行\n第二行'
    const result = save('字幕稿.' + ext, content)
    expect(fs.readFileSync(resolveAssistantFile(root, result.path), 'utf8')).toBe(content)
  }
})

it('keeps source timing lines for corrections while comparing decimal points like commas', () => {
  const time = '00:00:12.166-->00:00:13.866 X1:20 X2:50 Y1:10 Y2:40'
  expect(parseCanvasSrt('9\r' + time + '\rA\rB')).toEqual([
    { time, key: '00:00:12,166 00:00:13,866', text: 'A\nB' },
  ])
})

it('rejects malformed later cues, incomplete timing, invalid JSON and invalid text before creating any directory', () => {
  for (const content of ['纯台词', '1\n00:00:00,000 --> 00:00:01,000\n', srt.replace('16,933', '14,001'),
    srt.replace('16,933', '61,200'), srt.replace('16,933', '16.93'), srt.replaceAll('\r\n\r\n', '\r\n')]) {
    expect(() => save('字幕.srt', content)).toThrow('时间码')
  }
  expect(() => save('字幕.json', '{"key":')).toThrow('JSON')
  for (const content of ['\uFEFF \r\n', 'a\0b', 'x\udfff', '你'.repeat(350_000)]) {
    expect(() => save('文档.txt', content)).toThrow()
  }
  expect(fs.readdirSync(root)).toEqual([])
  expect(save('文档.txt', 'a'.repeat(1_048_576)).bytes).toBe(1_048_576)
})

it('rejects path components, streams, reserved names, scripts, spoofed and oversized names', () => {
  for (const name of ['../../x.txt', '..\\x.txt', 'A:/x.txt', '\\\\host\\s\\item.md', 'report:ads.txt',
    'node.cmd', 'node.txt.exe', '.env.md', 'info\u202Etxt.md', 'con.txt', 'LPT2.md', 'a\0.txt', '长'.repeat(70) + '.txt']) {
    expect(() => save(name, 'abc')).toThrow()
  }
  expect(fs.readdirSync(root)).toEqual([])
})

it.each(['exports', 'exports/画布助手'])('does not write through a symbolic link or junction at %s', part => {
  const link = path.join(root, part)
  const outside = path.join(base, 'outside')
  fs.mkdirSync(outside)
  fs.mkdirSync(path.dirname(link), { recursive: true })
  fs.symlinkSync(outside, link, process.platform === 'win32' ? 'junction' : 'dir')
  expect(() => save('台词.txt', 'abc')).toThrow()
  expect(fs.readdirSync(outside)).toEqual([])
})

it('leaves existing exports alone after cancellation or a failed write', () => {
  const first = save('台词.txt', 'old')
  const dir = path.dirname(resolveAssistantFile(root, first.path))
  const cancel = () => { throw new Error('已停止') }
  expect(() => writeCanvasDelivery(root, { fileName: first.fileName, content: 'new' }, cancel)).toThrow('已停止')
  vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => { throw new Error('模拟写入失败') })
  expect(() => save(first.fileName, 'new')).toThrow('模拟写入失败')
  expect(fs.readdirSync(dir)).toEqual([first.fileName])
  expect(fs.readFileSync(resolveAssistantFile(root, first.path), 'utf8')).toBe('old')
})
