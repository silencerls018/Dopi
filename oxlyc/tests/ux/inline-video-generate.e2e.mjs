import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import {withProductionFixture} from './productionFixture.mjs'

// Optionally replay a saved canvas in the isolated browser. Nothing installs an Electron/provider connection.
const [file,sceneName,nodeId,check] = process.argv.slice(2)
let scenario
if (file) {
  const project=JSON.parse((await fs.readFile(file,'utf8')).replace(/^\uFEFF/,''))
  const canvas=project.payload.generationCanvases.find(c=>c.name===sceneName)
  assert.ok(canvas?.snapshot.nodes.find(n=>n.id===nodeId && n.kind==='video'),'Target video missing')
  scenario={projectId:project.id,nodeId,canvas:{id:canvas.id,name:canvas.name,snapshot:{nodes:canvas.snapshot.nodes,edges:canvas.snapshot.edges,groups:[]}}}
} else {
  const urls=['actor','scene','coach','opening','finish'].map(n=>'oxlyc-local://asset/fixture/05A/images/'+n+'.png')
  const meta={modelKey:'seedance-2.5',modelVendor:'sixhome',vendor:'sixhome',archetype:{id:'sixhome-video',modeId:'reference'},inlineComposerWidth:520}
  const video={id:'shot',title:'N13',kind:'video',status:'idle',position:{x:0,y:0},meta,prompt:'[素材引用]\n'+urls.map(url=>'@[asset:'+encodeURIComponent(url)+']').join('\n')+'\n[正文]\n走过大厅。'}
  const nodes=[video,...urls.slice(3).map((url,i)=>({id:'draw'+i,title:'站位',kind:'image',position:{x:0,y:0},
    meta:{blockingForVideoNodeId:'v'+i,sceneDraftKey:'shot-blocking:v'+i},result:{type:'image',url,id:'r'+i}}))]
  scenario={projectId:'fixture',nodeId:video.id,canvas:{id:'scene',name:'05A',snapshot:{nodes,edges:[],groups:[]}}}
}
const target=scenario.canvas.snapshot.nodes.find(n=>n.id===scenario.nodeId)
const mentions=[...target.prompt.matchAll(/@\[asset:([^\]]+)\]/g)].map(match=>decodeURIComponent(match[1]))
const expected=[...new Set(mentions)]
if (file) assert.ok(expected.length > 0)
else assert.equal(expected.length,5)
await withProductionFixture('tests/ux/inline-video-generate.fixture.tsx','inline-video-generate',async(page,{base})=>{
  await page.route('**/*',route=>{
    if (route.request().url()===base+'/scenario.json') return route.fulfill({json:scenario})
    if (route.request().url().startsWith(base+'/')) return route.continue()
    return route.abort()
  })
  await page.goto(base)
  const button=page.locator('[data-inline-generate]')
  await button.waitFor()
  async function verifyRail(imageUrls, audioUrls = []) {
    const tiles = page.locator('.node-prompt-reference-rail [data-asset-reference-tile]')
    assert.equal(await tiles.count(), imageUrls.length + audioUrls.length, 'Every submitted media file needs a visible reference tile')
    const images = tiles.locator('img')
    if (imageUrls.length) await images.nth(imageUrls.length - 1).waitFor({state:'attached',timeout:6000})
    const previews = await images.evaluateAll(async rows => {
      await Promise.all(rows.map(image => image.decode()))
      return rows.map(image => decodeURIComponent(new URL(image.src).pathname.slice('/thumbnail/'.length, -4)))
    })
    assert.deepEqual(previews, imageUrls, 'Thumbnails must show the exact files in generation order')
  }
  if (check === '--compare-receipt') {
    const sent = target.result.provenance.params.extras.archetypeInput
    await verifyRail(sent.reference_image_urls, sent.reference_audio_urls)
    assert.deepEqual(await page.evaluate(()=>window.audit), {grants:[],runs:[]})
    console.log('PASS: saved reference rail matches all '+sent.reference_image_urls.length+' submitted images, in order, and '+(sent.reference_audio_urls?.length || 0)+' audio inputs.')
    return
  }
  const linked=await page.evaluate(()=>window.fixtureEdges())
  assert.ok(linked.some(e=>e.viaPromptReference && e.mode==='character_ref'),'Old shot references must load as normal image edges')
  assert.ok(linked.filter(e=>e.viaPromptReference).every(e=>e.mode==='character_ref'))
  assert.equal(await button.isEnabled(),true,'File mentions must enable the real inline Generate button')
  assert.equal(await button.evaluate(b=>{
    const r=b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
  }),true,'Another control covers the center of Generate')
  const chips=page.locator('.ProseMirror [data-asset-mention]')
  assert.deepEqual((await chips.allInnerTexts()).map(s=>s.trim()),expected.map((_,i)=>'图'+(i+1)))
  if (!file) await verifyRail(expected)
  await button.click()
  await page.waitForFunction(()=>window.audit.grants.length>0)
  await page.waitForFunction(()=>window.audit.runs.length>0,{},{timeout:8000}).catch(async error=>{
    console.error('Isolated dispatch status:',await page.evaluate(()=>window.fixtureNode())); throw error
  })
  const {grants,runs}=await page.evaluate(()=>window.audit)
  assert.deepEqual(grants,[{nodeIds:[scenario.nodeId]}])
  assert.equal(runs.length,1)
  const {vendor,request}=runs[0]
  assert.equal(vendor,'sixhome')
  assert.deepEqual(request.extras.referenceImages,expected)
  assert.deepEqual(request.extras.archetypeInput.reference_image_urls,expected)
  assert.ok(expected.every((_,i)=>request.prompt.includes('@图'+(i+1))))
  assert.ok(!request.extras.firstFrameUrl && !request.extras.lastFrameUrl)
  await page.reload()
  await button.waitFor()
  if (!file) {
    const tiles = page.locator('.node-prompt-reference-rail [data-asset-reference-tile]')
    await tiles.last().getByRole('button', {name: /^移除/}).click()
    await verifyRail(expected.slice(0, -1))
    assert.equal(await chips.count(), expected.length - 1)
  }
  await page.evaluate(()=>window.clearReferences())
  await page.waitForFunction(()=>document.querySelector('[data-inline-generate]').disabled)
  assert.match(await button.getAttribute('aria-description'),/素材引用.*参考槽/)
  console.log('PASS: '+expected.length+' file mentions and '+linked.length+' incoming image edges. Clicking Generate submits the same numbered references to the offline mock without frame inputs.')

  if (!file) {
    target.title = '退信（21秒）'
    target.prompt = '开场接戏\n- 场景：门边。\n素材与声音规则\n- @[asset:' + encodeURIComponent(expected[0]) +
      '] 门边：夜间的门口。\n- 声音规则：保留现场声。\n逐镜拍摄\n镜头01｜0–21秒\n- 表演：\n她抬手。\n收尾接戏\n- 本段变化：无'
    Object.assign(target.meta, { crewKey: 'fixture', crewItemId: 'unit:1', crewSourcePrompt: target.prompt,
      crewAuthoredDuration: 21, duration: 21, videoDurationFromTitle: true, referenceImageUrls: [expected[0]] })
    await page.reload()
    const summary = page.locator('[data-inline-summary]')
    await summary.click()
    await page.locator('[data-generation-parameter-panel]').getByRole('button', { name: /^20s?$/ }).click()
    await page.keyboard.press('Escape')
    assert.match(await summary.innerText(), /20s/)
    await button.click()
    await page.waitForFunction(() => window.audit.runs.length === 1, null, { timeout: 8000 })
    const submitted = await page.evaluate(() => window.audit.runs[0].request)
    assert.equal(submitted.extras.duration, 20)
    assert.match(submitted.prompt, /镜头01｜0–21秒/)
    console.log('PASS: selecting 20s submits a 20s request with the original 21s storyboard.')
  }
})
