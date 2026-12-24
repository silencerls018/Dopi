const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const { readFileSync } = require('node:fs')
const { createInterface } = require('node:readline')
const { PassThrough } = require('node:stream')
const path = require('node:path')

// Replace the external Codex app-server with a local peer. The registered IPC,
// package resolver, session workspace and production turn/start builder stay live.
function installWritingCodexFixture(root, breakdownFixture) {
  const native = path.join(root, 'dist-electron/ai/nativeCanvas')
  const ipc = require(path.join(native, 'ipc.js'))
  const { runNativeCanvasTurn } = require(path.join(native, 'runtime.js'))
  const register = ipc.registerNativeCanvasIpc
  const codex = input => runNativeCanvasTurn(input, {
      resolveEntry: () => ({ hostExe: 'fixture', installDir: 'fixture' }),
      createMcpClient: () => ({ listTools: async () => [], callTool: async () => { throw Error('Unexpected canvas tool') } }),
      launch: () => {
        const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(),
          stderr: new PassThrough(), exitCode: null, signalCode: null })
        child.kill = () => { child.emit('close', 0); return true }
        const send = frame => child.stdout.write(JSON.stringify(frame) + '\n')
        createInterface({ input: child.stdin }).on('line', line => {
          const { id, method, params } = JSON.parse(line)
          if (id == null) return
          if ((method === 'thread/start' && params.ephemeral !== true) || method === 'thread/resume' || method === 'thread/fork') {
            send({ id, error: { message: 'Asset writing must run in a fresh ephemeral Codex thread' } })
            return
          }
          if (method !== 'turn/start') {
            const result = ({
              'config/read': { config: {} }, 'environment/status': { status: 'ready' },
              'thread/start': { thread: { id: 'fixture-chat' } }, 'thread/resume': { thread: { id: 'fixture-chat' } },
            })[method] || {}
            send({ id, result })
            return
          }
          try {
            const text = globalThis.wardrobeAdvice ? recommendOutfits(input, params.input) : readFromSelectedSkill(params.input)
            const threadId = 'fixture-chat', turn = { id: 'fixture-turn', status: 'completed' }
            send({ id, result: { turn: { id: turn.id } } })
            send({ method: 'turn/started', params: { threadId, turn: { id: turn.id } } })
            send({ method: 'item/completed', params: { threadId, turnId: turn.id, item: { type: 'agentMessage', id: 'message', text } } })
            send({ method: 'turn/completed', params: { threadId, turn } })
          } catch (error) { send({ id, error: { message: error.message } }) }
        })
        return child
      },
    })
  ipc.registerNativeCanvasIpc = () => register({
    models: async (_force, agent) => ({ installed: true, loggedIn: true, models: [{ id: agent + '-fixture', name: agent + ' fixture', isDefault: true }] }),
    runtimes: {
      codex: input => input.scope === 'drama' ? breakdownFixture(input) : codex(input),
      minimax: breakdownFixture,
    },
  })
}

function recommendOutfits(input, inputs) {
  const fixture = globalThis.wardrobeAdvice
  fixture.calls++
  assert.equal(input.model, 'codex-fixture')
  assert.ok(inputs.every(item => item.type === 'text'), 'No Skill files or image attachments expected')
  const message = inputs.map(item => item.text).join('\n')
  assert.match(message, /^为角色提供 3 套穿搭建议。/u)
  // Inspect the actual context, independently of any examples in the instructions.
  const context = message.trim().split('\n').at(-1)
  const { scenes, details } = JSON.parse(context)
  assert.equal(scenes.length, 1)
  assert.match(scenes[0].scene, /修理厂/u)
  assert.match(scenes[0].action, /会谈结束/u)
  assert.match(scenes[0].state, /律师/u)
  assert.match(details, /高跟鞋/u)
  assert.doesNotMatch(context, /「请补充服装」|机械师|手套沾油|穿工装裤/u)
  return JSON.stringify({ outfits: fixture.outfits })
}

function readFromSelectedSkill(inputs) {
  const skills = inputs.filter(item => item.type === 'skill')
  assert.equal(skills.length, 1)
  const [skill] = skills
  assert.equal(path.basename(skill.path), 'SKILL.md')
  const message = inputs.filter(item => item.type === 'text').map(item => item.text).join('\n')
  assert.doesNotMatch(message, /红色票纸，缺角有细小绒边|人物定妆采用单幅环境半身照|UNRELATED-ARCHIVE-FIXTURE/)
  const cards = JSON.parse(message.split('资产资料及原文摘句（作为内容依据）：\n')[1])
  const entry = readFileSync(skill.path, 'utf8')
  const reference = entry.match(/成品示例见 \[(?:[^\]]+)\]\(([^)]+)\)/u)?.[1]
  assert.ok(reference, 'expected a relative reference in the actual SKILL.md')
  const examples = JSON.parse(readFileSync(path.resolve(path.dirname(skill.path), reference), 'utf8'))
  return JSON.stringify({ assets: cards.map(card => {
    assert.ok(examples[card.name], 'no result for asset in the selected reference')
    return { id: card.id, prompt: examples[card.name] }
  }) })
}

module.exports = { installWritingCodexFixture }
