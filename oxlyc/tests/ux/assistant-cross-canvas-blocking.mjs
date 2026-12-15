import assert from 'node:assert/strict'
import { invoke, readLiveInstance } from '../../scripts/lib/oxlycClient.mjs'

// Injected before loading the application. Keep the real model catalog, HTTP form
// construction, task polling, asset localization, spend grant and delivery ledger.
export function installBlockingProvider(session, png) {
  const state = global.blockingProvider = { forms: [], completedPolls: 0 }
  const fields = ['prompt', 'modelKey', 'quality', 'aspectRatio', 'detailLevel', 'imageCount', 'referenceImages']
  const formHtml = '<form id="ciForm">' + fields.map(name => '<input name="' + name + '"/>').join('') + '</form>'
  const html = (url, content) => ({ status: 200, finalUrl: 'https://fixture.invalid' + url, contentType: 'text/html', bytes: Buffer.from(content) })
  function card(done) {
    const prompt = state.forms.at(-1).prompt.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    return '<div class="cv-card ci-card"><span class="label label-default">#7901</span>'
      + '<span class="label label-info">GPT Image 2.5 Sunburst</span><span class="label label-success">' + (done ? '成功' : '排队') + '</span>'
      + '<div class="cv-card-prompt">' + prompt + '</div>'
      + (done ? '<a class="ci-thumb" href="data:image/png;base64,' + png.toString('base64') + '">下载</a><div class="ci-credits">积分 40</div>' : '') + '</div>'
  }
  session.ensureSixhomeSession = async () => {}
  session.sixhomeFetch = async (url, init) => {
    if (init.method === 'GET' && url === '/createimageTask/addorupdate') return html(url, formHtml)
    if (init.method === 'POST' && url === '/createimageTask/save') {
      state.forms.push(Object.fromEntries(new URLSearchParams(init.body)))
      return html('/createimageTask/list', card(false))
    }
    if (init.method === 'GET' && url === '/createimageTask/list') {
      if (state.forms.length) state.completedPolls++
      return html(url, state.forms.length ? card(true) : '<html>暂无任务</html>')
    }
    throw Error('Unexpected provider route ' + init.method + ' ' + url)
  }
}

// Raw /rpc clients may still run against a pre-upgrade main process. Prove the
// explicit old-API override using an ordinary empty node and a local provider.
export async function verifyExplicitRawRpcModel(app) {
  const page = await app.firstWindow()
  const projectId = 'sixhome-wire-qa'
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async id => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const snapshot = { nodes: [{ id: 'wire-image', kind: 'image', categoryId: 'shots', title: '站位图', prompt: '本地表单核验', position: { x: 100, y: 100 } }], edges: [], groups: [] }
    await window.oxlycDesktop.projects.create({ id, name: '供应商表单测试', version: 2, payload: { generationCanvas: snapshot,
      activeGenerationCanvasId: 'qa', generationCanvases: [{ id: 'qa', name: '01A', createdAt: 1, updatedAt: 1, snapshot }] } })
    location.hash = '/studio?projectId=' + id
  }, projectId)
  await page.reload()
  await page.locator('[data-node-id="wire-image"]').first().waitFor({ timeout: 45000 })
  assert.equal(readLiveInstance()?.pid, await app.evaluate(() => process.pid))
  const modelKey = 'gpt-image-2.5-sunburst'
  const output = await invoke('generate', { projectId, nodeId: 'wire-image', intent: 'image', vendor: 'sixhome', modelKey,
    prompt: '本地表单核验', params: { model: modelKey, resolution: '2160p', aspect_ratio: '16:9', detail_level: 'medium', count: 1 } })
  assert.equal(output.status, 'succeeded', JSON.stringify(output))
  const forms = await app.evaluate(() => global.blockingProvider.forms)
  assert.deepEqual(forms, [{ prompt: '本地表单核验', referenceImages: '[]', modelKey, quality: '2160p', aspectRatio: '16:9', detailLevel: 'medium', imageCount: '1' }])
  console.log('PASS · official invoke(generate) → running app /rpc → ordinary added node → 6home form modelKey=gpt-image-2.5-sunburst quality=2160p aspectRatio=16:9 imageCount=1 (one fixture POST)')
}

