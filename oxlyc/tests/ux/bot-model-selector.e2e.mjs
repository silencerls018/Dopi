import { preview } from 'vite';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const output = path.resolve('.artifacts/bot-model-selector-optimization-20261008/ui');
fs.mkdirSync(output, { recursive: true });
const harness = fs.readFileSync('tests/ux/hermes-bots-embed.e2e.mjs', 'utf8');
const start = harness.indexOf('  await page.addInitScript(() => {');
const end = harness.indexOf('\n  await page.goto(', start);
assert(start >= 0 && end > start);
let setup = harness.slice(start, end);
setup = setup.replace("model: 'test-model', provider: 'test'", "model: 'test-model', provider: 'custom:bot-a', lazy: true");
setup = setup.replace("const delay = payload.kind === 'rpc'", "const delay = payload.kind === 'prepare-catalog-model' && window.__delayPreparation ? 2000 : payload.kind === 'set-bot-reasoning' && window.__delayReasoning ? 2000 : payload.kind === 'rpc'");
setup = setup.replace('    window.__productionCalls = []', `    window.__productionCalls = []; window.__modelWrites = []; window.__modelCase = 'confirm'; window.__extraModel = false;
    window.__newGlobalSelection = () => {
      const snapshot = canonical.get('cinematographer');
      window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload: { profile: 'cinematographer', event: {
        type: 'oxlyc.model-sync', session_id: snapshot.session_id,
        payload: { actual: { model: snapshot.info.model, provider: snapshot.info.provider }, selectionId: 'global:fixture' },
      } } }, '*');
    };
    window.__finishDeferred = () => {
      const snapshot = canonical.get('cinematographer');
      snapshot.info = { ...snapshot.info, model: 'test-model', provider: 'custom:bot-a' }; snapshot.running = true;
      const send = (type, payload) => window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload: { profile: 'cinematographer', event: { type, session_id: snapshot.session_id, payload } } }, '*');
      send('session.info', snapshot.info); send('message.start', {});
    };`);
setup = setup.replace("      if (payload.kind === 'rpc') {", `
      if (payload.kind === 'catalog-models') result = {
        providers: [
          { slug: 'oxlyc-catalog:a', name: '测试供应商 A', models: ['test-model'], aliases: ['custom:bot-a'], capabilities: { 'test-model': { reasoning: false } } },
          { slug: 'oxlyc-catalog:b', name: '测试供应商 B', models: ['test-model', 'next-model', ...(window.__extraModel ? ['updated-model'] : [])], aliases: ['custom:bot-b'], capabilities: { 'next-model': window.__nativeReasoning ? { reasoning: true } : { reasoning: true, efforts: ['high', 'adaptive-next'] } } }
        ], ...canonical.get('cinematographer')?.info, currentEffort: ''
      };
      if (payload.kind === 'prepare-catalog-model') {
        window.__modelWrites.push(payload);
        result = { model: payload.modelKey, provider: payload.vendorKey === 'a' ? 'custom:bot-a' : 'custom:bot-b' };
      }
      if (payload.kind === 'save-bot-model-default') { window.__modelWrites.push(payload); result = { ok: true }; }
      if (payload.kind === 'set-bot-reasoning') {
        window.__modelWrites.push(payload);
        canonical.get(payload.profile).info.reasoning_effort = payload.effort;
        result = { ok: true };
      }
      if (payload.kind === 'switch-bot-model') {
        if (window.__modelCase === 'fail') {
          window.postMessage({ channel: message.channel, kind: 'response', id: message.id, ok: false, error: '隔离测试切换失败' }, '*');
          return;
        }
        Object.assign(payload, { kind: 'rpc', method: 'config.set', params: {
          session_id: payload.session_id, key: 'model', value: payload.model + ' --provider ' + payload.provider + ' --session',
          confirm_expensive_model: payload.confirm_expensive_model,
        } });
      }
      if (payload.kind === 'rpc') {`);
setup = setup.replace("        if (payload.method === 'model.options')", `
        if (payload.method === 'process.list') {
          const snapshot = snapshots.get(payload.params.session_id);
          setTimeout(() => {
            snapshot.info.lazy = false;
            window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload: { profile: payload.profile, event: { type: 'session.info', session_id: snapshot.session_id, payload: snapshot.info } } }, '*');
          }, 80);
          result = { processes: [] };
        }
        if (payload.method === 'config.set' && payload.params.key === 'model') {
          const snapshot = snapshots.get(payload.params.session_id);
          if (snapshot.info.lazy) throw new Error('Model switch raced the initial agent build');
          if (window.__modelCase === 'fail') result = { __oxlycRpcError: { message: '隔离测试切换失败', code: 4007 } };
          else if (window.__modelCase === 'confirm' && !payload.params.confirm_expensive_model) result = { confirm_required: true, confirm_message: '隔离测试：切换需要确认' };
          else if (window.__modelCase === 'deferred') result = { deferred: true };
          else {
            snapshot.info.model = payload.params.value.split(' --provider ')[0];
            snapshot.info.provider = payload.params.value.split(' --provider ')[1].split(' ')[0];
            result = { confirm_required: false, deferred: false };
          }
        }
        if (payload.method === 'model.options')`);
