// Run from the built app root with node tests/ux/agent-work-history-desktop.e2e.mjs.
// Real Hermes SQLite stores, status subprocess, IPC and native WebContentsView.
// All conversations are synthetic. The loopback model catalog serves GET only.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { _electron } from 'playwright'
import { botModelCatalog, enterBotProject, liveBotLaunchOptions, waitForBotWebapp } from './helpers/hermesBotWebapp.mjs'

const output = path.resolve('.tmp', 'crew-history-' + Date.now())
const catalog = await botModelCatalog()
const launch = liveBotLaunchOptions(output, { modelUrl: catalog.url })
const samples = [
  { name: '雨夜车站', task: '核对第 7 镜的进门走位，标出需要补拍的部分。', reply: '演员在门外停半拍再入场。第 7B 镜缺少反打，建议补拍一个肩后近景。' },
  { name: '海岸清晨', task: '确认灯塔远景的转场。', reply: '保留海浪声两秒，再切到船舱内景。', queued: '标记下一镜的入画位置。' },
  { name: '空白项目' },
]
const direct = { task: '第 7 镜选用什么焦段？', reply: '用 35mm 保留门框和站台的位置关系。' }
const failedTask = '检查站台的布景参考图。'

const seed = String.raw`
import json, os, sqlite3, sys, time
from pathlib import Path
from contextlib import closing
from prepare_home import prepare_profile

projects, direct, failed = json.load(sys.stdin)
# The native session resume path reads models.dev before it renders.
# Seed only the installation cache. DOPI must provision the project itself.
global_home = Path(os.environ['HERMES_HOME'])
model = dict(id='fixture', name='Fixture', limit=dict(context=64000, output=4096))
catalog = dict(custom=dict(id='custom', name='Custom', models=dict(fixture=model)))
(global_home / 'models_dev_cache.json').write_text(json.dumps(catalog), encoding='utf8')
for i, project in enumerate(projects[:2]):
    directory = Path(project['directory'])
    root = directory / '.oxlyc' / 'hermes-bots-native'
    root.mkdir(parents=True)
    binding = {key: project[key] for key in ('projectId', 'directory', 'boardId')}
    (root / 'oxlyc-project.json').write_text(json.dumps(binding), encoding='utf8')
    # B predates the hide action in A and must still be visible afterwards.
    now = time.time() - 80 - 300 * i
    for profile in ('gaffer', 'film-director', 'production-designer', 'cinematographer'):
        home = root / 'profiles' / profile
        home.mkdir(parents=True, exist_ok=True)
        source = global_home / 'profiles' / profile
        sid = prepare_profile(root, directory, 'Bot Chat', profile, source)['canonical']
        messages = []
        if profile == 'gaffer':
            messages.append(dict(role='user', content='请安排导演核对镜头。'))
            jobs = [('film-director', project['task'], project['reply'], 0)]
            if not i:
                jobs.append(('production-designer', failed, '缺少站台布景参考图。', 1))
            else:
                jobs.append(('film-director', project['queued'], None, None))
            for n, (target, task, reply, code) in enumerate(jobs):
                pid, call = 'proc_story' + str(n), 'call' + str(n)
                args = dict(target='@' + target, message=task)
                tool = dict(id=call, type='function', function=dict(name='message_agent', arguments=json.dumps(args)))
                ack = dict(to=args['target'], status='queued', delivery_id=('a' if not n else 'b') * 64, process_id=pid)
                messages.append(dict(role='assistant', tool_calls=json.dumps([tool]), finish_reason='tool_calls'))
                messages.append(dict(role='tool', tool_name='message_agent', tool_call_id=call, content=json.dumps(ack)))
                if code is None:
                    destination = root / 'profiles' / target
                    folder = destination / 'runtime' / 'bot_live_delivery'
                    folder.mkdir(parents=True)
                    ticket = dict(delivery_id=ack['delivery_id'], profile_home=str(destination),
                                  author=dict(id='bot:' + profile), status='queued', message=task)
                    (folder / (ack['delivery_id'] + '.json')).write_text(json.dumps(ticket), encoding='utf8')
                    continue
                completion = f'[IMPORTANT: Background process {pid} completed normally (exit code {code}).\nCommand: python bot_mode_dm.py --run-delivery PRIVATE_COMMAND\nOutput:\n{reply}]'
                messages.append(dict(role='user', display_kind='process_complete', content=completion))
            messages.append(dict(role='assistant', content='导演已核对镜头。', finish_reason='stop'))
        elif profile == 'cinematographer' and not i:
            messages = [dict(role='user', content=direct['task']),
                        dict(role='assistant', content=direct['reply'], finish_reason='stop', reasoning_content='PRIVATE_REASONING')]
        elif profile == 'film-director' and not i:
            # A metered session without a user-facing answer. Its tool output
            # must not replace the actual response from the dispatch receipt.
            messages = [dict(role='tool', content='PRIVATE_TOOL_OUTPUT', tool_name='read_file')]
        with closing(sqlite3.connect(home / 'state.db')) as db, db:
            for j, row in enumerate(messages):
                row.update(session_id=sid, timestamp=now+j+1)
                columns, placeholders = ','.join(row), ','.join('?' * len(row))
                db.execute(f'INSERT INTO messages ({columns}) VALUES ({placeholders})', tuple(row.values()))
            db.execute('''UPDATE sessions SET profile_name=?, started_at=?, last_activity_at=?, message_count=?,
                input_tokens=?, output_tokens=? WHERE id=?''',
                (profile, now, now+len(messages), len(messages), 1200 if messages else 0, 300 if messages else 0, sid))
        project[profile] = sid
print(json.dumps(projects))
`