export async function verifyCrossCanvasBlocking(app) {
  const page = await app.firstWindow()
  const projectId = 'assistant-cross-canvas'
  const trigger = page.locator('.canvas-scene-switcher__trigger')
  const active = trigger.locator('.canvas-scene-switcher__name')
  await trigger.hover()
  await page.locator('.canvas-scene-menu').getByRole('menuitem', { name: '01A', exact: true }).click()
  await active.filter({ hasText: /^01A$/ }).waitFor()
  const launcher = page.locator('.generation-canvas-v2-assistant__launcher')
  if (await launcher.isVisible()) await launcher.click()
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const draftText='请给 01B 雨夜入场的视频镜头生成一张 16:9、2160p 的 6home 站位图。'
  const choose=page.getByRole('button',{name:'选站位图模型'})
  for (const ordinary of ['请列出画布节点', '给这场四个人走位的戏写分镜，生成视频。', '不用站位图，直接生成视频。']) {
    await input.fill(ordinary)
    assert.equal(await choose.count(),0,ordinary)
  }
  await input.fill(draftText)
  // Give the isolated test profile two platforms with image models, initially connecting only LibTV.
  await page.evaluate(async()=>{
    const api=window.oxlycDesktop.modelCatalog
    const rows=await api.listModelsAsync({kind:'image',enabled:true})
    const others=rows.filter(row=>!['libtv-live','sixhome'].includes(row.vendorKey))
    await api.setModelsEnabledAsync(others.map(({vendorKey,modelKey})=>({vendorKey,modelKey,enabled:false})))
    await api.upsertVendorApiKeyAsync('libtv-live',{apiKey:'libtv-session',enabled:true})
  })
  await choose.focus()
  await choose.press('Enter')
  const initialModel=page.getByRole('combobox',{name:'首图模型',exact:true})
  const editModel=page.getByRole('combobox',{name:'垫图改图模型',exact:true})
  await initialModel.waitFor()
  const modelFields=page.getByRole('group',{name:'站位图模型'})
  const listed=await initialModel.locator('option').evaluateAll(options=>options.map(option=>option.value).filter(Boolean).map(value=>JSON.parse(value)))
  assert.ok(listed.length && listed.every(([vendor])=>vendor==='libtv-live'))
  await page.evaluate(async()=>{
    await window.oxlycDesktop.modelCatalog.clearVendorApiKeyAsync('libtv-live')
    window.dispatchEvent(new Event('oxlyc-models-refresh'))
  })
  await modelFields.getByRole('status').filter({hasText:'暂无可用的站位图生图模型'}).waitFor()
  assert.equal(await modelFields.getByRole('combobox').count(),0)
  await page.evaluate(async()=>{
    await window.oxlycDesktop.modelCatalog.upsertVendorApiKeyAsync('sixhome',{apiKey:'sixhome-session',enabled:true})
    window.dispatchEvent(new Event('oxlyc-models-refresh'))
  })
  await initialModel.waitFor()
  assert.equal(await initialModel.inputValue(),'')
  assert.equal(await editModel.inputValue(),'')
  assert.match(await modelFields.innerText(),/选择会保存在本机，换场或重开后继续沿用/u)
  assert.doesNotMatch(await modelFields.innerText(),/推荐|默认组合/u)
  const byPhase=await page.evaluate(async()=>{
    const api=window.oxlycDesktop.modelCatalog
    const rows=await api.listModelsAsync({kind:'image',enabled:true,includeImageTaskKinds:true})
    return ['text_to_image','image_edit'].map(kind=>rows.filter(row=>row.imageTaskKinds?.includes(kind))
      .map(row=>JSON.stringify([row.vendorKey,row.modelKey])).sort())
  })
  for (const [i,select] of [initialModel,editModel].entries())
    assert.deepEqual(await select.locator('option').evaluateAll(options=>options.map(option=>option.value).filter(Boolean).sort()),byPhase[i])
  await initialModel.focus()
  await initialModel.press('Home')
  await initialModel.press('ArrowDown')
  assert.match(await input.inputValue(),/\n站位首图模型：/u)
  await page.waitForFunction(()=>!document.querySelector('.canvas-assistant__shot-models select')?.disabled)
  await initialModel.press('Home')
  assert.equal(await input.inputValue(),draftText)
  await initialModel.selectOption(JSON.stringify(['sixhome','gpt-image-2.5-sunburst']))
  const withChoice=await input.inputValue()
  assert.ok(withChoice.startsWith(draftText+'\n站位首图模型：') && withChoice.endsWith('[sixhome/gpt-image-2.5-sunburst]'))
  assert.equal(await editModel.inputValue(),'')
  assert.equal(await app.evaluate(() => global.blockingProvider.forms.length),0)
  const scenes = page.locator('.canvas-scene-menu')
  await trigger.hover()
  await scenes.getByRole('menuitem',{name:'01B',exact:true}).click()
  await active.filter({hasText:/^01B$/}).waitFor()
  assert.equal(await input.inputValue(),'')
  assert.equal(await choose.count(),0,'another canvas must not inherit the first shot model')
  const hermesDraft='请重做这场的站位图，保留我的附件。'
  await input.fill(hermesDraft)
  await page.getByLabel('添加聊天文件').setInputFiles({name:'站位备注.txt',mimeType:'text/plain',buffer:Buffer.from('位置参考')})
  const attached=page.locator('.canvas-assistant__composer').getByText('站位备注.txt',{exact:true})
  await attached.waitFor()
  await choose.click()
  assert.equal(await initialModel.inputValue(),JSON.stringify(['sixhome','gpt-image-2.5-sunburst']))
  await editModel.selectOption(JSON.stringify(['sixhome','gemini-3.0']))
  assert.equal(await initialModel.inputValue(),JSON.stringify(['sixhome','gpt-image-2.5-sunburst']))
  const editDraft=await input.inputValue()
  assert.ok(editDraft.startsWith(hermesDraft+'\n站位改图模型：') && editDraft.endsWith('[sixhome/gemini-3.0]'))
  assert.equal(await attached.count(),1)
  await trigger.hover()
  await scenes.getByRole('menuitem',{name:'01C',exact:true}).click()
  await active.filter({hasText:/^01C$/}).waitFor()
  assert.equal(await input.inputValue(),'','another Hermes canvas must not inherit this edit model')
  assert.equal(await attached.count(),0)
  await trigger.hover()
  await scenes.getByRole('menuitem',{name:'01B',exact:true}).click()
  await active.filter({hasText:/^01B$/}).waitFor()
  assert.equal(await input.inputValue(),editDraft)
  await attached.waitFor()
  await trigger.hover()
  await scenes.getByRole('menuitem',{name:'01A',exact:true}).click()
  await active.filter({hasText:/^01A$/}).waitFor()
  assert.equal(await input.inputValue(),withChoice)
  await page.getByRole('button', { name: '发送', exact: true }).click()
  await page.locator('.canvas-chat__waiting').getByText('WorkBuddy 等待测试回包', { exact: true }).waitFor()
  assert.equal(await input.inputValue(),'')
  assert.equal(await choose.count(),0)
  assert.deepEqual(await app.evaluate(() => global.connectWorkBuddyTools()), { projectId, canvasId: 'canvas-01a' })
  await active.evaluate(label => {
    const names = new Set([label.textContent])
    const observer = new MutationObserver(() => names.add(label.textContent))
    observer.observe(label, { characterData: true, subtree: true, childList: true })
    window.routingNamesDuringGeneration = () => { observer.disconnect(); return [...names] }
  })
  const call = (name, args) => app.evaluate(async (_, { name, args }) => {
    const result = await global.pendingWorkBuddy.tools.callTool(name, args)
    if (result.isError) throw Error(result.content[0].text)
    return JSON.parse(result.content[0].text)
  }, { name, args })
  let imageId, videoId, edgeId, deliveredUrl
  try {
    const target = await call('oxlyc_scene_canvas', { action: 'list', scene: '01B' })
    assert.equal(target.activeCanvasId, 'canvas-01a')
    const video = target.entries.find(row => row.kind === 'video' && row.title === '雨夜入场')
    videoId = video.id
    const { prompt: shot } = await call('oxlyc_read_canvas', { targetCanvasId: target.canvasId, nodeId: video.id })
    assert.match(shot, /01B 的更衣室门/u)
    await call('oxlyc_resolve_canvas_request', {
      userQuote: draftText, target: '01B 雨夜入场', effects: ['create', 'generate'], nodeIds: [video.id],
    })
    const prompt = '俯拍站位图。' + shot
    const modelKey = 'gpt-image-2.5-sunburst'
    const params = { resolution: '2160p', aspect_ratio: '16:9', detail_level: 'medium', count: 1 }
    const draft = { key: 'shot-blocking:' + video.id, title: '01B 雨夜入场站位图', kind: 'image', prompt, blockingForVideoNodeId: video.id, modelKey, params,
      shotBlockingCue: { actors: [{ name: 'NOAH', color: '红色', position: '门左', facing: '球门' }], appliesTo: '碰手套止' } }
    const place = { action: 'place', scene: target.canvasId, drafts: [draft] }
    const placed = await call('oxlyc_scene_canvas', place)
    assert.equal(placed.placed?.length, 1)
    imageId = placed.placed[0]
    const plan = page.getByRole('note', {name:'站位图生成计划'})
    await plan.waitFor()
    assert.match(await plan.innerText(), /雨夜入场[\s\S]*首图[\s\S]*GPT Image 2\.5 Sunburst/i)
    assert.match(await plan.innerText(), /后镜换位时[\s\S]*免费复用/u)
    const vendorName=await page.evaluate(async()=> (await window.oxlycDesktop.modelCatalog.listVendorsAsync()).find(v=>v.key==='sixhome')?.name?.trim() || 'sixhome')
    assert.ok((await plan.innerText()).includes('已保存的改图模型为 '+vendorName+' · Nano Banana Pro'))
    assert.equal(await plan.evaluate(el => el.closest('details') === null), true)
    const markedShot = await call('oxlyc_read_canvas', { targetCanvasId: target.canvasId, nodeId: video.id })
    assert.ok(markedShot.prompt.includes(shot))
    assert.match(markedShot.prompt, /本镜站位（逐镜线稿）：NOAH（线色：红色）位于门左，面向球门。/u)
    assert.match(markedShot.prompt, /成片沿用原造型，不显示线稿、姓名、色标或箭头。/u)
    const request = { targetCanvasId: target.canvasId, nodeId: imageId, blockingForVideoNodeId: video.id,
      vendor: 'sixhome', modelKey, params, intent: 'image', prompt }
    await assert.rejects(call('oxlyc_generate', { ...request, targetCanvasId: 'canvas-01c' }), /站位|找不到|不存在/u)
    assert.equal(await app.evaluate(() => global.blockingProvider.forms.length), 0)
    const generated = await call('oxlyc_generate', request)
    assert.equal(generated.status, 'succeeded', JSON.stringify(generated))
    assert.equal(generated.targetCanvasId, target.canvasId)
    assert.equal(generated.blockingForVideoNodeId, video.id)
    assert.equal(generated.nodeId, imageId)
    assert.ok(generated.delivery.id)
    assert.equal(await plan.count(), 1)
    assert.match(await plan.innerText(), /已授权提交，可能产生费用/u)
    const verified = await call('oxlyc_read_canvas', { targetCanvasId: target.canvasId, nodeId: imageId })
    assert.equal(verified.prompt, prompt + '\nNOAH（红色线）在门左，面向球门。')
    assert.equal(verified.targetCanvasId, target.canvasId)
    assert.deepEqual((await call('oxlyc_scene_canvas', place)).placed, [imageId])
    const replay = await call('oxlyc_generate', request)
    assert.equal(replay.status, 'succeeded')
    assert.equal(replay.delivery.id, generated.delivery.id)
    assert.deepEqual(replay.assets, generated.assets)
    const vendor = await app.evaluate(() => global.blockingProvider)
    const submittedPrompt = generated.assets[0].provenance.prompt
    assert.ok(submittedPrompt.includes(prompt))
    assert.equal(submittedPrompt.match(/NOAH（红色线）/gu)?.length, 1)
    assert.match(submittedPrompt, /白底二维彩色线稿/u)
    assert.deepEqual(vendor.forms, [{ modelKey, quality: '2160p', aspectRatio: '16:9', detailLevel: 'medium', imageCount: '1', prompt: submittedPrompt, referenceImages: '[]' }])
    assert.ok(vendor.completedPolls > 0)
    const doc = await page.evaluate(id => window.oxlycDesktop.projects.read(id), projectId)
    assert.equal(doc.payload.activeGenerationCanvasId, 'canvas-01a')
    const [a, b, c] = doc.payload.generationCanvases.map(canvas => canvas.snapshot.nodes)
    assert.deepEqual(a.map(node => node.id), ['origin-shot'])
    assert.deepEqual(c.map(node => [node.id, node.prompt]), [['shared-shot', '01C 的原始镜头。']])
    assert.equal(b.length, 3)
    const image = b.find(node => node.id === imageId)
    assert.equal(image.meta.blockingForVideoNodeId, video.id)
    assert.equal(image.status, 'success')
    assert.match(image.result.url, /^oxlyc-local:\/\//u)
    deliveredUrl = image.result.url
    const videoAfter = b.find(node => node.id === video.id)
    const roleLine = /\r?\n起止站位图：@\[asset:([^\]\r\n]+)\][^\r\n]*最终视频中不得出现。[^\r\n]*/gu
    assert.deepEqual([...videoAfter.prompt.matchAll(roleLine)].map(match => decodeURIComponent(match[1])), [deliveredUrl])
    assert.match(videoAfter.prompt, /起止站位图：[^\r\n]*碰手套止。NOAH（红色线）在门左，面向球门。/u)
    assert.equal(videoAfter.prompt.replace(roleLine, ''), shot + '\n\n[素材引用]', 'the delivered image caption replaces only the exact host-authored cue')
    const shotEdges = doc.payload.generationCanvases.find(scene => scene.id === target.canvasId).snapshot.edges
      .filter(edge => edge.source === imageId || edge.target === imageId)
    assert.equal(shotEdges.length, 1, 'a shared start/end image makes one material connection')
    assert.deepEqual([shotEdges[0].source, shotEdges[0].target, shotEdges[0].mode], [imageId, videoId, 'character_ref'])
    edgeId = shotEdges[0].id
    const pixels = await page.evaluate(async url => {
      const img = new Image()
      img.src = url
      await img.decode()
      return [img.naturalWidth, img.naturalHeight]
    }, image.result.url)
    assert.ok(pixels.every(n => n > 0))
    assert.deepEqual(await page.evaluate(() => window.routingNamesDuringGeneration()), ['01A'])
  } finally {
    await app.evaluate(() => { global.pendingWorkBuddy.endTools(); global.pendingWorkBuddy.finish('站位图已交付。') })
  }
  await page.getByText('站位图已交付。', { exact: true }).waitFor()
  assert.equal(await active.innerText(), '01A')
  const receipt = page.locator('.canvas-chat__result[data-reference-id="' + imageId + '"]')
  assert.match(await receipt.innerText(), /01B/u)
  await receipt.click()
  await active.filter({ hasText: /^01B$/ }).waitFor()
  await page.locator('[data-node-id="' + imageId + '"][data-selected="true"]').first().waitFor()
  const edge = page.locator('.generation-canvas-v2__edge[data-edge-id="' + edgeId + '"]')
  const hide = page.getByRole('button', {name:'隐藏连线', exact:true})
  const show = page.getByRole('button', {name:'显示连线', exact:true})
  if (await show.isVisible()) await show.click()
  await edge.waitFor()
  assert.deepEqual(await edge.evaluate(el => [el.dataset.sourceId,el.dataset.targetId,el.dataset.mode]), [imageId,videoId,'character_ref'])
  assert.equal(await page.locator('[data-blocking-link], [data-blocking-curve]').count(), 0)
  await hide.click()
  await edge.waitFor({state:'detached'})
  await show.click()
  await edge.waitFor()
  const selectedImage = page.locator('[data-node-id="' + imageId + '"][data-selected="true"]').first()
  const imageUsage = selectedImage.getByRole('region', {name:'镜头用途'})
  const videoLink = imageUsage.getByRole('button', {name:/定位到 .*雨夜入场.*起止站位/u})
  await videoLink.waitFor()
  assert.equal(await imageUsage.getByRole('button').count(), 1, 'a shared start and end has one use in this video')
  const assertClearEditor = async card => {
    const aligned = await card.evaluate(root => {
      const usage = root.querySelector('[data-shot-blocking-usage]').getBoundingClientRect()
      return ['.ProseMirror','[data-inline-generate]'].every(selector => {
        const control = root.querySelector(selector)?.getBoundingClientRect()
        return control && control.width > 0 && control.height > 0 && usage.bottom <= control.top + 1
      })
    })
    assert.ok(aligned, 'the usage row stays above both the prompt editor and generation controls')
  }
  await assertClearEditor(selectedImage)
  await videoLink.click()
  const selectedVideo = page.locator('[data-node-id="' + videoId + '"][data-selected="true"]').first()
  await selectedVideo.waitFor()
  const imageLink = selectedVideo.getByRole('region',{name:'站位参考'}).getByRole('button',{name:/定位到 .*站位.*起止站位/u})
  await imageLink.waitFor()
  await assertClearEditor(selectedVideo)
  await imageLink.click()
  await selectedImage.waitFor()
  await videoLink.click()
  await selectedVideo.waitFor()
  const editor = selectedVideo.locator('.ProseMirror')
  if (!await editor.isVisible()) await selectedVideo.locator('.generation-canvas-v2-node__preview').click()
  const chip = editor.locator('[data-asset-mention][role="button"]')
  await chip.waitFor()
  assert.equal(await chip.count(), 1, 'the single still start/end image has one native editor chip')
  await chip.click()
  const viewer = page.locator('.image-preview-dialog[role="dialog"]')
  const displayed = viewer.locator('img.image-preview-dialog__image')
  await displayed.waitFor()
  await displayed.evaluate(img => img.decode())
  assert.equal(await displayed.getAttribute('src'), deliveredUrl)
  assert.ok(await displayed.evaluate(img => img.naturalWidth > 0 && img.naturalHeight > 0))
  await viewer.locator('.image-preview-dialog__close').click()
  await viewer.waitFor({state:'hidden'})
  await page.getByRole('button', {name:'适应视图',exact:true}).click()
  const hit = edge.getByRole('button')
  await hit.waitFor()
  // Like a pointer user, select an exposed segment. The scissors then appear at that exact spot.
  const point = await page.waitForFunction(edgeId => {
    const svgPath = [...document.querySelectorAll('.generation-canvas-v2__edge[data-edge-id]')]
      .find(group => group.dataset.edgeId === edgeId)?.querySelector('.generation-canvas-v2__edge-hit')
    const matrix = svgPath?.getScreenCTM()
    if (!matrix || svgPath.closest('[data-viewport-moving="true"]')) return null
    for (const fraction of [.5,.45,.55,.4,.6,.35,.65,.3,.7,.25,.75,.2,.8,.15,.85]) {
      const p = svgPath.getPointAtLength(svgPath.getTotalLength()*fraction).matrixTransform(matrix)
      if (document.elementFromPoint(p.x,p.y) === svgPath) return {x:p.x,y:p.y}
    }
    return null
  },edgeId)
  const {x,y} = await point.jsonValue()
  await page.mouse.click(x,y)
  await page.locator('.generation-canvas-v2__edge-control[data-edge-id="' + edgeId + '"]').click()
  await edge.waitFor({state:'detached'})
  await page.waitForFunction(async ({projectId, edgeId}) => {
    const doc = await window.oxlycDesktop.projects.read(projectId)
    return !doc.payload.generationCanvases.find(scene => scene.id === 'canvas-01b').snapshot.edges.some(edge => edge.id === edgeId)
  }, {projectId,edgeId})
  await page.reload()
  await active.filter({ hasText: /^01B$/ }).waitFor()
  await page.locator('[data-node-id="' + imageId + '"]').first().waitFor()
  assert.equal(await page.locator('.generation-canvas-v2__edge[data-source-id="' + imageId + '"][data-target-id="' + videoId + '"]').count(), 0)
  console.log('PASS · 选中站位图可见镜头用途并往返定位，视频 @ 打开交付原图，普通参考边可隐藏、显示和剪断，重开后保留断线')
}

