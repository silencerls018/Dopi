// Run after pnpm build. No model requests. Fresh Electron profile and a synthetic legacy project.
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { _electron } from 'playwright'

const require = createRequire(import.meta.url)
const root = process.cwd()
const tmp = path.join(root, '.tmp')
fs.mkdirSync(tmp, { recursive: true })
const output = fs.mkdtempSync(path.join(tmp, 'creation-acceptance-'))
console.log(output)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'user-data'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), HERMES_HOME: path.join(output, 'hermes'),
  HERMES_GATEWAY_LOCK_DIR: path.join(output, 'locks'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
}
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await _electron.launch({ executablePath: require('electron'), args: ['.'], cwd: root, env, timeout: 90000 })
const errors = []
const requests = []
const server = createServer(async (request, response) => {
  let body = ''
  request.setEncoding('utf8')
  for await (const chunk of request) body += chunk
  requests.push({ url: request.url, body })
  response.writeHead(200, { 'Content-Type': 'text/event-stream' })
  const send = (delta, finish_reason = null) => response.write('data: ' +
    JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + '\n\n')
  const last = JSON.parse(body).messages.at(-1).content
  if (last.includes('把剧本 1-1 做成画布上的图片节点')) {
    send({tool_calls:[{index:0,id:'call_two',type:'function',function:{name:'propose_canvas',
      arguments:JSON.stringify({ actions:[{type:'create',kind:'image',title:'七号机库',prompt:'大门升起，晨光掠过地面'}] }),
    }}]})
    send({}, 'tool_calls')
    response.end('data: [DONE]\n\n')
    return
  }
  if (last.includes('帮我把这个创意放到画布上')) {
    const read = last.includes('read_canvas ')
    send({tool_calls:[{index:0,id:'call_one',type:'function',function:{
      name:read ? 'propose_canvas' : 'read_canvas',
      arguments:JSON.stringify(read ? { actions:[{type:'create',kind:'image',title:'长夜',prompt:'雨停后的站台'}] } : { kind:'summary' }),
    }}]})
    send({}, 'tool_calls')
    response.end('data: [DONE]\n\n')
    return
  }
  send({ content: last.includes('周末去哪里') ? '不妨坐一趟慢车。' : last.includes('继续说说') ? '可以去老站台看雨。'
    : last.includes('给我写 1-1 的提示词') ? '固定机位，机库大门缓慢升起。' : body.includes('Find additional scene boundaries')
    ? '{"cuts":[{"line":3,"reason":"parallel"}]}' : '林夏：只要眨一下眼。' })
  send({}, 'stop')
  response.end('data: [DONE]\n\n')
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
let page
const shot = name => page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
const button = name => page.getByRole('button', { name, exact: true }).first()
const scenes = () => page.locator('.creation-scene-row button[title]')
const repoFile = directory => path.join(directory, '.oxlyc', 'project.json')
async function waitForSave(directory, predicate) {
  for (let i = 0; i < 100; i++) {
    let doc
    try { doc = JSON.parse(fs.readFileSync(repoFile(directory), 'utf8')).payload.workbenchDocument } catch { /* atomic rename */ }
    if (doc && predicate(doc)) return doc
    await delay(150)
  }
  throw new Error('Timed out waiting for a saved project revision')
}
const open = async id => {
  await page.evaluate(id => { location.hash = '/studio?projectId=' + encodeURIComponent(id) }, id)
  await page.locator('.workbench-shell__body[aria-busy="false"]').waitFor()
  await button('创作').click()
  await page.locator('.creation-studio').waitFor()
  await page.locator('.creation-sheet').hover()
  await page.locator('aside[data-hover-expanded="true"]').waitFor({ state: 'hidden' })
}
try {
  page = await app.firstWindow({ timeout: 70000 })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(18000)
  await page.waitForFunction(() => Boolean(window.oxlycDesktop?.projects), undefined, { timeout: 70000 })
  const projects = await app.evaluate(({ app }, output) => {
    const load = process.mainModule.require.bind(process.mainModule)
    const path = load('node:path')
    const fs = load('node:fs')
    const repo = load(path.join(app.getAppPath(), 'dist-electron/projects/repository.js'))
    const old = repo.createProject({ name: '旧项目 · 雨夜', id: 'legacy-creation', rootPath: path.join(output, 'old'), payload: {
      workbenchDocument: { title: '旧项目', version: 1, updatedAt: 1, contentJson: { type: 'doc', content: [
        { type: 'paragraph', content: [{ type: 'text', text: '1-1 老车站' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '旧稿里的最后一班车。', marks: [{ type: 'bold' }] }] },
      ] } },
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      storyboardPlan: { title: '原计划', anchors: [], shots: [{ index: 1, shotKind: 'video', durationSec: 5, anchorIds: [], prompt: '车灯穿过雨幕。' }] },
      storyboardPlanCommitted: false,
    } })
    const history = { v: 3, roles: { director: { creation: { activeId: 'prior', threads: [{ id: 'prior', title: '讨论',
      createdAt: 1, updatedAt: 1, messages: [{ id: 'u', role: 'user', content: '旧讨论里的那辆车。', createdAt: 1 }] }] } } } }
    fs.writeFileSync(path.join(repo.projectDirById(old.id), '.oxlyc/conversations.json'), JSON.stringify(history))
    const fresh = repo.createProject({ name: '机库试拍', id: 'new-creation', rootPath: path.join(output, 'new') })
    return { old: old.id, fresh: fresh.id, directory: repo.projectDirById(fresh.id) }
  }, output)
  await open(projects.fresh)
  const input = page.locator('.creation-paste textarea')
  await input.waitFor()
  await input.evaluate(el => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '第一集\n1-1 七号机库\n林夏：只眨一下眼。\n门外传来敲门声。\n1-2 塔台\n一盏红灯亮起。')
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  })
  await scenes().nth(1).waitFor()
  await scenes().first().click()
  await button('展开创作助手').click()
  await button('连接文本模型').waitFor()
  assert.equal(await page.locator('iframe[title="创作区 BOT 对话"]').count(), 0)
  await button('本场线索').click()
  await page.locator('.muse-film img').evaluate(el => el.decode())
  await shot('first-use')
  await page.evaluate(url => {
    const catalog = window.oxlycDesktop.modelCatalog
    catalog.upsertVendor({key:'test-local-writer', name:'本地测试服务', authType:'none', baseUrlHint:url, providerKind:'openai-compatible', enabled:true})
    catalog.upsertModel({vendorKey:'test-local-writer', modelKey:'local-writer', labelZh:'本地测试模型', kind:'text', enabled:true})
    window.dispatchEvent(new Event('oxlyc-model-catalog-changed'))
  }, 'http://127.0.0.1:' + server.address().port + '/v1')
  await page.locator('.ProseMirror p').filter({ hasText: '只眨一下眼' }).click({ clickCount: 3 })
  await button('改对白').click()
  if (await button('生成建议').isDisabled()) {
    await page.locator('.dopi-writer').getByLabel('选择文本模型').first().click()
    await page.getByRole('option').filter({ hasText: '本地测试模型' }).first().click()
  }
  await button('生成建议').click()
  await button('采用').waitFor()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, '/v1/chat/completions')
  assert.match(requests[0].body, /只眨一下眼/)
  assert.doesNotMatch(requests[0].body, /敲门声|红灯|旧稿/)
  await shot('writer')
  await button('采用').click()
  await page.locator('.ProseMirror').getByText(/只要眨一下眼/).waitFor()
  await page.locator('.dopi-writer').getByRole('button', { name: '撤销' }).click()
  await page.locator('.ProseMirror').getByText(/只眨一下眼/).waitFor()
  await button('收起助手').click()
  await button('智能分场').click()
  assert.equal(requests.length, 1)
  await button('分析分场').click()
  await button('采用 1 处分界').waitFor()
  assert.equal(requests.length, 2)
  assert.match(requests[1].body, /敲门声/)
  assert.doesNotMatch(requests[1].body, /红灯|旧稿/)
  await shot('smart-scenes')
  await button('采用 1 处分界').click()
  await scenes().nth(2).waitFor()
  await button('撤销分场调整').click()
  await scenes().first().click()
  await page.locator('.ProseMirror p').filter({ hasText: '敲门声' }).click()
  await button('从光标所在行分场').click()
  await scenes().nth(2).waitFor()
  await waitForSave(projects.directory, doc => doc.sceneBreaks?.length === 1)
  await page.reload()
  await open(projects.fresh)
  await scenes().nth(2).waitFor()
  await scenes().nth(1).click()
  await page.locator('.ProseMirror p').filter({ hasText: '敲门声' }).waitFor()
  assert.equal(await page.locator('.ProseMirror').getByText(/林夏|红灯/).count(), 0)
  await button('并入上一场').click()
  await waitForSave(projects.directory, doc => !doc.sceneBreaks?.length)
  await scenes().first().click()
  await page.locator('.ProseMirror p').filter({ hasText: '只眨一下眼' }).click({ clickCount: 3 })
  await button('建图片节点').click()
  const modal = page.getByRole('dialog').filter({ hasText: '目标画布' })
  await modal.getByRole('button', { name: '建图片节点', exact: true }).click()
  const saved = await waitForSave(projects.directory, doc => doc.canvasLinks?.length === 1)
  const link = saved.canvasLinks[0]
  assert.equal(link.sceneCode, '1-1')
  assert.match(link.text, /只眨一下眼/)
  await button('创作').click()
  await page.locator('.creation-linked').waitFor()
  await shot('linked')
  await button('展开创作助手').click()
  const assistant = page.locator('.dopi-writer')
  await assistant.getByText('已撤销', {exact:true}).waitFor()
  const chat = assistant.locator('textarea')
  const say = async content => { await chat.fill(content); await chat.press('Enter') }
  await button('新对话').click()
  await page.locator('.muse-film img').evaluate(el => el.decode())
  await shot('chat-empty')
  await say('周末去哪里')
  await assistant.getByText('不妨坐一趟慢车。').waitFor()
  assert.doesNotMatch(requests[2].body, /只眨一下眼|红灯|敲门声|七号机库/)
  assert.equal(JSON.parse(requests[2].body).tools?.length || 0, 0)
  await say('继续说说')
  await assistant.getByText('可以去老站台看雨。').waitFor()
  assert.match(requests[3].body, /不妨坐一趟慢车/)
  await say('给我写 1-1 的提示词')
  await assistant.getByText('固定机位，机库大门缓慢升起。').waitFor()
  assert.match(requests[4].body, /敲门声/)
  assert.doesNotMatch(requests[4].body, /红灯|旧稿/)
  await say('帮我把这个创意放到画布上')
  await button('确认执行').waitFor()
  assert.equal(requests.length, 7)
  assert.doesNotMatch(requests[5].body, /七号机库|敲门声|红灯/)
  assert.match(requests[6].body, /nodeCount/)
  await shot('chat')
  await button('确认执行').click()
  await assistant.getByText('已执行', {exact:true}).waitFor()
  await assistant.getByRole('button', {name:'撤销', exact:true}).click()
  await assistant.getByText('已撤销', {exact:true}).waitFor()
  assert.equal(await page.locator('iframe[title="创作区 BOT 对话"]').count(), 0)
  await say('把剧本 1-1 做成画布上的图片节点')
  await button('确认执行').waitFor()
  assert.equal(requests.length, 8)
  assert.match(requests[7].body, /敲门声/)
  assert.doesNotMatch(requests[7].body, /红灯/)
  await assistant.getByRole('button', {name:'取消', exact:true}).click()
  await assistant.getByText('已取消', {exact:true}).waitFor()
  await button('收起助手').click()
  await page.reload()
  await open(projects.old)
  await page.locator('.ProseMirror strong').filter({ hasText: '旧稿里的最后一班车。' }).waitFor()
  assert.equal(await page.locator('.creation-linked').count(), 0)
  await page.getByRole('tab', { name: '分镜方案' }).click()
  await page.getByLabel('镜 1 提示词', { exact: true }).waitFor()
  assert.equal(await page.getByLabel('镜 1 提示词', { exact: true }).inputValue(), '车灯穿过雨幕。')
  await page.getByRole('tab', { name: '原稿' }).click()
  await button('展开创作助手').click()
  assert.equal(await page.locator('.dopi-writer').getByText('周末去哪里').count(), 0)
  await button('剧组 BOT').click()
  assert.equal(await page.locator('.creation-context select').inputValue(), 'none')
  await button('此前创作区聊天记录').click()
  await page.locator('[data-creation-history]').getByText('旧讨论里的那辆车。', { exact: true }).waitFor()
  await button('返回 BOT 对话').click()
  await button('Dopi 助手').click()
  await page.locator('.dopi-writer').waitFor()
  await page.reload()
  await open(projects.fresh)
  await page.locator('.creation-linked').waitFor()
  assert.equal(await page.locator('.ProseMirror').getByText(/旧稿/).count(), 0)
  await scenes().first().click()
  await button('展开创作助手').click()
  await button('剧组 BOT').click()
  await button('切换创作角色').click()
  await page.getByRole('menuitemradio').filter({ hasText: '分镜师' }).getByRole('button').first().click()
  await button('切换创作角色').filter({ hasText: '分镜师' }).waitFor()
  assert.match(await page.locator('.creation-context select option:checked').innerText(), /1-1.*七号机库/)
  await scenes().nth(1).click()
  assert.match(await page.locator('.creation-context select option:checked').innerText(), /1-2.*塔台/)
  assert.equal(requests.length, 8)
  assert.deepEqual(errors, [])
  console.log('PASS Electron: paste + offline assistant, local SDK stream, multi-turn chat, scene read, read_canvas + propose_canvas + undo, review + undo, split, persisted reload, merge, linked idle image, legacy marks/plan/history, project isolation, storyboard role + scoped context')
} catch (e) {
  if (page) await shot('failure').catch(() => {})
  console.error(errors.slice(-3), requests.map(r => r.url))
  throw e
} finally {
  server.close()
  server.closeAllConnections()
  const child = app.process()
  await Promise.race([app.close().catch(() => {}), delay(6000, undefined, { ref: false })])
  if (child.exitCode === null) child.kill()
}
