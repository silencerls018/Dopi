import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const root = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-plans-'))
const entry = path.join(root, 'entry.cjs')
const analysis = { title: '重逢配乐方案', story_summary: '安静重逢的配乐需求', subtext: '以温暖音色展开', emotional_arc: ['克制', '温暖'],
  beat_map: [{ start_second: 0, end_second: 60, plot_truth: '建议的音乐阶段', music_requirement: '轻柔铺底' }],
  concept_options: [1, 2, 3].map(index => ({ name: ['留白钢琴', '温暖弦乐', '空灵氛围'][index - 1], fit_reason: '适合安静重逢的情绪',
    audio_direction: { genre_style: '极简', mood: '温暖', bpm: 70, instruments: ['钢琴'] }, search_queries: ['minimal piano'],
    generation_prompt: `Original direction ${index}: gentle cinematic instrumental.`, force_instrumental: true })) }
writeFileSync(entry, `
const { app, ipcMain } = require('electron');
app.on('browser-window-created',(_event,window)=>{window.show=()=>{};window.maximize=()=>{};window.focus=()=>{};window.hide()});
app.setPath('userData', ${JSON.stringify(root)}); app.setPath('sessionData', ${JSON.stringify(root)});
require('node:fs').mkdirSync(${JSON.stringify(path.join(root, '音乐'))}, {recursive:true}); app.setPath('music', ${JSON.stringify(path.join(root, '音乐'))});
globalThis.planCalls = []; globalThis.generatedCalls = [];
globalThis.favoriteAddCalls = 0; globalThis.favoriteAddMode = '';
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, action) => handle(channel, async (...args) => {
 if (channel === 'music:creative-favorites-add') {
  globalThis.favoriteAddCalls++;
  if (globalThis.favoriteAddMode === 'fail') return {ok:false,error:'测试保存失败'};
  if (globalThis.favoriteAddMode === 'wait') await new Promise(resolve => {globalThis.releaseFavorite = resolve});
 }
 return action(...args);
});
globalThis.storageProject = { projectId: 'A', projectDir: ${JSON.stringify(path.join(root, '项目A'))} };
globalThis.oxlycMusicIntegration = { storageContext: async () => globalThis.storageProject, credentials(kind) {
 return kind === 'analysis' ? {apiKey:'fixture-analysis',model:'fixture',protocol:'openai-compatible',endpoint:'https://analysis.fixture/v1/chat/completions'}
 : {apiKey:'fixture-music',model:'music_v2',endpoint:'https://music.fixture/v1/music'};
}};
ipcMain.handle('music:shared-settings',()=>({settings:{analysisApiMode:'general'},hasElevenLabsApiKey:true}));
ipcMain.handle('music:canvas-context',()=>({colorScheme:'dark'}));
const audio = Buffer.alloc(32044); audio.write('RIFF'); audio.writeUInt32LE(audio.length-8,4); audio.write('WAVEfmt ',8); audio.writeUInt32LE(16,16); audio.writeUInt16LE(1,20); audio.writeUInt16LE(1,22); audio.writeUInt32LE(8000,24); audio.writeUInt32LE(16000,28); audio.writeUInt16LE(2,32); audio.writeUInt16LE(16,34); audio.write('data',36); audio.writeUInt32LE(audio.length-44,40);
globalThis.fetch = async (url, options) => {
 if (String(url).startsWith('https://music.fixture/')) { globalThis.generatedCalls.push(JSON.parse(options.body)); await new Promise(resolve => { globalThis.releaseGeneration = resolve }); return new Response(audio); }
 if (!String(url).startsWith('https://analysis.fixture/')) throw new Error('External requests forbidden: '+url);
 if (require('node:fs').existsSync(${JSON.stringify(path.join(root, 'no-model.flag'))})) throw new Error('Model calls forbidden after restart');
 const prompt=JSON.parse(options.body).messages[1].content; globalThis.planCalls.push(prompt);
 const data=prompt.includes('你是配乐需求整理助手') ? {input_kind:'brief',intent:'安静重逢',assumptions:[],constraint_notes:[],reference_queries:[]} : ${JSON.stringify(analysis)};
 return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify(data)}}]});
};
require(${JSON.stringify(path.resolve('resources/music-workbench/main.js'))});
`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app, page
const errors = []
async function launch() {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
  page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(10000)
  await page.waitForLoadState('domcontentloaded')
  await page.waitForFunction(() => typeof musicPlansReady !== 'undefined')
  await page.evaluate(() => musicPlansReady)
}
const planFile = id => path.join(root, 'music-plans', `${id}.json`)
try {
  await launch()
  assert.equal(await page.locator('#compositionDirectionPicker').isVisible(), false)
  await page.locator('#script').fill('原始需求：安静重逢，不要鼓，不要人声。')
  await page.locator('#analyze').click()
  const directionFavorite = page.locator('.favorite-direction').nth(2)
  const directionFeedback = page.locator('.concept-card').nth(2).locator('.creative-save-feedback')
  await directionFavorite.waitFor()
  await page.locator('#generateTab').click()
  await page.locator('#compositionDirections button').first().click()
  assert.equal(await page.evaluate(() => approvedConcept), null, 'AI prompt selection needs no search direction approval')
  assert.match(await page.locator('#generationPrompt').inputValue(), /Original direction 1/)
  await page.locator('#directionsTab').click()
  const idleWidth = (await directionFavorite.boundingBox()).width
  await app.evaluate(() => { globalThis.favoriteAddMode = 'fail' })
  await directionFavorite.click()
  await page.waitForFunction(() => document.querySelectorAll('.creative-save-feedback')[2].dataset.state === 'error')
  assert.ok((await directionFeedback.innerText()).includes('收藏失败：测试保存失败'))
  assert.equal(await directionFavorite.getAttribute('aria-pressed'), 'false')
  assert.equal(await page.evaluate(() => creativeFavoriteItems.length), 0)
  await app.evaluate(() => { globalThis.favoriteAddMode = 'wait' })
  await directionFavorite.click()
  await page.waitForFunction(() => document.querySelectorAll('.favorite-direction')[2].getAttribute('aria-busy') === 'true')
  assert.equal((await directionFavorite.innerText()).trim(), '收藏中…')
  assert.ok(Math.abs((await directionFavorite.boundingBox()).width - idleWidth) < 1)
  await page.evaluate(() => document.dispatchEvent(new CustomEvent('music-favorite-direction', {
    detail: { workflowId: currentAnalysis.workflowId, directionId: 'direction_3', button: document.querySelectorAll('.favorite-direction')[2] },
  })))
  await app.evaluate(async () => {
    while (!globalThis.releaseFavorite) await new Promise(resolve => setTimeout(resolve, 10))
    globalThis.favoriteAddMode = ''; globalThis.releaseFavorite()
  })
  await page.waitForFunction(() => creativeFavoriteItems.length === 1)
  assert.equal(await directionFavorite.getAttribute('aria-pressed'), 'true')
  assert.equal((await directionFavorite.innerText()).trim(), '已收藏方向')
  assert.ok((await directionFeedback.innerText()).includes('已保存到「配乐方向」'))
  assert.ok(Math.abs((await directionFavorite.boundingBox()).width - idleWidth) < 1)
  assert.equal(await app.evaluate(() => globalThis.favoriteAddCalls), 2, 'An in-flight click must not submit twice')
  await page.locator('#script').fill('尚未提交的新需求')
  await page.evaluate(() => refreshCreativeFavorites())
  assert.equal(await directionFavorite.getAttribute('aria-pressed'), 'true', 'An unsent draft must not change the saved plan identity')
  await page.locator('#script').fill('原始需求：安静重逢，不要鼓，不要人声。')
  await page.screenshot({ path: path.join(root, 'favorite-direction-feedback.png') })
  const originalSize = await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0], size = window.getSize()
    window.setMinimumSize(440, 500); window.setSize(640, 800); return size
  })
  await directionFavorite.scrollIntoViewIfNeeded()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ path: path.join(root, 'favorite-direction-narrow.png') })
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), originalSize)
  await directionFeedback.getByRole('button', { name: '查看收藏' }).click()
  assert.equal(await page.locator('[data-favorite-kind="direction"]').getAttribute('aria-pressed'), 'true')
  await page.locator('#backToSearchResults').click()
  await page.locator('#directionsTab').click()
  await page.locator('.approve-concept').nth(1).click()
  const firstId = await page.evaluate(() => currentAnalysis.workflowId)
  await page.locator('#generateTab').click()
  const promptChoices = page.locator('#compositionDirections button')
  assert.equal(await promptChoices.count(), 3)
  assert.equal(await promptChoices.nth(1).getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('#chooseGenerationDirection').count(), 0)
  const searchState = await page.evaluate(() => ({ id: approvedConcept.id, query: selectedQuery(), revision: searchRevision }))
  await promptChoices.nth(2).click()
  assert.equal(await page.locator('#aiGeneration').isVisible(), true)
  assert.match(await page.locator('#generationPrompt').inputValue(), /Original direction 3/)
  const thirdEdit = 'Third direction edit: airy pads, no percussion.'
  await page.locator('#generationPrompt').fill(thirdEdit)
  await promptChoices.first().click()
  assert.match(await page.locator('#generationPrompt').inputValue(), /Original direction 1/)
  await promptChoices.nth(2).click()
  assert.equal(await page.locator('#generationPrompt').inputValue(), thirdEdit)
  assert.equal(await promptChoices.nth(2).getAttribute('aria-pressed'), 'true')
  assert.deepEqual(await page.evaluate(() => ({ id: approvedConcept.id, query: selectedQuery(), revision: searchRevision })), searchState)
  await page.evaluate(() => flushMusicPromptSaves())
  assert.equal(JSON.parse(readFileSync(planFile(firstId), 'utf8')).analysis.concept_options[2].generation_prompt, thirdEdit)
  await page.screenshot({ path: path.join(root, 'composition-direction-buttons.png') })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(640, 800))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ path: path.join(root, 'composition-direction-buttons-narrow.png') })
  await app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0].setSize(...size), originalSize)
  await page.evaluate(id => restoreMusicPlan(id), firstId)
  assert.equal(await page.locator('#generationPrompt').inputValue(), thirdEdit, 'AI selection is restored separately from the search direction')
  assert.equal(await page.evaluate(() => approvedConcept.id), 'direction_2')
  await page.locator('#restoreMusicPrompt').click()
  await promptChoices.nth(1).click()
  const original = await page.locator('#generationPrompt').inputValue()
  const edited = 'User edit: solo cello, slow and restrained, no drums, no vocals.'
  await page.locator('#generationPrompt').fill(edited)
  await page.evaluate(() => flushMusicPromptSaves())
  await page.locator('#generationDuration').fill('25')
  await app.evaluate(() => { globalThis.favoriteAddMode = 'fail' })
  await page.locator('#favoriteMusicPrompt').click()
  await page.waitForFunction(() => document.getElementById('promptFavoriteFeedback').dataset.state === 'error')
  assert.equal(await page.locator('#favoriteMusicPrompt').getAttribute('aria-pressed'), 'false')
  await app.evaluate(() => { globalThis.favoriteAddMode = '' })
  await page.locator('#favoriteMusicPrompt').click()
  await page.waitForFunction(() => creativeFavoriteItems.length === 2)
  assert.equal(await page.locator('#favoriteMusicPrompt').getAttribute('aria-pressed'), 'true')
  assert.equal((await page.locator('#favoriteMusicPrompt').innerText()).trim(), '已收藏提示词')
  assert.ok((await page.locator('#promptFavoriteFeedback').innerText()).includes('已保存到「AI 作曲提示词」· 25 秒'))
  await page.screenshot({ path: path.join(root, 'favorite-prompt-feedback.png') })
  await page.locator('#generationDuration').fill('26')
  assert.equal(await page.locator('#favoriteMusicPrompt').getAttribute('aria-pressed'), 'false')
  await page.locator('#generationDuration').fill('25')
  assert.equal(await page.locator('#favoriteMusicPrompt').getAttribute('aria-pressed'), 'true')
  await page.locator('#generationPrompt').fill(`${edited} New version.`)
  assert.equal(await page.locator('#favoriteMusicPrompt').getAttribute('aria-pressed'), 'false')
  await page.locator('#generationPrompt').fill(edited)
  assert.equal(await page.locator('#favoriteMusicPrompt').getAttribute('aria-pressed'), 'true')
  await page.evaluate(() => flushMusicPromptSaves())
  await page.locator('#favoriteMusicPrompt').click()
  assert.equal(await page.locator('[data-favorite-kind="prompt"]').getAttribute('aria-pressed'), 'true')
  assert.equal(await app.evaluate(() => globalThis.favoriteAddCalls), 4, 'A saved prompt opens its collection without duplicating it')
  await page.locator('#backToSearchResults').click()
  await page.locator('#generateTab').click()
  assert.equal(JSON.parse(readFileSync(planFile(firstId), 'utf8')).analysis.concept_options[1].generation_prompt, edited)
  await page.locator('#directionsTab').click(); await page.locator('.approve-concept').first().click(); await page.locator('#generateTab').click()
  assert.match(await page.locator('#generationPrompt').inputValue(), /Original direction 1/)
  await page.locator('#directionsTab').click(); await page.locator('.approve-concept').nth(1).click(); await page.locator('#generateTab').click()
  assert.equal(await page.locator('#generationPrompt').inputValue(), edited)
  await page.locator('#restoreMusicPrompt').click(); await page.evaluate(() => flushMusicPromptSaves())
  assert.equal(await page.locator('#generationPrompt').inputValue(), original)
  await page.locator('#generationPrompt').fill('')
  assert.equal(await page.locator('#generate').isEnabled(), false)
  await page.locator('#generationPrompt').fill(edited)
  await page.evaluate(() => flushMusicPromptSaves())
  const first = JSON.parse(readFileSync(planFile(firstId), 'utf8'))
  assert.equal(first.input.script, '原始需求：安静重逢，不要鼓，不要人声。')
  assert.equal(first.analysis.concept_options.length, 3)
  assert.equal(first.approvedId, 'direction_2')
  assert.ok(Number.isFinite(Date.parse(first.createdAt)))
  assert.equal(first.analysis.concept_options[1].original_generation_prompt, original)
  assert.equal(await app.evaluate(() => globalThis.planCalls.length), 1, 'Edits and direction switches must not replan')
  assert.equal(await app.evaluate(() => globalThis.generatedCalls.length), 0)
  // A second paid-planning result is a separate record, even with the same title.
  await page.locator('#script').fill('第二条原始需求：安静的雨夜。'); await page.locator('#analyze').click()
  await page.waitForFunction(id => currentAnalysis?.workflowId && currentAnalysis.workflowId !== id, firstId)
  const secondId = await page.evaluate(() => currentAnalysis.workflowId)
  assert.ok(existsSync(planFile(firstId)) && existsSync(planFile(secondId)))
  await page.locator('#openMusicPlans').click()
  await page.locator(`#musicPlanList [data-plan-id="${firstId}"] .plan-open`).click()
  assert.equal(await page.locator('#generationPrompt').inputValue(), edited)
  assert.equal(await page.locator('#script').inputValue(), first.input.script)
  // Save failure: keep an immediate local draft and replay it after restart.
  await app.evaluate(({ ipcMain }) => { ipcMain.removeHandler('music:plan-prompt'); ipcMain.handle('music:plan-prompt', () => ({ ok: false, error: 'Fixture write failure' })) })
  const recovered = `${edited} With soft pauses.`
  await page.locator('#generationPrompt').fill(recovered)
  assert.equal(await page.evaluate(() => flushMusicPromptSaves()), false)
  await page.locator('#retryMusicPromptSave').waitFor()
  assert.equal(JSON.parse(readFileSync(planFile(firstId), 'utf8')).analysis.concept_options[1].generation_prompt, edited)
  writeFileSync(path.join(root, 'no-model.flag'), 'No paid calls during recovery')
  await app.close(); await launch()
  assert.equal(await page.locator('#generationPrompt').inputValue(), recovered)
  assert.equal(await page.evaluate(() => flushMusicPromptSaves()), true)
  assert.equal(await page.evaluate(() => approvedConcept.id), 'direction_2')
  assert.equal(await page.locator('.favorite-direction').nth(2).getAttribute('aria-pressed'), 'true', 'Saved direction state survives restart')
  assert.equal(await app.evaluate(() => globalThis.planCalls.length), 0)
  assert.equal(await app.evaluate(() => globalThis.generatedCalls.length), 0)
  assert.equal(JSON.parse(readFileSync(planFile(firstId), 'utf8')).analysis.concept_options[1].generation_prompt, recovered)
  // Search history and an unsent brief draft coexist with the restored selected plan.
  const searchId = randomUUID(), searchRoot = path.join(root, 'search-history')
  mkdirSync(searchRoot)
  writeFileSync(path.join(searchRoot, `${searchId}.json`), JSON.stringify({ version: 1, id: searchId, createdAt: new Date().toISOString(), provider: 'pixabay',
    input: { provider: 'pixabay', query: 'quiet piano', previewOnly: true }, tracks: [{ id: 1, provider: 'pixabay', title: 'Offline search result' }], downloads: [], sources: [], index: -1, sourceFilter: 'all' }))
  writeFileSync(path.join(searchRoot, 'state.json'), JSON.stringify({ activeId: searchId }))
  await page.locator('#script').fill('尚未提交的新需求草稿')
  await page.evaluate(() => localStorage.setItem('music-maker:lastWorkspace', 'search'))
  await app.close(); await launch()
  await page.waitForFunction(id => currentSearchSession === id && !historyBusy, searchId)
  assert.equal(await page.locator('#script').inputValue(), '尚未提交的新需求草稿')
  assert.equal(await page.evaluate(() => approvedConcept.id), 'direction_2')
  await page.locator('#generateTab').click()
  assert.equal(await page.locator('#generationPrompt').inputValue(), recovered)
  assert.equal(await app.evaluate(() => globalThis.planCalls.length), 0)
  await page.locator('#generationDuration').fill('15'); await page.locator('#generate').click()
  await page.waitForFunction(() => generationPending)
  await app.evaluate(async (_electron, nextProject) => {
    while (!globalThis.releaseGeneration) await new Promise(resolve => setTimeout(resolve, 10))
    globalThis.storageProject = { projectId: 'B', projectDir: nextProject }; globalThis.releaseGeneration()
  }, path.join(root, '项目B'))
  await page.waitForFunction(() => Boolean(generatedFilePath) && !generationPending)
  assert.deepEqual(await app.evaluate(() => ({ prompt: globalThis.generatedCalls[0].prompt, duration: globalThis.generatedCalls[0].music_length_ms })), { prompt: recovered, duration: 15000 })
  const generated = await page.evaluate(() => generatedFilePath)
  assert.equal(path.dirname(generated), path.join(root, '音乐', 'AI生成'))
  assert.equal(await page.evaluate(async () => (await window.musicApp.getStorage()).root), path.join(root, '音乐'))
  await page.screenshot({ path: path.join(root, 'editable-prompt.png') })
  await page.locator('#openMusicPlans').click()
  await page.locator(`#musicPlanList [data-plan-id="${firstId}"] .plan-delete`).click()
  assert.equal(await page.locator('dialog[open]').count(), 0)
  await page.locator('#cancelMusicPlanDelete').click()
  assert.ok(existsSync(planFile(firstId)))
  await page.screenshot({ path: path.join(root, 'plan-history.png') })
  await page.locator(`#musicPlanList [data-plan-id="${firstId}"] .plan-delete`).click()
  await page.locator('#confirmMusicPlanDelete').click()
  await page.locator(`#musicPlanList [data-plan-id="${firstId}"]`).waitFor({ state: 'detached' })
  assert.equal(existsSync(planFile(firstId)), false)
  assert.ok(existsSync(planFile(secondId)) && existsSync(generated))
  assert.equal(JSON.parse(readFileSync(path.join(root, 'music-favorites.json'), 'utf8')).items.length, 1)
  // Verify pagination and narrow layout without generating more model output.
  for (let index = 0; index < 11; index++) {
    const id = randomUUID(), record = structuredClone(first)
    record.id = id; record.analysis.workflowId = id; record.analysis.title = `分页方案 ${index}`
    writeFileSync(planFile(id), JSON.stringify(record))
  }
  await page.locator('#openMusicPlans').click(); await page.locator('#musicPlansNext').click()
  assert.equal(await page.locator('#musicPlansPageNumber').innerText(), '2 / 2')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(480, 700))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await page.screenshot({ path: path.join(root, 'plans-narrow.png') })
  await app.close(); await launch()
  assert.equal(await page.evaluate(() => currentAnalysis), null, 'Deleting the active plan must not restore it or silently choose another')
  assert.equal(await app.evaluate(() => globalThis.planCalls.length + globalThis.generatedCalls.length), 0)
  // Both text types survive deleting their source plan and restarting the real renderer/main process.
  await page.locator('#openFavorites').click()
  await page.locator('[data-favorite-kind="direction"]').click()
  await page.locator('.creative-favorite-entry').waitFor()
  assert.match(await page.locator('.creative-favorite-entry').innerText(), /空灵氛围/)
  await page.screenshot({ path: path.join(root, 'favorite-directions.png') })
  await page.locator('.use-creative-favorite').click()
  await page.waitForFunction(() => approvedConcept?.id === 'direction_3')
  assert.match(await page.evaluate(() => approvedConcept.generation_prompt), /Original direction 3/)
  await page.locator('#openFavorites').click()
  await page.locator('[data-favorite-kind="prompt"]').click()
  await page.screenshot({ path: path.join(root, 'favorite-prompts.png') })
  await page.locator('.use-creative-favorite').click()
  await page.waitForFunction(() => document.getElementById('generationPrompt').value.startsWith('User edit:'))
  assert.equal(await page.locator('#generationPrompt').inputValue(), edited)
  assert.equal(await page.locator('#generationDuration').inputValue(), '25')
  assert.equal(await page.locator('#favoriteMusicPrompt').getAttribute('aria-pressed'), 'true', 'An existing saved prompt is recognized after reopening and using it')
  assert.equal(await app.evaluate(() => globalThis.planCalls.length + globalThis.generatedCalls.length), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  assert.deepEqual(errors, [])
  const searchDirectionBeforeFavorite = await page.evaluate(() => approvedConcept.id)
  await page.locator('#compositionDirections button').nth(2).click()
  await page.locator('#favoriteMusicPrompt').click()
  await page.waitForFunction(() => document.getElementById('favoriteMusicPrompt').getAttribute('aria-pressed') === 'true')
  const selectedFavorite = await page.evaluate(() => creativeSaveState('prompt').saved)
  assert.equal(selectedFavorite.directionId, 'direction_3', 'Favorite must use the AI direction, not the search direction')
  assert.match(selectedFavorite.snapshot.analysis.concept_options[2].generation_prompt, /Original direction 3/)
  assert.equal(await page.evaluate(() => approvedConcept.id), searchDirectionBeforeFavorite)
  const oldPrompts = await page.evaluate(() => currentAnalysis.concept_options.map(option => option.generation_prompt))
  await page.locator('#newMusicComposition').click()
  await page.locator('#generationPrompt').fill('Standalone draft: sparse piano, warm strings, no vocals.')
  await page.locator('#generationDuration').fill('18')
  assert.match(await page.locator('#compositionSource').innerText(), /独立草稿/)
  assert.equal(await page.locator('#generate').isEnabled(), true)
  await page.locator('#favoriteMusicPrompt').click()
  await page.waitForFunction(() => document.getElementById('favoriteMusicPrompt').getAttribute('aria-pressed') === 'true')
  assert.match(await page.locator('#promptFavoriteFeedback').innerText(), /已保存.*AI 作曲提示词/)
  assert.deepEqual(await page.evaluate(() => currentAnalysis.concept_options.map(option => option.generation_prompt)), oldPrompts)
  await page.locator('#openFavorites').click(); await page.locator('[data-favorite-kind="prompt"]').click()
  await page.locator('.creative-favorite-entry').filter({ hasText: '独立作曲提示词' }).locator('.use-creative-favorite').click()
  assert.equal(await page.locator('#generationPrompt').inputValue(), 'Standalone draft: sparse piano, warm strings, no vocals.')
  assert.equal(await page.locator('#generationDuration').inputValue(), '18')
  assert.equal(await app.evaluate(() => globalThis.planCalls.length + globalThis.generatedCalls.length), 0)
  assert.deepEqual(errors, [])
  await page.locator('#generate').click()
  assert.equal(await page.locator('#compositionDirections button:disabled').count(), 3)
  await app.evaluate(() => { if (globalThis.releaseGeneration) globalThis.releaseGeneration() })
  await page.waitForFunction(() => !generationPending)
  const manualCall = await app.evaluate(() => globalThis.generatedCalls.at(-1))
  assert.equal(manualCall.prompt, 'Standalone draft: sparse piano, warm strings, no vocals.')
  assert.equal(manualCall.music_length_ms, 18000)
  assert.equal(await app.evaluate(() => globalThis.planCalls.length), 0)
  assert.deepEqual(await page.evaluate(() => currentAnalysis.concept_options.map(option => option.generation_prompt)), oldPrompts)
  assert.equal(await page.locator('#approvedDirection').isVisible(), false)
  await page.screenshot({ path: path.join(root, 'independent-composition.png') })
  console.log('PASS: plans persist, edit, restore, recover drafts, submit edited prompts and delete without losing music;', root)
} finally { await app?.close() }