export async function verifyRestartedShotModelPicker(app) {
  const page=await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(()=>{location.hash='/studio?projectId=assistant-cross-canvas'})
  await page.reload()
  await page.locator('[data-node-id="shared-shot"]').first().waitFor({timeout:45000})
  const launcher=page.locator('.generation-canvas-v2-assistant__launcher')
  if (await launcher.isVisible()) await launcher.click()
  const input=page.getByRole('textbox',{name:'画布助手输入'})
  const choose=page.getByRole('button',{name:'选站位图模型'})
  await input.fill('用已有站位图生成视频。')
  assert.equal(await choose.count(),0)
  await input.fill('我想选一下站位图模型')
  await choose.click()
  const initial=page.getByRole('combobox',{name:'首图模型',exact:true})
  const edit=page.getByRole('combobox',{name:'垫图改图模型',exact:true})
  await initial.waitFor()
  assert.equal(await initial.inputValue(),JSON.stringify(['sixhome','gpt-image-2.5-sunburst']))
  assert.equal(await edit.inputValue(),JSON.stringify(['sixhome','gemini-3.0']))
  await choose.click()
  await page.evaluate(()=>window.oxlycDesktop.modelCatalog.setModelsEnabledAsync([{vendorKey:'sixhome',modelKey:'gemini-3.0',enabled:false}]))
  await choose.click()
  await edit.waitFor()
  assert.equal(await edit.inputValue(),'')
  assert.equal(await edit.locator('option').evaluateAll(options=>options.some(option=>option.value===JSON.stringify(['sixhome','gemini-3.0']))),false)
  await page.getByText(/之前选择的模型已不可用，请重新选择/u).waitFor()
  assert.equal(await initial.inputValue(),JSON.stringify(['sixhome','gpt-image-2.5-sunburst']))
  assert.equal(await app.evaluate(()=>global.blockingProvider.forms.length),0)
  console.log('PASS · 初次两栏为空，已选模型跨画布、客户端和进程重启保留；禁用后提示重新选择，另一阶段沿用原模型')

  await page.locator('.canvas-scene-switcher__trigger').hover()
  await page.locator('.canvas-scene-menu').getByRole('menuitem',{name:'01A',exact:true}).click()
  await input.fill('请画站位图，先让我选模型。')
  await page.getByRole('button',{name:'发送',exact:true}).click()
  await page.locator('.canvas-chat__waiting').getByText('WorkBuddy 等待测试回包',{exact:true}).waitFor()
  await app.evaluate(async()=>{
    global.connectWorkBuddyTools()
    const reply=await global.pendingWorkBuddy.tools.callTool('oxlyc_ask_user',{
      projectId:'assistant-cross-canvas',question:'这次站位首图用哪个模型？',
      options:[{id:'a',label:'虚构一',value:'虚构一'},{id:'b',label:'虚构二',value:'虚构二'}],
    })
    if(reply.isError) throw Error(reply.content[0].text)
    global.pendingWorkBuddy.endTools()
    global.pendingWorkBuddy.finish('请选择首图模型。')
  })
  const card=page.getByRole('region',{name:'选择站位图首图模型'})
  const refreshed=card.getByRole('combobox',{name:'首图模型',exact:true})
  await refreshed.waitFor()
  assert.doesNotMatch(await card.innerText(),/虚构/u)
  await page.evaluate(async()=>{
    await window.oxlycDesktop.modelCatalog.clearVendorApiKeyAsync('sixhome')
    window.dispatchEvent(new Event('oxlyc-models-refresh'))
  })
  await card.getByRole('status').filter({hasText:'当前没有可用于首图的已连接模型'}).waitFor()
  assert.equal(await card.getByRole('combobox',{name:'首图模型',exact:true}).count(),0)
  assert.equal(await card.getByRole('button',{name:'使用所选模型并继续',disabled:false}).count(),0)
  await page.evaluate(async()=>{
    await window.oxlycDesktop.modelCatalog.upsertVendorApiKeyAsync('libtv-live',{apiKey:'libtv-session',enabled:true})
    window.dispatchEvent(new Event('oxlyc-models-refresh'))
  })
  await refreshed.waitFor()
  const values=await refreshed.locator('option').evaluateAll(options=>options.map(option=>option.value).filter(Boolean))
  assert.ok(values.length && values.every(value=>JSON.parse(value)[0]==='libtv-live'))
  console.log('PASS · 聊天选择卡仅显示已连接模型，断开时清空并提示，换平台后可选择 LibTV 生图模型')
}
