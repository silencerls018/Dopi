import { preview } from 'vite'
import { chromium } from 'playwright'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'

const output = path.resolve('.artifacts/bot-interface-ui-audit-' + Date.now())
fs.mkdirSync(output, { recursive: true })
const harness = fs.readFileSync('tests/ux/hermes-bots-embed.e2e.mjs', 'utf8')
let setup = harness.slice(
  harness.indexOf('  await page.addInitScript(() => {'),
  harness.indexOf('\n  await page.goto('),
)
setup = setup.replace(
  '    let serial = 0',
  `
    window.__auditStart = (mode) => {
      window.__auditMode=mode;
      const snapshot=canonical.get('cinematographer');
      snapshot.running=true;
      const emit=(type,payload)=>window.postMessage({channel:'oxlyc-hermes-capabilities',kind:'gateway-event',payload:{profile:'cinematographer',event:{type,session_id:snapshot.session_id,payload}}},'*');
      emit('message.start',{}); emit('message.delta',{text:'正在执行隔离测试'});
      if(mode==='stale') { snapshots.delete(snapshot.session_id); snapshot.session_id='runtime-recovered'; snapshots.set(snapshot.session_id,snapshot); }
    };
    window.__auditWindDown = () => {
      const snapshot=canonical.get('cinematographer'); snapshot.running=true;
      for(const [type,payload] of [['message.start',{}],['message.delta',{text:'晚到的模型片段'}]])
        window.postMessage({channel:'oxlyc-hermes-capabilities',kind:'gateway-event',payload:{profile:'cinematographer',event:{type,session_id:snapshot.session_id,payload}}},'*');
    };
    let serial = 0`,
)
setup = setup.replace(
  "        if (payload.method === 'model.options')",
  `
        if(payload.method==='session.interrupt') {
          const snapshot=snapshots.get(payload.params.session_id);
          if(!snapshot) result={__oxlycRpcError:{code:4007,message:'Session not found: audit stale runtime'}};
          else if(window.__auditMode==='failure') result={__oxlycRpcError:{code:5000,message:'audit interrupt transport failure'}};
          else { snapshot.running=false; result={status:'interrupted'}; }
        }
        if (payload.method === 'model.options')`,
)
const server = await preview({
  configFile: false,
  build: { outDir: path.resolve('.generated/hermes-desktop') },
  preview: { host: '127.0.0.1', port: 0 },
})
const browser = await chromium.launch({ headless: true, channel: 'msedge' })
const report = { browserUi: true, rpcFixtures: true, realModelCall: false, scenarios: [] }
try {
  for (const mode of ['failure', 'stale']) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    await new Function('page', `return (async()=>{${setup}})()`)(page)
    await page.goto(server.resolvedUrls.local[0] + '?embed=bots')
    const chat = page.locator('[data-oxlyc-native-chat]')
    const composer = chat.locator('[contenteditable=true]').first()
    await composer.waitFor()
    {
      await page.evaluate((mode) => window.__auditStart(mode), mode)
      await chat.locator('form').getByRole('button', { name: '停止', exact: true }).click()
      await page.waitForTimeout(1000)
      const calls = await page.evaluate(() => window.__botRpcCalls)
      const interrupts = calls.filter((call) => call.method === 'session.interrupt')
      const body = await chat.innerText()
      assert.deepEqual(errors, [], 'Cancellation errors must be handled by the visible UI')
      if (mode === 'failure') {
        assert(body.includes('停止失败：audit interrupt transport failure'))
        assert.equal(interrupts.length, 1, 'An ordinary failure must not retry another session')
        assert(await chat.locator('form').getByRole('button', { name: '停止', exact: true }).isVisible())
      } else {
        assert.deepEqual(
          interrupts.map((call) => call.params.session_id),
          ['runtime-cinematographer-1', 'runtime-recovered'],
        )
        assert(interrupts.every((call) => call.profile === 'cinematographer'))
        assert(
          calls.some(
            (call) =>
              call.method === 'session.resume' &&
              call.params.omit_messages === true &&
              call.params.profile === 'cinematographer',
          ),
        )
        assert.equal(await chat.locator('form').getByRole('button', { name: '停止', exact: true }).count(), 0)
        assert(body.includes('正在执行隔离测试'), 'Stopping preserves the text already shown')
        await page.evaluate(() => window.__auditWindDown())
        await page.waitForTimeout(200)
        assert.equal(
          await chat.locator('form').getByRole('button', { name: '停止', exact: true }).count(),
          0,
          'Late native events cannot revive a stopped turn',
        )
      }
      report.scenarios.push({
        mode,
        interrupts,
        resumes: calls.filter((call) => call.method === 'session.resume'),
        body,
        errors,
      })
    }
    await page.screenshot({ path: path.join(output, mode + '.png') })
    await page.close()
  }
  report.passed = true
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(report, null, 2))
  console.log('PASS native Stop: visible failures and profile-owned stale-session recovery.', output)
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
