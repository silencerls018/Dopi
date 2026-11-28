import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { publishSkillDraft, readPendingSkillDraft, saveSkillDraft } from './draftStore'
import { readDramaDocument, writeDramaDocument } from './libraryStore'

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'drama-draft-store-')) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

it('preserves another window’s newer draft and publishes the reviewed revision only once', () => {
  const r1 = saveSkillDraft(root, 'p', 0, { completed: 1 })
  const r2 = saveSkillDraft(root, 'p', r1, { completed: 2 })
  expect(() => publishSkillDraft(root, 'p', 0, { completedSkillDraftRevision: r1 }, r1)).toThrow('已变化')
  expect(readDramaDocument(root, 'p').document).toBeNull()
  expect(readPendingSkillDraft(root, 'p').value).toEqual({ completed: 2 })
  const doc = { completedSkillDraftRevision: r2 }
  expect(publishSkillDraft(root, 'p', 0, doc, r2)).toEqual({ ok: true, revision: 1 })
  expect(readPendingSkillDraft(root, 'p').value).toBeNull()
  expect(() => publishSkillDraft(root, 'p', 1, doc, r2)).toThrow('已变化')
})

it('honors a published receipt after an interruption before draft cleanup', () => {
  saveSkillDraft(root, 'p', 0, { completed: 4 })
  writeDramaDocument(root, 'p', 0, { completedSkillDraftRevision: 1 })
  expect(readPendingSkillDraft(root, 'p')).toEqual({ revision: 1, value: null })
  saveSkillDraft(root, 'p', 1, { completed: 0 })
  expect(readPendingSkillDraft(root, 'p').value).toEqual({ completed: 0 })
})