const server = await preview({ configFile: false, build: { outDir: path.resolve('.generated/hermes-desktop') }, preview: { host: '127.0.0.1', port: 0 } });
let browser;
let page;
try {
  browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
  page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('hermes.desktop.custom-models', JSON.stringify([
      { provider: 'oxlyc-catalog:a', model: 'previously-unlisted-model' },
    ]));
  });
  await new Function('page', `return (async () => { ${setup} })()`)(page);
  await page.goto(`${server.resolvedUrls.local[0]}?embed=bots`);
  const controls = page.locator('[data-oxlyc-native-chat]');
  await controls.waitFor();
  assert.equal(await page.locator('[data-oxlyc-bot-model-controls]').count(), 0, 'No duplicate model toolbar');
  assert.equal(await controls.getByRole('button', { name: '打开模型选择器', exact: true }).count(), 1, 'Only the official composer model selector remains');
  assert.equal(await controls.getByText('设为此机器人默认', { exact: true }).count(), 0, 'Default model action is inside the settings menu');
  const openPicker = () => controls.getByRole('button', { name: '打开模型选择器', exact: true }).click();
  const picker = page.getByRole('dialog').filter({ has: page.getByRole('combobox') });
  const mouseSelect = async option => {
    // Upstream deliberately ignores a parked cursor after keyboard navigation.
    // Move the pointer as a user would before clicking a result.
    const box = await option.boundingBox();
    assert(box);
    await page.mouse.move(5, 5);
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 3 });
    await option.click();
  };
  await openPicker();
  await picker.getByRole('option').first().waitFor();
  assert.equal(await picker.getByRole('button', { name: '添加自定义模型…', exact: true }).count(), 0, 'No custom model entry');
  assert.equal(await picker.getByRole('button', { name: '添加提供方', exact: true }).isVisible(), true, 'Provider setup remains available');
  await picker.getByRole('combobox').fill('previously-unlisted-model');
  await picker.getByText('未找到模型。', { exact: true }).waitFor();
  assert.equal(await picker.getByRole('option').count(), 0, 'Old manual entries cannot bypass the shared catalog');
  await picker.getByRole('combobox').fill('another-unlisted-model');
  await picker.getByRole('combobox').press('ArrowDown');
  await picker.getByRole('combobox').press('Enter');
  assert.equal(await picker.getByRole('option').count(), 0, 'Unmatched search cannot add a custom model');
  assert.equal(await page.evaluate(() => window.__modelWrites.length), 0, 'Keyboard activation cannot submit an unlisted model');
  await picker.getByRole('combobox').fill('');
  const highlighted = await picker.getByRole('option').evaluateAll(rows => rows.filter(row => row.className.includes('bg-primary')).length);
  assert.equal(highlighted, 1, 'Only one same-name account is current');
  await picker.getByRole('combobox').fill('test-model');
  const contrast = await picker.getByRole('option').evaluateAll(rows => {
    const current = rows.find(row => row.className.includes('bg-primary'));
    const match = current?.querySelector('mark');
    return match ? { match: getComputedStyle(match).color, current: getComputedStyle(current).color } : null;
  });
  assert(contrast && contrast.match === contrast.current, 'Search matches remain readable on the current model highlight');
  await page.screenshot({ path: path.join(output, 'official-picker.png'), fullPage: true });
  await picker.getByRole('combobox').fill('next');
  assert.equal(await picker.getByRole('option').count(), 1, 'Search filters models');
  await page.evaluate(() => { window.__delayPreparation = true; });
  await mouseSelect(picker.getByRole('option').first());
  await page.evaluate(() => window.__newGlobalSelection());
  await controls.getByText('对话或模型已变化，请在当前对话中重新选择', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => window.__botRpcCalls.filter(value => value.method === 'config.set').length), 0, 'A later global action cancels an earlier pending individual choice, even if its visible model is unchanged');
  await page.evaluate(() => { window.__delayPreparation = false; });
  await picker.getByRole('combobox').press('ArrowDown');
  await picker.getByRole('combobox').press('Enter');
  const confirmation = page.getByRole('dialog').filter({ hasText: '隔离测试：切换需要确认' });
  await confirmation.waitFor();
  await confirmation.getByRole('button', { name: /保持|保留|Keep current|取消/i }).click();
  await picker.waitFor();
  assert.equal(await page.evaluate(() => window.__modelWrites.filter(value => value.kind === 'save-bot-model-default').length), 0);
  assert.equal(await page.evaluate(() => window.__botRpcCalls.filter(value => value.method === 'config.set' && value.params.confirm_expensive_model).length), 0);
  await mouseSelect(picker.getByRole('option').filter({ hasText: 'next-model' }));
  await confirmation.waitFor();
  await confirmation.getByRole('button', { name: /确认|切换|Confirm|Switch/i }).click();
  await picker.waitFor({ state: 'hidden' });
  await controls.getByText('已切换到 next-model', { exact: true }).waitFor();
  await controls.getByRole('button', { name: '机器人设置', exact: true }).click();
  await page.getByRole('menuitem', { name: '设为此机器人默认', exact: true }).click();
  await controls.getByText('已保存为此机器人默认模型', { exact: true }).waitFor();
  await controls.getByTestId('reasoning-pill').click();
  await page.getByRole('menuitem', { name: 'adaptive-next', exact: true }).click();
  await controls.getByTestId('reasoning-pill').getByText('adaptive-next', { exact: true }).waitFor();
  await page.evaluate(() => { window.__delayReasoning = true; });
  await controls.getByTestId('reasoning-pill').click();
  await page.getByRole('menuitem', { name: '高', exact: true }).click();
  await page.getByText('表演指导', { exact: true }).first().click();
  assert.equal(await controls.getByRole('button', { name: '打开模型选择器', exact: true }).isEnabled(), true, 'Another BOT is not blocked by an earlier BOT setting request');
  await page.waitForTimeout(2250);
  assert.equal(await controls.getByText('推理强度已设为高', { exact: true }).count(), 0, 'Late setting feedback cannot appear in another BOT');
  await page.evaluate(() => { window.__delayReasoning = false; });
  await page.getByText('摄影指导', { exact: true }).first().click();
  await page.evaluate(() => { window.__nativeReasoning = true; window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'model-catalog-changed' }, '*'); });
  await controls.getByTestId('reasoning-pill').click();
  await page.getByRole('menuitem', { name: '超高', exact: true }).waitFor();
  assert.equal(await page.getByText('尚未确认此模型的推理档位，当前仅提供默认', { exact: true }).count(), 0);
  await page.getByRole('menuitem', { name: '最高', exact: true }).click();
  await controls.getByText('推理强度已设为最高', { exact: true }).waitFor();
  await page.evaluate(() => { window.__extraModel = true; window.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'model-catalog-changed' }, '*'); window.__modelCase = 'fail'; });
  await openPicker();
  await picker.getByRole('combobox').fill('updated');
  await picker.getByRole('option').filter({ hasText: 'updated-model' }).waitFor();
  await mouseSelect(picker.getByRole('option').filter({ hasText: 'updated-model' }));
  await controls.getByText('隔离测试切换失败', { exact: false }).waitFor();
  await picker.waitFor();
  await page.evaluate(() => { window.__modelCase = 'deferred'; });
  await picker.getByRole('combobox').fill('test-model');
  await mouseSelect(picker.getByRole('option').first());
  await picker.waitFor({ state: 'hidden' });
  await controls.getByText('已选择 test-model，将在下一轮回复开始时生效', { exact: true }).waitFor();
  await page.evaluate(() => window.__finishDeferred());
  await controls.getByText('已切换到 test-model', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
  const calls = await page.evaluate(() => ({ writes: window.__modelWrites, switches: window.__botRpcCalls.filter(value => value.method === 'config.set') }));
  assert.equal(calls.writes.filter(value => value.kind === 'save-bot-model-default').length, 1);
  fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify({ passed: true, isolatedRpcFixtures: true, realModelCall: false, officialSearchAndKeyboard: true, singleAccountCurrent: true, confirmationDeclineAndAccept: true, switchFailurePreservesCurrent: true, deferredSwitchFeedback: true, explicitDefaultOnly: true, futureEffortAndUpdatedModels: true, errors, ...calls }, null, 2) + '\n');
  console.log('PASS official picker search/keyboard, account identity, confirm decline/accept, failure/deferred behavior, explicit defaults and current-runtime model/effort updates (isolated RPC fixtures).');
} catch (error) {
  if (page) fs.writeFileSync(path.join(output, 'failure-dom.json'), JSON.stringify(await page.getByRole('option').evaluateAll(rows => rows.map(row => { const box = row.getBoundingClientRect(); return { html: row.outerHTML, pointer: getComputedStyle(row).pointerEvents, hit: document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)?.outerHTML.slice(0, 1000), ancestors: [row.parentElement, row.parentElement?.parentElement, row.parentElement?.parentElement?.parentElement].filter(Boolean).map(el => ({ html: el.outerHTML.slice(0, 200), pointer: getComputedStyle(el).pointerEvents })) } })), null, 2));
  if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
  throw error;
} finally {
  await browser?.close();
  await new Promise(resolve => server.httpServer.close(resolve));
}
