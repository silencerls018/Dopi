// Uses the selected real embedded Python; no service startup, downloads or generation.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'

if (process.platform !== 'win32') {
  console.log('SKIP: C-Think Windows console regression')
  process.exit(0)
}
const require = createRequire(import.meta.url)
const { simpaiLaunchArguments } = require(path.resolve('dist-electron/simpai/launchProcess.js'))
const python = process.argv[2]
assert(python && path.isAbsolute(python) && fs.existsSync(python), 'Pass the selected Python executable')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cthink-console-'))
const script = path.join(root, '启动 with spaces.py')
const report = path.join(root, 'report.json')
fs.writeFileSync(script, `import ctypes, json, os, subprocess, sys
from ctypes import wintypes
ctypes.windll.kernel32.GetConsoleWindow.restype = wintypes.HWND
ctypes.windll.user32.IsWindowVisible.argtypes = [wintypes.HWND]
console = ctypes.windll.kernel32.GetConsoleWindow()
record = dict(pid=os.getpid(), console=console, visible=bool(ctypes.windll.user32.IsWindowVisible(console)),
              executable=sys.executable, args=sys.argv[1:])
if sys.argv[1] == 'child':
    print(json.dumps(record))
else:
    records = [record]
    for index in range(8):
        command = [sys.executable, '-s', __file__, 'child', '中文 value', 'quote"value', 'C:\\\\with spaces\\\\']
        # Both direct utility launches and shell-launched checks must inherit the
        # service's already-hidden console instead of creating a visible one.
        result = subprocess.run(command, capture_output=True, text=True, check=True, shell=index % 2 == 1)
        records.append(json.loads(result.stdout))
    with open(sys.argv[2], 'w', encoding='utf-8') as output:
        json.dump(records, output)
    print('stdout-retained')
    print('stderr-retained', file=sys.stderr)
    sys.exit(7)
`)
const child = spawn(python, simpaiLaunchArguments([script, 'parent', report]), {
  cwd: root, windowsHide: true,
  env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
})
let stdout = '', stderr = ''
child.stdout.on('data', chunk => { stdout += chunk.toString('utf8') })
child.stderr.on('data', chunk => { stderr += chunk.toString('utf8') })
const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve) })
assert.equal(code, 7, stderr)
assert.match(stdout, /stdout-retained/)
assert.match(stderr, /stderr-retained/)
const records = JSON.parse(fs.readFileSync(report, 'utf8'))
assert.equal(records.length, 9)
assert(records.every(item => item.console && !item.visible), 'Service and every child must have a hidden console')
assert.equal(new Set(records.map(item => item.console)).size, 1, 'All repeated probes share one hidden console')
assert(records.every(item => path.resolve(item.executable).toLowerCase() === path.resolve(python).toLowerCase()))
for (const item of records.slice(1)) assert.deepEqual(item.args, ['child', '中文 value', 'quote"value', 'C:\\with spaces\\'])
assert(records.every(item => { try { process.kill(item.pid, 0); return false } catch { return true } }), 'No test Python processes remain')
const output = path.resolve('.artifacts/cthink-console')
fs.mkdirSync(output, { recursive: true })
fs.writeFileSync(path.join(output, 'regression.json'), JSON.stringify({ passed: true, records, exitCode: code }, null, 2))
console.log('PASS: service + 8 direct/shell probes share one hidden console; selected Python, Unicode/quoted arguments, stdout/stderr and failure exit code preserved; no orphan processes')
