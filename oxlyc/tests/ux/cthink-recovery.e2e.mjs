// node tests/ux/cthink-recovery.e2e.mjs — isolated renderer and mocked C-Think AI.
import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/cthink-studio.fixture.tsx', 'cthink-recovery', async (page, { base }) => {
  page.setDefaultTimeout(20000)
  const snapshot = () => page.evaluate(() => ({ trace: window.fixtureRunTrace, nodes: window.fixtureDebug }))
  for (const scenario of ['disconnect', 'saved', 'lost-ack', 'failed', 'exhausted', 'leave']) {
    await page.goto(`${base}/?recovery=${scenario}`)
    const [source] = await page.evaluate(() => window.fixtureDebug)
    const saved = scenario === 'saved'
    const failed = scenario === 'failed'
    const leave = scenario === 'leave'
    const expectResult = !failed && !leave
    let expectedPolls = scenario === 'disconnect' ? 2 : 1
    const errors = []
    const [studio] = await Promise.all([
      page.waitForEvent('popup'),
      page.getByRole('navigation').getByRole('button', { name: '打开 C-Think AI', exact: true }).click(),
    ])
    studio.on('pageerror', error => errors.push(error.message))
    const resume = studio.locator('[data-cthink-resume]')
    try {
      if (saved) {
        assert.equal(source.pending.runId, `oxlyc-${source.id}-123`)
        await resume.waitFor()
        assert.deepEqual(await page.evaluate(() => window.fixtureRunTrace.polls), [])
        await resume.click()
      } else {
        await studio.getByRole('button', { name: '开始生成', exact: true }).click()
      }
      if (scenario === 'exhausted' || leave) {
        // Let the real backoff finish. Only the user's resume action may continue the original task.
        await resume.waitFor({ timeout: 45000 })
        const paused = await snapshot()
        assert.ok(paused.trace.polls.length > 1)
        assert.equal(paused.nodes.find(node => node.id === source.id).pending.runId, paused.trace.submissions[0])
        assert.deepEqual(paused.trace.imports, [])
        expectedPolls = paused.trace.polls.length
        if (leave) {
          const abandon = studio.getByRole('button', { name: '放弃查询', exact: true })
          await abandon.click()
          await studio.getByText(/这不会停止 C-Think AI 中的生成/).waitFor()
          assert.deepEqual(await snapshot(), paused, 'The initial click must not discard the pending ID')
          await studio.getByRole('button', { name: '返回', exact: true }).click()
          await resume.waitFor()
          assert.deepEqual(await snapshot(), paused, 'Going back must keep the paused task')
          await abandon.click()
          await studio.getByRole('button', { name: '确认放弃', exact: true }).click()
        } else {
          expectedPolls++
          await page.evaluate(() => { window.fixtureRunTrace.reachable = true })
          await resume.click()
        }
      }
      if (expectResult) {
        await page.getByText('画布结果 1', { exact: true }).waitFor()
      } else {
        if (failed) await page.waitForFunction(() => window.fixtureDebug.some(node => node.status === 'error'))
        await studio.getByRole('button', { name: '开始生成', exact: true }).waitFor()
        assert.equal(await resume.count(), 0)
      }
      await studio.close()
      const { trace, nodes } = await snapshot()
      const runId = saved ? source.pending.runId : trace.submissions[0]
      assert.ok(runId?.startsWith(`oxlyc-${source.id}-`))
      assert.deepEqual(trace.submissions, saved ? [] : [runId])
      assert.deepEqual(trace.polls, Array(expectedPolls).fill(runId))
      assert.deepEqual(trace.pendingAtPoll.map(run => run?.runId), trace.polls)
      assert.deepEqual(trace.controls, [])
      assert.deepEqual(trace.imports, expectResult ? ['fixture.png'] : [])
      const completed = nodes.find(node => node.id === source.id)
      assert.equal(completed.status, leave ? 'idle' : failed ? 'error' : 'success')
      assert.equal(completed.pending, undefined)
      if (failed) assert.match(completed.error, /模拟任务失败/)
      if (leave) assert.equal(completed.error, undefined)
      assert.equal(completed.taskId, expectResult ? runId : undefined)
      assert.deepEqual(nodes.filter(node => node.parentId === source.id).map(node => node.taskId), expectResult ? [runId] : [])
      assert.deepEqual(errors, [])
      console.log(`PASS C-Think AI ${scenario} — ${trace.submissions.length} submissions, ${trace.polls.length} polls, ${trace.imports.length} imports`)
    } catch (error) {
      console.error(scenario, errors, await snapshot())
      throw error
    }
  }
})