async function makeProjects(app) {
  const projects = await app.evaluate(({ app }, { output, samples }) => {
    const require = process.mainModule.require.bind(process.mainModule)
    const path = require('node:path')
    const dist = path.join(app.getAppPath(), 'dist-electron')
    const repo = require(path.join(dist, 'projects/repository.js'))
    const { projectBoardId } = require(path.join(dist, 'kanban/projectBoard.js'))
    return samples.map((sample, index) => {
      const { id } = repo.createProject({ name: sample.name, rootPath: path.join(output, 'project-' + index) })
      return { ...sample, projectId: id, directory: repo.projectDirById(id), boardId: projectBoardId(id) }
    })
  }, { output, samples })
  for (const project of projects) assert.ok(project.directory.startsWith(output + path.sep))
  const env = { ...launch.env, PYTHONPATH: [path.resolve('resources/hermes-native-bots'), launch.env.OXLYC_HERMES_SOURCE_DIR].join(path.delimiter) }
  return JSON.parse(execFileSync(env.OXLYC_HERMES_PYTHON, ['-X', 'utf8', '-c', seed], {
    input: JSON.stringify([projects, direct, failedTask]), env, windowsHide: true, encoding: 'utf8', timeout: 60000,
  }))
}

function moveStudioOffscreen(app) {
  return app.evaluate(({ BrowserWindow, screen }) => {
    const owner = BrowserWindow.getAllWindows()[0]
    if (owner.isMaximized()) owner.unmaximize()
    const [width, height] = owner.getMinimumSize()
    const left = Math.min(...screen.getAllDisplays().map(display => display.bounds.x))
    owner.setBounds({ x: left - width - 100, y: 0, width, height })
  })
}

