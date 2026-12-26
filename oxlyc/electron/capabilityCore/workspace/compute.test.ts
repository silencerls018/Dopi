import fs from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { runWorkspaceCode } from './compute'

// A node:worker_threads child cannot load Vitest's in-memory TypeScript.
// Compile the real worker beside the local dependencies, never into dist.
let entry: string
beforeAll(() => {
  const tmp = path.resolve('.tmp')
  fs.mkdirSync(tmp, { recursive: true })
  entry = path.join(fs.mkdtempSync(path.join(tmp, 'workspace-worker-')), 'computeWorker.cjs')
  const source = fs.readFileSync(path.join(__dirname, 'computeWorker.ts'), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true,
  } })
  fs.writeFileSync(entry, outputText, { flag: 'wx' })
})
afterAll(() => {
  if (entry) {
    fs.unlinkSync(entry)
    fs.rmdirSync(path.dirname(entry))
  }
})

const run = (code: string, files: Record<string, string> = {}, signal = new AbortController().signal) =>
  runWorkspaceCode(code, files, signal, entry)

it('runs the isolated worker with just a copy of the text inputs and returns JSON and new text files', async () => {
  const inputs = { '场次.json': JSON.stringify([2, 5, 7]), '台词.txt': '他问 "你好？"\n下一句。' }
  const result = await run(`
    const sum = JSON.parse(files["场次.json"]).reduce((n, v) => n + v, 0)
    files["场次.json"] = "[]"
    return {result: {sum}, files: {"report/统计.txt": files["台词.txt"] + sum}}
  `, inputs)
  expect(result).toEqual({ result: { sum: 14 }, files: { 'report/统计.txt': inputs['台词.txt'] + '14' } })
  expect(inputs['场次.json']).toBe('[2,5,7]')
})

it('keeps host modules, process, networking and other tasks out of the guest', async () => {
  const probe = await run(`
    globalThis.previousJob = "one"
    return { result: [typeof process, typeof require, typeof module, typeof Buffer, typeof fetch,
      typeof XMLHttpRequest, typeof WebSocket, typeof Worker, typeof std, typeof os] }
  `)
  expect(probe.result).toEqual(Array(10).fill('undefined'))
  expect(await run('return {result: [typeof previousJob, Object.keys(files)]}')).toEqual({ result: ['undefined', []] })
  await expect(run('return {result: require("node:fs")}')).rejects.toThrow('计算失败')
})

it('rejects malformed or oversized results instead of treating them as completed work', async () => {
  await expect(run('return undefined')).rejects.toThrow('请返回')
  await expect(run('return {}')).rejects.toThrow('未返回')
  await expect(run('return {files:{"a.txt":123}}')).rejects.toThrow()
  await expect(run('return {result:1, unknown:true}')).rejects.toThrow()
  await expect(run('return {result:"x".repeat(24001)}')).rejects.toThrow('长结果')
  await expect(run('return {files:{"large.txt":"x".repeat(2000001)}}')).rejects.toThrow('输出太大')
}, 20000)

it('terminates an endless calculation and lets another worker finish', async () => {
  await expect(run('for (;;) {}')).rejects.toThrow(/interrupted|超时/u)
  await expect(run('return {result:42}')).resolves.toEqual({ result: 42 })
}, 15000)

it('honors both pre-cancelled and in-flight tasks', async () => {
  const stop = new AbortController()
  const pending = run('for (;;) {}', {}, stop.signal)
  stop.abort(new Error('本轮已停止'))
  await expect(pending).rejects.toThrow('计算已取消')
  await expect(run('return {result:1}', {}, stop.signal)).rejects.toThrow('本轮已停止')
})
