import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { studioControls } from './drama-portrait-studio.mjs'

// Inject only into the isolated Electron main. Keep the actual chat IPC, Runs
// request construction, project-scoped package reader and preview persistence.
export function installHermesWritingFixture(ipcMain, require, electronDir) {
  const chat = require(electronDir + '/ai/hermes/agentChatIpc.js')
  // Capability lookup normally starts the Hermes gateway even for a synthetic model.
  require(electronDir + '/bots/globalBotReasoning.js').globalReasoningChoices = async () => ({ state: 'unsupported', options: ['default'] })
  const state = globalThis.hermesWriting = { reads: [], runs: [], blocked: [] }
  const register = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, handler) => {
    if (['oxlyc:tasks:grant-spend', 'oxlyc:tasks:run', 'oxlyc:native-canvas:start',
      'oxlyc:drama-assets:write-with-api', 'oxlyc:drama-assets:run-api'].includes(channel)) {
      return register(channel, () => {
        state.blocked.push(channel)
        throw Error('Offline preview must use only the Hermes fixture')
      })
    }
    if (channel !== 'oxlyc:drama-assets:read-writing-file') return register(channel, handler)
    return register(channel, (event, ...args) => {
      state.reads.push(args.slice(0, 3))
      return handler(event, ...args)
    })
  }
  const client = {
    assertCompatible: async () => ({ toolsets: [] }),
    stopRun: async runId => {
      // Report cancellation, but deliberately return the original late stream result.
      state.stopped = runId
      return { object: 'hermes.run', runId, status: 'stopping' }
    },
    startRun: async ({ input, instructions, sessionKey, model, projectId, toolMode }) => {
      state.runs.push({ input, instructions, sessionKey, model, projectId, toolMode })
      return { runId: String(state.runs.length), status: 'started' }
    },
    streamRun: async runId => {
      const { input, toolMode } = state.runs[Number(runId) - 1]
      if (input.includes('微调现有图片提示词。')) {
        state.waiting = runId
        await new Promise(resolve => { globalThis.releaseHermesRevision = () => resolve() })
        state.waiting = null
        return { object: 'hermes.run', runId, status: 'completed',
          output: JSON.stringify({ edits: [{ from: '烫金', to: '烫银' }] }) }
      }
      // Reproduce the old provider response when the model has to invoke a tool itself.
      const output = toolMode !== 'disabled'
        ? '<｜｜DSML｜｜ calls><｜｜DSML｜｜ invoke name="oxlyc_load_canvas_skill"></｜｜DSML｜｜ invoke></｜｜DSML｜｜ calls>'
        : input.includes('PAPER-FOIL-19') ? '棉纸邀请函，压凹烫金字。\n--ar 3:2' : '{"readSkillFile":"references/gilt.md"}'
      return { object: 'hermes.run', runId, status: 'completed', output }
    },
  }
  const registerChat = chat.registerHermesAgentChatIpc
  chat.registerHermesAgentChatIpc = deps => registerChat({
    ...deps, createClient: () => client, createBotClient: () => client, createRoleClient: () => client,
    ensureCanvasProfile: () => 'canvas-offline-writing',
    directTextFallback: () => { state.blocked.push('directTextFallback'); throw Error('Blocked fallback') },
  })
}

