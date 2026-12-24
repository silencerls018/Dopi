import path from 'node:path'
import fs from 'node:fs'
import { vi } from 'vitest'
import { resolveBoundWritingSkill, snapshotWritingSkill } from '../boundWritingSkills'
import { createDraftExecution } from '../draftExecution'
import type { NativeCanvasTurnInput } from '../runtime'
import { describeNativeSkill } from '../skillPackage'

export const entryMarker = 'Use references/rule.md to format the answer.'
export const referenceMarker = 'actual writing template read from disk'
export const writingReadTool = 'oxlyc_read_draft_skill'

export function bindFixtureBreakdownTurn(input: NativeCanvasTurnInput) {
  const skillDir = fs.mkdtempSync(path.join(input.projectRoot, 'master-table-'))
  const entry = path.join(skillDir, 'SKILL.md')
  fs.writeFileSync(entry, '---\nname: drama-master-table\ndescription: fixture\n---\nGenerate a scene table.')
  input.threadId = 'drama-draft-' + crypto.randomUUID()
  input.scope = 'drama'
  input.skills = [{ id: 'builtin:drama-master-table-1.7.1', name: 'drama-master-table', path: entry }]
  input.execution = createDraftExecution(input)
}

export function bindFixtureWritingSkill(input: NativeCanvasTurnInput) {
  vi.stubEnv('OXLYC_SETTINGS_DIR', path.join(input.projectRoot, 'fixture-settings'))
  const bound = snapshotWritingSkill(describeNativeSkill([
    { relativePath: 'SKILL.md', bytes: Buffer.from('---\nname: actual-writer\ndescription: writing fixture\n---\n' + entryMarker) },
    { relativePath: 'references/rule.md', bytes: Buffer.from(referenceMarker) },
  ], 'actual-writer'))
  input.skills = [resolveBoundWritingSkill(bound.id)]
}

export function bindFixtureWritingTurn(input: NativeCanvasTurnInput) {
  bindFixtureWritingSkill(input)
  const scope = createDraftExecution(input)
  input.execution = scope
  return scope
}

export async function readFixtureMcpResource(url: string, headers: Record<string, string>, file: string, meta?: Record<string, unknown>) {
  const result = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: writingReadTool, arguments: { path: file }, ...(meta && { _meta: meta }) },
  }) }).then(response => response.json())
  return JSON.parse(result.result.content[0].text).content as string
}
