// Real CPython/venv smoke test. Runs only a small diagnostic script, never ComfyUI or model code.
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const { resolveRuntimePython } = require(path.resolve('dist-electron/comfyui/runtimePython.js'))
const { runtimeEnvironment } = require(path.resolve('dist-electron/comfyui/runtimeProcess.js'))
const python = process.argv[2]
assert(python && path.isAbsolute(python), 'Pass an existing Python executable explicitly')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-python-window-'))
fs.mkdirSync(path.join(root, 'data/temp'), { recursive: true })
const cfg = path.join(path.dirname(python), '../pyvenv.cfg')
const original = fs.existsSync(cfg) ? fs.readFileSync(cfg) : null
const launch = await resolveRuntimePython(python, runtimeEnvironment(root, python))
const out = path.join(root, 'identity.json'), log = path.join(root, 'stdout.log'), fd = fs.openSync(log, 'a')
const script = 'import ctypes,sys,json,pathlib; c=ctypes.windll.kernel32.GetConsoleWindow(); pathlib.Path(sys.argv[1]).write_text(json.dumps(dict(console=c,executable=sys.executable,prefix=sys.prefix,base=sys.base_prefix)),encoding="utf-8"); print("stdout-retained"); print("stderr-retained",file=sys.stderr)'
const child = spawn(launch.executable, ['-I', '-B', '-c', script, out], { env: launch.env, cwd: root, windowsHide: true, detached: true, stdio: ['ignore', fd, fd] })
fs.closeSync(fd)
const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
assert.equal(code, 0)
const identity = JSON.parse(fs.readFileSync(out, 'utf8'))
assert.equal(identity.console, 0, 'Backend must have no console, including venv redirects')
assert.equal(path.resolve(identity.executable).toLowerCase(), path.resolve(python).toLowerCase(), 'Selected Python identity is preserved')
assert.match(fs.readFileSync(log, 'utf8'), /stdout-retained/)
assert.match(fs.readFileSync(log, 'utf8'), /stderr-retained/)
if (original) assert.deepEqual(fs.readFileSync(cfg), original)
console.log(JSON.stringify({ passed: true, selected: python, launched: launch.executable, ...identity, log }, null, 2))