export async function verifyHermesWriting({ app, page, pageErrors, defaultDirectory, temp, sample }) {
  const project = 'drama-ui-test'
  const skill = 'foil-paper', folder = path.join(defaultDirectory, skill)
  const entry = ['---', 'name: ' + skill, 'description: 写词预览验收', '---',
    'A'.repeat(16000), '🎨 参考 references/gilt.md，保留排版。'].join('\n')
  mkdirSync(path.join(folder, 'references'), { recursive: true })
  writeFileSync(path.join(folder, 'SKILL.md'), entry)
  writeFileSync(path.join(folder, 'references', 'gilt.md'), 'PAPER-FOIL-19')
  writeFileSync(path.join(folder, 'references', 'unused.md'), 'DO-NOT-SEND-ARCHIVE')
  const { importDramaMasterTable } = await import('../../dist-electron/shared/drama/model.js')
  const name = '烫金慈善晚宴邀请函'
  const library = importDramaMasterTable({ ...sample, assets: { ...sample.assets, 道具资产: [[name, '1-1', '']] },
    rows: sample.rows.map(row => ({ ...row, props: [name] })) }, undefined, true)
  const assetId = library.assets.find(asset => asset.name === name).id
  const chosen = await page.evaluate(async ({ project, library, skill }) => {
    const api = window.oxlycDesktop.dramaAssets
    const id = (await api.listWritingSkills(project)).entries.find(item => item.name === skill).id
    await api.setWritingDefault(project, id)
    const current = await api.read(project)
    const result = await api.write(project, current.revision, { version: 1, library, generation: {}, layout: {} })
    if (!result.ok) throw Error('Failed to seed preview library')
    return id
  }, { project, library, skill })
  const opened = page.waitForEvent('popup')
  await page.getByRole('button', { name: '全剧资产库', exact: true }).click()
  const child = await opened
  child.on('pageerror', error => pageErrors.push(error.message))
  child.setDefaultTimeout(25000)
  const lib = child.locator('dialog.drama-workspace')
  await lib.getByRole('button', { name: '查看 ' + name, exact: true }).click()
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  const plan = lib.getByRole('region', { name: '批量出图计划', exact: true })
  const studio = studioControls(plan)
  await studio.source.getByText(skill, { exact: true }).waitFor()
  const picker = await studio.openWriter()
  await picker.getByRole('group', { name: '写词智能体' }).getByRole('button', { name: /Hermes/ }).click()
  await picker.getByRole('group', { name: 'Hermes 使用的文本模型' }).getByRole('button', { name: /deepseek-flash/ }).click()
  await plan.locator('.node-inline-composer__model').click()
  await lib.locator('.drama-parameter-popovers').getByRole('option', { name: /参数验收单图/ }).click()
  await studio.preview.click()
  const review = lib.getByRole('region', { name: '确认生图提示词', exact: true })
  const error = plan.getByText(/预览未完成/)
  await review.or(error).first().waitFor()
  if (await error.isVisible()) throw Error(await error.innerText())
  const expected = '棉纸邀请函，压凹烫金字。\n--ar 3:2'
  const preview = review.getByRole('region', { name: '提示词预览', exact: true })
  const field = preview.getByRole('textbox', { name: '成品提示词', exact: true })
  assert.equal(await field.inputValue(), expected)
  assert.equal(await preview.locator('textarea').count(), 1)
  await review.screenshot({ path: path.join(temp, 'hermes-writing.png') })
  const { runs, reads, blocked } = await app.evaluate(() => globalThis.hermesWriting)
  assert.deepEqual(blocked, [])
  assert.equal(reads.length, 2)
  assert.match(reads[0][1], /^writing-bound:[0-9a-f]{64}$/)
  assert.deepEqual(reads, ['SKILL.md', 'references/gilt.md'].map(file => [project, reads[0][1], file]))
  assert.equal(runs.length, 2)
  for (const run of runs) {
    assert.equal(run.projectId, project)
    assert.equal(run.model, 'deepseek-flash')
    assert.equal(run.toolMode, 'disabled')
    assert.equal(run.sessionKey, runs[0].sessionKey)
    assert.match(run.sessionKey, /:drama-draft-/)
    assert.ok(run.input.includes(entry))
    assert.ok(run.input.includes(name))
    assert.doesNotMatch(run.input, /DO-NOT-SEND-ARCHIVE/)
    assert.doesNotMatch(run.instructions, /oxlyc_load_canvas_skill/)
  }
  assert.doesNotMatch(runs[0].input, /PAPER-FOIL-19/)
  assert.match(runs[1].input, /PAPER-FOIL-19/)
  const read = () => page.evaluate(async id => (await window.oxlycDesktop.dramaAssets.read(id)).document, project)
  assert.equal((await read()).preparedImageWritingBySkill[assetId][chosen].prompt, expected)

  // Two identical words in a manually edited body. Only the second is selected.
  const manual = '保留烫金边框。\n' + expected
  const instruction = '只把这里换成烫银'
  const bar = preview.getByRole('group', { name: '画布助手改词', exact: true })
  const ask = bar.getByRole('textbox', { name: '改词要求', exact: true })
  const confirm = review.getByRole('button', { name: '确认生成 1 项', exact: true })
  const waitForRequest = async (id, key = 'waiting') => {
    const deadline = Date.now() + 10000
    while (await app.evaluate((_, key) => globalThis.hermesWriting[key], key) !== id) {
      if (Date.now() > deadline) throw new Error('Timed out waiting for simulated revision ' + key)
      await new Promise(resolve => setTimeout(resolve, 30))
    }
  }
  await field.fill(manual)
  assert.ok(await confirm.isEnabled())
  await field.evaluate(el => {
    el.focus()
    const start = el.value.lastIndexOf('烫金')
    el.setSelectionRange(start, start + 2)
  })
  await bar.getByRole('button', { name: '取消选区', exact: true }).waitFor()
  await ask.fill(instruction)
  assert.ok(await confirm.isDisabled(), 'An unsent edit cannot submit the old prompt')
  assert.equal(await app.evaluate(() => globalThis.hermesWriting.runs.length), 2)
  await bar.getByRole('button', { name: '改词', exact: true }).click()
  await bar.getByRole('button', { name: '取消改词', exact: true }).waitFor()
  assert.ok(await confirm.isDisabled(), 'An in-flight edit cannot submit the old prompt')
  assert.equal(await field.inputValue(), manual)
  await waitForRequest('3')
  await app.evaluate(() => globalThis.releaseHermesRevision())
  const undo = bar.getByRole('button', { name: '撤销改词', exact: true })
  const issue = bar.getByRole('alert')
  await undo.or(issue).first().waitFor()
  if (await issue.isVisible()) throw Error(await issue.innerText())
  assert.equal(await field.inputValue(), manual.replace('压凹烫金', '压凹烫银'))
  assert.equal(await ask.inputValue(), '')
  assert.ok(await confirm.isEnabled())
  assert.equal(await bar.locator('del').innerText(), '烫金')
  assert.equal(await bar.locator('ins').innerText(), '烫银')
  await review.screenshot({ path: path.join(temp, 'hermes-revision.png') })
  await undo.click()
  assert.equal(await field.inputValue(), manual, 'Undo preserves prior manual changes')
  assert.ok(await confirm.isEnabled())
  const after = await app.evaluate(() => globalThis.hermesWriting)
  assert.deepEqual(after.blocked, [])
  assert.deepEqual(after.reads, reads, 'Local revisions do not rerun the writing Skill')
  assert.equal(after.runs.length, 3)
  const revision = after.runs[2]
  assert.equal(revision.projectId, project)
  assert.equal(revision.model, 'deepseek-flash')
  assert.equal(revision.toolMode, 'disabled')
  assert.notEqual(revision.sessionKey, runs[0].sessionKey)
  assert.doesNotMatch(revision.input, /PAPER-FOIL-19|DO-NOT-SEND-ARCHIVE|A{16000}/)
  const start = manual.lastIndexOf('烫金')
  assert.deepEqual(JSON.parse(revision.input.trim().split('\n').at(-1)), {
    instruction, editable: '烫金', before: manual.slice(0, start), after: manual.slice(start + 2),
  })
  assert.equal((await read()).preparedImageWritingBySkill[assetId][chosen].prompt, expected)
  await review.getByRole('button', { name: '返回调整', exact: true }).click()
  const stored = studio.saved.getByRole('textbox', { name: '已保存的提示词', exact: true })
  assert.equal(await stored.inputValue(), manual)
  await studio.choose('直接使用资产卡现有提示词')
  assert.equal(await stored.count(), 0)
  await studio.choose(skill)
  assert.equal(await stored.inputValue(), manual)
  await plan.getByRole('button', { name: '关闭', exact: true }).click()
  await lib.getByRole('button', { name: '查看 ' + name, exact: true }).click()
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  assert.equal(await stored.inputValue(), manual)
  assert.equal((await read()).preparedImageWritingBySkill[assetId][chosen].prompt, expected)
  // Give the new draft a single unambiguous anchor. A late answer would change it
  // if the editor did not invalidate the pending request on manual typing.
  const savedBar = studio.saved.getByRole('group', { name: '画布助手改词', exact: true })
  const savedAsk = savedBar.getByRole('textbox', { name: '改词要求', exact: true })
  const before = '天鹅绒信封，' + expected
  const latest = '新增手写落款。' + before
  await stored.fill(before)
  await savedAsk.fill('烫金改成烫银')
  await savedAsk.press('Enter')
  await waitForRequest('4')
  try {
    await stored.fill(latest)
    await waitForRequest('4', 'stopped')
    await savedBar.getByRole('button', { name: '取消改词', exact: true }).waitFor({ state: 'hidden', timeout: 5000 })
  } finally {
    await app.evaluate(() => globalThis.releaseHermesRevision())
  }
  await waitForRequest(null)
  await savedBar.getByRole('button', { name: '清空改词要求', exact: true }).click()
  assert.equal(await stored.inputValue(), latest)
  await plan.getByRole('button', { name: '关闭', exact: true }).click()
  await lib.getByRole('button', { name: '查看 ' + name, exact: true }).click()
  await lib.getByRole('button', { name: '生成图片', exact: true }).click()
  assert.equal(await stored.inputValue(), latest)
  assert.equal((await read()).preparedImageWritingBySkill[assetId][chosen].prompt, expected)
  assert.deepEqual(await app.evaluate(() => globalThis.hermesWriting.blocked), [])
  console.log('Verified offline Hermes writing, selected revision, undo, late response after manual edit, draft restoration, original preserved and zero generation tasks.', temp)
}
