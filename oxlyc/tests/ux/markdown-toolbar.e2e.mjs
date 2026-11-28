import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'
await withProductionFixture('tests/ux/markdown-toolbar.fixture.tsx','markdown-toolbar',async(page,{base,output})=>{
 page.on('pageerror',e=>console.log(e.message))
 await page.addInitScript(()=>{window.oxlycDesktop={modelCatalog:{
   listVendors:async()=>[{key:'libtv',enabled:true,hasApiKey:true}],
   listModels:async({kind})=>kind==='video'?[{vendorKey:'libtv',modelKey:'star-video2.5',labelZh:'Seedance 2.5',enabled:true}]:[],
   health:async()=>({ok:true,counts:{},byKind:[],issues:[]})
 }}})
 await page.goto(base)
 const footer=page.locator('footer'); await footer.waitFor()
 await page.waitForFunction(()=>document.querySelectorAll('footer select:last-of-type option').length>0)
 for(const [width,height] of [[280,240],[400,320],[650,450]]){
  await page.locator('#frame').evaluate((el,s)=>{el.style.width=s[0]+'px';el.style.height=s[1]+'px'},[width,height])
  const buttons=footer.locator('button');assert.equal(await buttons.count(),2)
  for(let i=0;i<2;i++){
   await buttons.nth(i).scrollIntoViewIfNeeded()
   const b=await buttons.nth(i).boundingBox();const f=await page.locator('#frame').boundingBox()
   assert.ok(b.x>=f.x && b.x+b.width<=f.x+f.width+1 && b.y+b.height<=f.y+f.height+1,JSON.stringify({b,f}))
   await buttons.nth(i).click({trial:true})
  }
  await buttons.nth(1).click()
 }
 assert.equal(await footer.locator('select').last().locator('option').count(),10)
 await page.screenshot({path:path.join(output,'toolbar.png')})
 const resolution = footer.getByLabel('视频分辨率')
 await resolution.selectOption('1080p')
 const prompts = footer.locator('select').last()
 await prompts.selectOption({index:1})
 assert.deepEqual((await page.evaluate(()=>window.readVideoSettings())).map(n=>[n.duration,n.resolution]), [[23,'1080p']])
 await resolution.selectOption('480p')
 await footer.locator('button').first().click()
 await page.getByRole('button', { name:'保留已有设置' }).click()
 const videos = await page.evaluate(()=>window.readVideoSettings())
 assert.equal(videos.length,10)
 for (const video of videos) {
   assert.equal(video.duration, Number(video.title.match(/(\d+) 秒$/)[1]))
   assert.equal(video.resolution, video.duration === 23 ? '1080p' : '480p')
 }
 await resolution.selectOption('720p')
 await footer.locator('button').first().click()
 await page.getByRole('button', { name:'更新生成设置', exact:true }).click()
 await page.waitForFunction(()=>window.readVideoSettings().every(n=>n.resolution==='720p'))
 console.log('PASS: MD toolbar layout, refresh, per-title durations, single and batch resolution, keep/update existing nodes')
})