let app, page
console.log('Artifacts', output)
try {
  app = await _electron.launch(launch)
  page = await app.firstWindow()
  await moveStudioOffscreen(app)
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(() => localStorage.setItem('oxlyc:locale:v1', 'zh-CN'))
  const [a, b, empty] = await makeProjects(app)
  const strip = page.locator('.agent-banner__strip')
  const role = name => strip.locator('.agent-banner__role-button').filter({ hasText: name })
  const details = page.locator('.agent-banner__details')
  const hide = details.getByRole('button', { name: '隐藏历史' })
  const screenshot = name => page.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
  async function enter(project) {
    const button = await enterBotProject(page, project.projectId)
    await page.waitForFunction(id => localStorage.getItem('oxlyc-workbench-last-active-project-v1') === id, project.projectId)
    await page.locator('.generation-canvas-v2').first().waitFor()
    await strip.waitFor()
    await moveStudioOffscreen(app)
    return button
  }
  async function open(name, sample) {
    const button = role(name)
    if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
    await details.getByText(name + ' · 工作详情', { exact: true }).waitFor()
    await details.getByText(sample.task, { exact: false }).first().waitFor()
    const text = await details.innerText()
    assert.doesNotMatch(text, /PRIVATE_|后台岗位已回复|正式成果以交付回执为准|只读调试视图/)
    if (sample.reply) assert.equal(text.split(sample.reply).length, 2, 'Show the actual reply exactly once: ' + text)
    assert.ok(await details.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return rect.left >= 0 && rect.right <= innerWidth + 1 && rect.bottom <= innerHeight + 1 && el.scrollWidth <= el.clientWidth + 1
    }), 'Details should fit inside the window')
  }
  async function jump(label, profile, expected) {
    const start = Date.now()
    await details.getByRole('button', { name: label }).click()
    const host = page.locator('[data-hermes-bot-webapp]')
    await host.waitFor()
    const web = await Promise.race([
      waitForBotWebapp(app, page, a.projectId),
      host.waitFor({ state: 'hidden', timeout: 180000 }).then(() => {
        throw Error('The studio left BOT mode before opening ' + profile)
      }),
    ])
    const state = () => web.evaluate(() => ({ hash: location.hash, lang: document.documentElement.lang }))
    console.log('Official app', profile, Date.now() - start, await state())
    try {
      await web.waitForFunction(({ id, profile }) => {
        const target = new URL(location.hash.slice(1), location.origin)
        return target.pathname === '/' + id && target.searchParams.get('profile') === profile
      }, { id: a[profile], profile }, { timeout: 45000 })
      // Session content may be mounted underneath the official startup overlay.
      const message = web.getByText(expected, { exact: false }).first()
      const welcome = web.getByRole('button', { name: /^(let[’']s get to work|开始工作|開始工作)$/i })
      await message.or(welcome).first().waitFor({ timeout: 90000 })
      if (await welcome.isVisible()) await welcome.click()
      await message.click({ trial: true, timeout: 60000 })
      const current = await state()
      console.log('Conversation', profile, Date.now() - start, current)
      assert.equal(current.hash, '#/' + a[profile] + '?profile=' + profile)
      const cache = path.join(a.directory, '.oxlyc', 'hermes-bots-native', 'profiles', profile, 'models_dev_cache.json')
      assert.equal(JSON.parse(readFileSync(cache, 'utf8')).custom.models.fixture.id, 'fixture')
    } catch (error) {
      console.error('Failed conversation', profile, await state(), await toggle.getAttribute('aria-pressed'))
      await web.screenshot({ path: path.join(output, 'guest-failure.png') })
      throw error
    }
    await web.screenshot({ path: path.join(output, profile + '.png') })
    await toggle.click()
    await page.locator('[data-hermes-bot-webapp]').waitFor({ state: 'hidden' })
  }

  const toggle = await enter(a)
  const snapshot = await page.evaluate(id => window.oxlycDesktop.kanban.agentStatus(id), a.projectId)
  assert.doesNotMatch(JSON.stringify(snapshot), /PRIVATE_/)
  assert.ok(JSON.stringify(snapshot).includes(a.reply))
  await open('导演', a)
  await details.screenshot({ path: path.join(output, 'director-panel.png') })
  await screenshot('director')
  // Capture clipboard output without touching the user's actual clipboard.
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
      async writeText(text) { window.copiedReply = text },
    } })
  })
  await details.getByRole('button', { name: '复制回复' }).click()
  await details.getByRole('button', { name: '已复制' }).waitFor()
  assert.equal(await page.evaluate(() => { delete navigator.clipboard; return window.copiedReply }), a.reply)
  await open('摄影指导', direct)
  await screenshot('chat')
  await open('美术', { task: failedTask })
  assert.match(await details.innerText(), /失败|出错/)
  assert.ok((await details.innerText()).includes('缺少站台布景参考图。'))
  await screenshot('failure')
  await open('导演', a)
  await hide.click()
  await hide.waitFor({ state: 'hidden' })
  if (await details.isVisible()) assert.ok(!(await details.innerText()).includes(a.reply))
  await open('摄影指导', direct)
  await enter(b)
  await open('导演', b)
  assert.ok(!(await details.innerText()).includes(a.reply))
  await screenshot('other-project')
  await hide.click()
  await open('导演', { task: b.queued })
  assert.ok((await details.innerText()).includes('排队中'))
  assert.ok(!(await details.innerText()).includes(b.reply))
  assert.ok(await hide.isHidden())
  await enter(empty)
  assert.ok(await role('导演').isDisabled())
  assert.ok(await role('编剧').isDisabled())
  assert.ok(await details.isHidden())
  await screenshot('empty')
  await enter(a)
  await page.reload()
  await role('导演').filter({ hasText: '1.5K' }).waitFor()
  await role('导演').click()
  assert.ok(await hide.isHidden())
  assert.ok(!(await details.innerText()).includes(a.reply))
  await screenshot('hidden')
  await details.getByRole('button', { name: '显示已隐藏的记录' }).click()
  await open('导演', a)
  assert.ok(await hide.isVisible())
  await screenshot('restored')
  console.log('PASS history, copy, failed task, isolation, empty roles, persistent hide and restore')
  await jump('查看派工对话', 'gaffer', '请安排导演核对镜头。')
  await open('摄影指导', direct)
  await jump('打开对话', 'cinematographer', direct.reply)
  console.log('PASS native dispatch, direct chat, failure, role/project isolation, persistent hide and empty roles')
} catch (error) {
  if (page && !page.isClosed()) {
    await page.screenshot({ path: path.join(output, 'failure-state.png') }).catch(() => {})
    console.error(await page.locator('.agent-banner__strip, .agent-banner__details').allTextContents())
  }
  throw error
} finally {
  catalog.close()
  await app?.close()
}
