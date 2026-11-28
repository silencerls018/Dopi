#!/usr/bin/env node
// 能力核 · CLI 传输（见 docs/archive/plan/2026-06-20-capability-core-headless-exposure.md §S5）。
//
// 纯 node 客户端。让外部 Claude Code / Codex 用 Bash 直接驱动 oxlyc。传输逻辑在 scripts/lib/oxlycClient.mjs
// （与 MCP server 共用单一真相源）。
//
// 用法：
//   node scripts/oxlyc.mjs status
//   node scripts/oxlyc.mjs models
//   node scripts/oxlyc.mjs projects
//   node scripts/oxlyc.mjs project create "我的项目"
//   node scripts/oxlyc.mjs canvas read <projectId>
//   node scripts/oxlyc.mjs canvas add <projectId> <kind> [prompt]
//   node scripts/oxlyc.mjs canvas connect <projectId> <sourceId> <targetId> [mode]
//   node scripts/oxlyc.mjs canvas prompt <projectId> <nodeId> "<prompt>"
//   node scripts/oxlyc.mjs canvas delete <projectId> <nodeId> [nodeId...]
//   node scripts/oxlyc.mjs generate <projectId> <vendor> <modelKey> <intent> "<prompt>"
import { invoke, readLiveInstance, readToken } from './lib/oxlycClient.mjs'

function parseArgs(argv) {
  const [group, ...rest] = argv
  switch (group) {
    case 'status': {
      const instance = readLiveInstance()
      return {
        local: true,
        value: { appOpen: Boolean(instance), endpoint: instance ? `127.0.0.1:${instance.port}` : null, hasToken: Boolean(readToken()) },
      }
    }
    case 'ping':
      return { method: 'ping', params: {} }
    case 'models':
      return { method: 'models.list', params: {} }
    case 'projects':
      return { method: 'project.list', params: {} }
    case 'project':
      if (rest[0] === 'create') return { method: 'project.create', params: rest[1] ? { name: rest[1] } : {} }
      break
    case 'canvas': {
      const [sub, projectId, ...args] = rest
      if (sub === 'read') return { method: 'canvas.read', params: { projectId } }
      if (sub === 'add') return { method: 'canvas.addNodes', params: { projectId, nodes: [{ kind: args[0] || 'text', prompt: args[1] }] } }
      if (sub === 'connect') return { method: 'canvas.connect', params: { projectId, connections: [{ source: args[0], target: args[1], mode: args[2] }] } }
      if (sub === 'prompt') return { method: 'canvas.setPrompt', params: { projectId, nodeId: args[0], prompt: args[1] } }
      if (sub === 'delete') return { method: 'canvas.deleteNodes', params: { projectId, nodeIds: args } }
      break
    }
    case 'generate': {
      const [projectId, vendor, modelKey, intent, prompt] = rest
      return { method: 'generate', params: { projectId, vendor, modelKey, intent: intent || 'image', prompt } }
    }
    default:
      break
  }
  return null
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2))
  if (!parsed) {
    process.stderr.write('未知命令。见文件头用法。\n')
    process.exit(2)
  }
  try {
    const result = parsed.local ? parsed.value : await invoke(parsed.method, parsed.params)
    process.stdout.write(JSON.stringify(result, null, 2) + '\n')
  } catch (error) {
    process.stderr.write(`错误：${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}

void main()
