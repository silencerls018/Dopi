/** Opt-in, read-only audit. No dispatcher, exports, task writes or model calls. */
import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { validateCrewFinalTask } from './crewContracts'
import { parseLegacyStoredObject } from './legacyStoredObject'

it.skipIf(!process.env.OXLYC_AUDIT_DB)('audits an explicitly selected live graph without writes', () => {
  const script = `
import sqlite3,json,sys,ast
c=sqlite3.connect('file:'+sys.argv[1]+'?mode=ro',uri=True);c.row_factory=sqlite3.Row
tasks=[dict(r) for r in c.execute('select * from tasks')]
for t in tasks:
 t['runs']=[dict(r) for r in c.execute('select * from task_runs where task_id=? order by id',(t['id'],))]
links=[dict(r) for r in c.execute('select * from task_links')]
legacy={t['id']:ast.literal_eval(t['result']) for t in tasks if t.get('result','') and t['result'].startswith("{'schema'")}
c.close()
print(json.dumps(dict(tasks=tasks,links=links,legacy=legacy)))
`
  const snapshot = JSON.parse(execFileSync(process.env.OXLYC_AUDIT_PYTHON!, ['-c', script, process.env.OXLYC_AUDIT_DB!], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, windowsHide: true }))
  for (const task of snapshot.tasks) {
    if (snapshot.legacy[task.id]) expect(parseLegacyStoredObject(task.result)).toEqual(snapshot.legacy[task.id])
  }
  const result = validateCrewFinalTask({ finalTaskId: process.env.OXLYC_AUDIT_TASK!, tasks: snapshot.tasks, links: snapshot.links })
  const counts: Record<string, number> = {}
  for (const issue of result.issues) counts[issue.code] = (counts[issue.code] ?? 0) + 1
  if (process.env.OXLYC_AUDIT_REPORT) writeFileSync(process.env.OXLYC_AUDIT_REPORT, JSON.stringify({
    finalTaskId: process.env.OXLYC_AUDIT_TASK, ok: result.ok, counts, issues: result.issues,
  }, null, 2), 'utf8')
  process.stdout.write('LIVE_CREW_VALIDATION ' + JSON.stringify({ ok: result.ok, total: result.issues.length, counts,
    examples: result.issues.filter((issue, index, all) => all.findIndex(other => other.code === issue.code) === index).slice(0, 12) }, null, 2) + '\n')
  expect(result.issues.some(issue => issue.code === 'brief_contract')).toBe(false)
})
