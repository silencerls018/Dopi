import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { answerCrewFileQuestion, listCrewFileQuestions } from './crewFileChoice'

let root: string
let dir: string
let workspace: string
const id = 'a'.repeat(64)
const projectId = 'project-choice'
let options: Parameters<typeof listCrewFileQuestions>[1]
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-file-choice-'))
  workspace = path.join(root, 'workspace')
  fs.mkdirSync(workspace)
  const board = 'oxlyc-' + crypto.createHash('sha256').update(projectId).digest('hex').slice(0, 20)
  const boardDir = path.join(root, 'kanban', 'boards', board)
  dir = path.join(boardDir, 'file-decisions')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(boardDir, 'board.json'), JSON.stringify({ project_id: projectId, default_workdir: workspace }))
  fs.writeFileSync(path.join(dir, `${id}.request.json`), JSON.stringify({ schema: 'crew-file-choice/v1', id, projectId, taskId:'t_one', runId:7, purpose:'需要格式文件，是否已有？', createdAt:Date.now() }))
  options = { root, resolveProjectRoot: key => key === projectId ? workspace : null }
})
afterEach(() => { fs.rmSync(root, { recursive:true, force:true }) })

it('lists only live project questions and records a choice once', () => {
  expect(listCrewFileQuestions(projectId, options)).toHaveLength(1)
  expect(answerCrewFileQuestion({ projectId, id, choice:'skip' }, options)).toEqual({ ok:true })
  expect(listCrewFileQuestions(projectId, options)).toEqual([])
  expect(answerCrewFileQuestion({ projectId, id, choice:'missing' }, options).ok).toBe(false)
  expect(JSON.parse(fs.readFileSync(path.join(dir, `${id}.answer.json`), 'utf8')).choice).toBe('skip')
})

it('requires an existing location for have and resolves project-relative paths', () => {
  expect(answerCrewFileQuestion({ projectId, id, choice:'have' }, options).ok).toBe(false)
  expect(answerCrewFileQuestion({ projectId, id, choice:'have', location:'absent.md' }, options).ok).toBe(false)
  fs.writeFileSync(path.join(workspace, 'reference.md'), 'content')
  expect(answerCrewFileQuestion({ projectId, id, choice:'have', location:'reference.md' }, options).ok).toBe(true)
  const answer = JSON.parse(fs.readFileSync(path.join(dir, `${id}.answer.json`), 'utf8'))
  expect(answer.location).toBe(path.join(workspace, 'reference.md'))
  expect(answer.isDirectory).toBe(false)
})

it('rejects another project, traversal IDs, stale or closed questions', () => {
  expect(answerCrewFileQuestion({ projectId:'other', id, choice:'skip' }, options).ok).toBe(false)
  expect(answerCrewFileQuestion({ projectId, id:'../outside', choice:'skip' }, options).ok).toBe(false)
  const stale = { ...options, now: () => Date.now() + 20_000 }
  expect(listCrewFileQuestions(projectId, stale)).toEqual([])
  expect(answerCrewFileQuestion({ projectId, id, choice:'skip' }, stale).ok).toBe(false)
  fs.writeFileSync(path.join(dir, `${id}.closed`), '')
  expect(answerCrewFileQuestion({ projectId, id, choice:'skip' }, options).ok).toBe(false)
})
