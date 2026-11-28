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
          if (method !== 'turn/start') {
            const result = ({
              'config/read': { config: {} }, 'environment/status': { status: 'ready' },
              'thread/start': { thread: { id: 'fixture-chat' } }, 'thread/resume': { thread: { id: 'fixture-chat' } },
            })[method] || {}
            send({ id, result })
            return
          }
          try {
            const text = readFromSelectedSkill(params.input)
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
