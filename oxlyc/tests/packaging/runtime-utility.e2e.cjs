// Isolated Electron/PTY acceptance. Does not launch DOPI or use any user profile.
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { spawn, execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '../..');
const ts = require('typescript');
const builderRequire = createRequire(require.resolve('electron-builder'));
const builderLibRequire = createRequire(builderRequire.resolve('app-builder-lib'));
const { flipFuses, FuseVersion, FuseV1Options, getCurrentFuseWire } = builderLibRequire('@electron/fuses');

async function main() {
  if (process.platform !== 'win32') throw new Error('This acceptance fixture currently targets Windows.');
  const reuse = process.argv[2] === '--reuse' ? path.resolve(process.argv[3] || '') : undefined;
  if (reuse && (path.dirname(reuse) !== path.join(root, '.tmp') || !path.basename(reuse).startsWith('runtime-utility-'))) throw new Error('Invalid isolated fixture directory');
  const directory = reuse || fs.mkdtempSync(path.join(root, '.tmp/runtime-utility-'));
  const electronExe = require('electron'), targetExe = path.join(directory, 'electron.exe');
  if (!reuse) fs.cpSync(path.dirname(electronExe), directory, { recursive: true });
  assert.notEqual(fs.statSync(electronExe).ino, fs.statSync(targetExe).ino, 'Never modify the shared Electron executable');
  await flipFuses(targetExe, { version: FuseVersion.V1,
    [FuseV1Options.RunAsNode]: false, [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
    [FuseV1Options.EnableNodeCliInspectArguments]: false });
  const wire = await getCurrentFuseWire(targetExe);
  assert.equal(wire[FuseV1Options.RunAsNode], 48);
  const appDir = path.join(directory, 'resources', 'app'); fs.mkdirSync(appDir, { recursive: true });
  if (!fs.existsSync(path.join(appDir, 'node_modules'))) fs.symlinkSync(path.join(root, 'node_modules'), path.join(appDir, 'node_modules'), 'junction');
  fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({ name: 'dopi-runtime-isolated-acceptance', main: 'main.cjs' }));
  for (const relative of ['runtime/nodeRuntime', 'catalog/flovaLoginProcess', 'catalog/flovaLoginWorker', 'video/depthWorkerProcess']) {
    const target = path.join(appDir, relative + '.js'); fs.mkdirSync(path.dirname(target), { recursive: true });
    const code = fs.readFileSync(path.join(root, 'electron', relative + '.ts'), 'utf8');
    fs.writeFileSync(target, ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true } }).outputText);
  }
  const fakeSource = path.join(directory, 'FakeFlova.cs'), fakeExe = path.join(directory, 'fake-flova.exe');
  fs.writeFileSync(fakeSource, `using System; using System.Diagnostics; using System.Threading;
class FakeFlova { static void Main(string[] args) {
Console.WriteLine("PID="+Process.GetCurrentProcess().Id);
if(Environment.GetEnvironmentVariable("DOPI_FIXTURE_WAIT")=="1") { while(true) Thread.Sleep(100); }
Console.WriteLine("{\\\"code\\\":0,\\\"data\\\":{}}");
} }`);
  execFileSync(path.join(process.env.WINDIR, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/target:exe', `/out:${fakeExe}`, fakeSource], { windowsHide: true });
  fs.writeFileSync(path.join(appDir, 'depth-fixture.cjs'), `if(process.env.NODE_OPTIONS||process.env.ELECTRON_RUN_AS_NODE)throw Error('Inherited injection');
process.stderr.write('depth-final-diagnostic',()=>process.exit(Number(process.argv[2])));`);
  fs.writeFileSync(path.join(appDir, 'main.cjs'), `const {app}=require('electron'),fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
app.setPath('userData',path.join(${JSON.stringify(directory)},'isolated-profile'));
const timeout=setTimeout(()=>{console.error('FIXTURE_TIMEOUT');app.exit(9)},25000);
app.whenReady().then(async()=>{
 const util=require('electron').utilityProcess,originalFork=util.fork.bind(util);
 util.fork=(...args)=>{const child=originalFork(...args);console.log('SPAWNING '+path.basename(args[0]));child.on('spawn',()=>console.log('SPAWNED '+child.pid));child.on('exit',code=>console.log('EXIT '+code));if(child.stdout){child.stdout.on('end',()=>console.log('STDOUT_END'));child.stdout.on('close',()=>console.log('STDOUT_CLOSE'));}if(child.stderr){child.stderr.on('end',()=>console.log('STDERR_END'));child.stderr.on('close',()=>console.log('STDERR_CLOSE'));}return child;};
 const {runDepthWorkerProcess}=require('./video/depthWorkerProcess.js');
 const {spawnFlovaLogin}=require('./catalog/flovaLoginProcess.js');
 console.log('DEPTH_START');await runDepthWorkerProcess(path.join(__dirname,'depth-fixture.cjs'),'0');console.log('DEPTH_OK');
 await assert.rejects(runDepthWorkerProcess(path.join(__dirname,'depth-fixture.cjs'),'7'),/depth-final-diagnostic/);
 const fake=${JSON.stringify(fakeExe)};
 async function login(wait){ return await new Promise((resolve,reject)=>{
  const child=spawnFlovaLogin(fake,{cwd:${JSON.stringify(directory)},env:{...process.env,DOPI_FIXTURE_WAIT:wait?'1':'0'},timeoutMs:12000});
  let text='',stopping=false,pid;
  child.onError(()=>reject(Error('utility child failed')));
  child.onData(chunk=>{text+=chunk;const m=text.match(/PID=(\\d+)/);if(wait&&m&&!stopping){stopping=true;pid=Number(m[1]);void child.kill();}});
  child.onExit(({exitCode})=>{try{
   if(wait){assert.notEqual(exitCode,0);if(pid){let alive=false;try{process.kill(pid,0);alive=true}catch{}assert.equal(alive,false,'PTY child must stop with utility');}}
   else {assert.equal(exitCode,0);assert.match(text,/"code":0/);}
   resolve();
  }catch(error){reject(error)}});
 });}
 await login(false); await login(true);
 console.log('PASS RunAsNode=false: utility stdout/stderr, failure diagnostics, Electron node-pty load, graceful PTY cancel/reap');
 clearTimeout(timeout);app.exit(0);
}).catch(error=>{console.error(error.stack);clearTimeout(timeout);app.exit(1)});`);
  const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE; delete env.NODE_OPTIONS;
  const child = spawn(targetExe, [], { cwd: directory, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = ''; child.stdout.on('data', chunk => { output += chunk; }); child.stderr.on('data', chunk => { output += chunk; });
  const result = await new Promise((resolve, reject) => { child.once('error', reject); child.once('close', resolve); });
  fs.writeFileSync(path.join(directory, 'result.log'), output);
  console.log(output.trim()); console.log('Evidence: ' + directory);
  assert.equal(result, 0, 'Isolated Electron worker acceptance failed');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
