import { uiText } from '../i18n/uiText'
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { writeJsonFileAtomic } from '../jsonFile';
import { normalizeWorkflowServer } from './workflowStore';
import { RUNTIME_PACKAGES, RUNTIME_PYTHON } from './runtimeManifest';
import { downloadArtifact, extractArtifact } from './runtimeDownload';
import { freePort, inspectHardware, matchesRuntime, probeRuntime, runInstallerCommand } from './runtimeProcess';
import type { LocalRuntimeRequest, RuntimeInstalled, RuntimeInspection, RuntimeState, RuntimeTarget, RuntimeStopResult } from './runtimeContract';
import type { RuntimeDiscovery, ExistingRuntime } from './runtimeDiscovery';
import { discoverRuntimesInBackground } from './runtimeDiscoveryBackground';
import { localPathKey } from './localRuntimeFiles';
import { inspectLocalRuntime } from './localRuntimePaths';
import { readRuntimeHints, readRuntimeSelections, rememberRuntimeSelection } from './runtimeRegistry';
import { launchComfyRuntime, matchesLaunch } from './runtimeLauncher';
import { readLocalBinding, startLocalRuntime } from './localRuntime';
import { rememberRuntimeRoot, runtimeServiceSpecs } from './runtimeServices';
import { stopRuntime } from './runtimeStop';
import { runtimeWorkflowSources } from './workflowLibrary';
import { runningRuntimeServices } from './runtimeRunningServices';

const OWNER = 'oxlyc-comfyui';
function readJson(file: string): unknown { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
export function claimRuntimeRoot(directory: string): string {
  if (!path.isAbsolute(directory) || directory.startsWith('\\\\')) throw new Error('请选择本机磁盘上的绝对路径');
  const root = path.resolve(directory);
  if (root.length > 80) throw new Error('安装路径过长，请选择较短的安装目录');
  if (root === path.parse(root).root || /(^|[\\/])(?:\.hub|\.hub-c|node_modules|windows|program files)(?:[\\/]|$)/i.test(root)) throw new Error('请选择独立的新目录，不要选择系统或 MiniMax 目录');
  for (let ancestor = root; ancestor !== path.dirname(ancestor); ancestor = path.dirname(ancestor)) {
    if (fs.existsSync(ancestor) && fs.lstatSync(ancestor).isSymbolicLink()) throw new Error('安装目录不能经过符号链接或目录联接');
  }
  const marker = path.join(root, '.oxlyc-runtime.json');
  if (fs.existsSync(root)) {
    const record = readJson(marker) as { owner?: string; root?: string } | null;
    if (record?.owner === OWNER && record.root === root) return root;
    if (fs.readdirSync(root).length) throw new Error('此目录已有文件，请选择空目录；现有 ComfyUI 请使用“使用已有本地安装”入口');
  }
  fs.mkdirSync(root, { recursive: true });
  writeJsonFileAtomic(marker, { owner: OWNER, schema: 1, root });
  return root;
}
export function lockRuntimeRoot(root: string): () => void {
  const file = path.join(root, '.operation.lock');
  if (fs.existsSync(file)) {
    const record = readJson(file) as { pid?: number } | null;
    let alive = true;
    if (Number.isInteger(record?.pid) && record!.pid! > 0) {
      try { process.kill(record!.pid!, 0); } catch (error) { alive = (error as NodeJS.ErrnoException).code !== 'ESRCH'; }
    }
    if (alive) throw new Error('另一个 Dopi 实例正在管理此环境，请稍后重试');
    fs.unlinkSync(file);
  }
  const fd = fs.openSync(file, 'wx'); fs.writeFileSync(fd, JSON.stringify({ pid: process.pid })); fs.closeSync(fd);
  return () => { try { fs.unlinkSync(file); } catch { /* Retain data if antivirus temporarily locks the marker. */ } };
}
export class ComfyRuntimeManager {
  private status: RuntimeState = { phase: 'idle', get message() { return uiText('connectToAnExistingServiceOrInstallAn') } };
  private controller?: AbortController;
  private pending?: Promise<void>;
  private stopping = false;
  private hardware?: ReturnType<typeof inspectHardware>;
  private scan?: Promise<RuntimeDiscovery>;
  constructor(private readonly settingsRoot: string, private readonly defaultDirectory: string) {}
  state(): RuntimeState { return { ...this.status }; }
  preferredWorkflowServer(): string | undefined {
    const saved = readJson(path.join(this.settingsRoot, 'comfyui-workflow-server.json')) as { baseUrl?: string } | null;
    if (saved?.baseUrl) { try { return normalizeWorkflowServer(saved.baseUrl); } catch { /* Ignore an invalid optional preference. */ } }
    if (this.status.baseUrl) return this.status.baseUrl;
    const local = readLocalBinding(this.settingsRoot), installed = this.installed();
    const port = local?.port || installed?.port;
    return port ? `http://127.0.0.1:${port}` : undefined;
  }
  rememberWorkflowServer(baseUrl: string): void {
    writeJsonFileAtomic(path.join(this.settingsRoot, 'comfyui-workflow-server.json'), { baseUrl: normalizeWorkflowServer(baseUrl) });
  }
  verifiedService(baseUrl: string, argv: string[]) {
    const url = new URL(baseUrl);
    if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1') return;
    const spec = runtimeServiceSpecs(this.settingsRoot, this.installed(), readLocalBinding(this.settingsRoot)).find(item => matchesLaunch(item, argv));
    return spec ? { ...spec, port: Number(url.port) } : undefined;
  }
  knownService(baseUrl: string, root?: string) {
    const specs = runtimeServiceSpecs(this.settingsRoot, this.installed(), readLocalBinding(this.settingsRoot))
      .filter(item => root ? localPathKey(item.root) === localPathKey(root) : baseUrl === `http://127.0.0.1:${item.port}`)
      .filter(item => Array.isArray(item.extraArgs) && item.extraArgs.every(value => typeof value === 'string'));
    // Several installations may have used the same port. Never guess which one to start.
    return specs.length === 1 ? specs[0] : undefined;
  }
  async claimService(baseUrl: string): Promise<void> {
    const stats = await probeRuntime(baseUrl);
    const spec = stats && this.verifiedService(baseUrl, stats.argv);
    if (!spec || spec.ownerPid === process.pid) return;
    if (spec.ownerPid) {
      try { process.kill(spec.ownerPid, 0); return; } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') return; }
    }
    writeJsonFileAtomic(path.join(spec.root, 'runtime-process.json'), { ...spec, ownerPid: process.pid });
  }
  async resumeKnownService(baseUrl: string, root?: string): Promise<string | undefined> {
    const spec = this.knownService(baseUrl, root);
    // Reuse only an exact owned launch receipt, never discover or launch a borrowed server.
    if (!spec || !Array.isArray(spec.extraArgs) || !spec.extraArgs.every(value => typeof value === 'string')) return;
    if (this.pending) {
      await this.pending; const stats = await probeRuntime(baseUrl);
      return stats && matchesLaunch(spec, stats.argv) ? baseUrl : undefined;
    }
    this.begin(async signal => {
      const unlock = lockRuntimeRoot(spec.root);
      try {
        const stats = await probeRuntime(baseUrl);
        if (stats) {
          if (!matchesLaunch(spec, stats.argv)) throw new Error('原服务端口已被另一套环境使用，请重新选择连接');
          this.status = { phase: 'ready', root: spec.root, baseUrl, message: uiText('reusingTheRunningComfyuiService') }; return;
        }
        const port = await launchComfyRuntime(spec, signal, state => { this.status = state; });
        if (port !== spec.port) this.rememberWorkflowServer(`http://127.0.0.1:${port}`);
      } finally { unlock(); }
    });
    await this.pending;
    return this.status.phase === 'ready' && this.status.root === spec.root ? this.status.baseUrl : undefined;
  }
  async shutdown(beforeStop?: (baseUrl: string) => Promise<void>, afterStop?: (baseUrl: string) => void): Promise<void> {
    this.cancel(); await this.pending;
    // Never stop a borrowed MiniMax/user service, or one owned by another live Oxlyc.
    const specs = runtimeServiceSpecs(this.settingsRoot, this.installed(), readLocalBinding(this.settingsRoot));
    for (const spec of specs.filter(item => item.ownerPid === process.pid)) {
      const baseUrl = `http://127.0.0.1:${spec.port}`, stats = await probeRuntime(baseUrl);
      if (!stats || !matchesLaunch(spec, stats.argv)) continue;
      const result = await this.stop(baseUrl, true, () => beforeStop?.(baseUrl) || Promise.resolve());
      if (result.stopped) afterStop?.(baseUrl);
    }
  }
  async workflowSources(address: string) {
    const base = normalizeWorkflowServer(address), stats = await probeRuntime(base);
    const spec = stats && this.verifiedService(base, stats.argv);
    return spec ? runtimeWorkflowSources(spec) : [];
  }
  inspectLocal(directory: string, python?: string) { return inspectLocalRuntime(directory, python, readRuntimeHints(this.settingsRoot)); }
  rememberLocal(directory: string, python?: string) {
    const candidate = this.inspectLocal(directory, python);
    rememberRuntimeSelection(this.settingsRoot, directory, candidate);
    return candidate;
  }
  installed(): RuntimeInstalled | null {
    const pointer = readJson(path.join(this.settingsRoot, 'comfyui-runtime.json')) as { root?: string } | null;
    if (!pointer?.root) return null;
    const record = readJson(path.join(pointer.root, 'current.json')) as RuntimeInstalled | null;
    if (record?.owner !== OWNER || record.schema !== 1 || record.root !== pointer.root || !/^[a-f0-9-]{8,40}$/.test(record.release) || !RUNTIME_PACKAGES[record.target]) return null;
    return record;
  }
  async inspect(address?: string, discovery = ['http://127.0.0.1:18188', 'http://127.0.0.1:8188'], installedHints = true, rescan = false): Promise<RuntimeInspection> {
    const installed = this.installed(), localInstallation = readLocalBinding(this.settingsRoot);
    const specs = runtimeServiceSpecs(this.settingsRoot, installed, localInstallation);
    const running = discovery.length ? await runningRuntimeServices() : [];
    const urls = new Set(discovery);
    for (const service of running) urls.add(`http://127.0.0.1:${service.port}`);
    if (installed) urls.add(`http://127.0.0.1:${installed.port}`);
    if (localInstallation) urls.add(`http://127.0.0.1:${localInstallation.port}`);
    for (const spec of specs) urls.add(`http://127.0.0.1:${spec.port}`);
    if (address) { try { urls.add(normalizeWorkflowServer(address)); } catch { /* Manual address validation belongs to Connect. */ } }
    this.hardware ??= process.platform === 'win32' ? inspectHardware() : Promise.resolve({ recommended: 'cpu', hardware: '此平台请连接已有 ComfyUI 服务' });
    // Only an explicit Scan click may discover installations. Neither opening a node, reopening
    // settings, polling startup nor an expired cache may trigger a drive/installation/shortcut scan.
    if (rescan && installedHints) {
      this.scan ??= discoverRuntimesInBackground(this.settingsRoot).then(found => {
        writeJsonFileAtomic(path.join(this.settingsRoot, 'comfyui-discovery.json'), found); return found;
      }).finally(() => { this.scan = undefined; });
      await this.scan;
    }
    const services = (await Promise.all([...urls].map(async baseUrl => {
      const stats = await probeRuntime(baseUrl);
      const spec = stats && this.verifiedService(baseUrl, stats.argv);
      const runningProcess = running.find(item => baseUrl === `http://127.0.0.1:${item.port}`);
      return stats ? { baseUrl, version: stats.version, owned: Boolean(spec), canStop: Boolean(spec && process.platform === 'win32'), pid: runningProcess?.pid,
        directory: spec?.sourceDirectory || spec?.directory || runningProcess?.directory, root: spec?.root,
        ...(stats.argv.length ? { customNodes: !stats.argv.includes('--disable-all-custom-nodes') } : {}) } : null;
    }))).filter(value => value !== null);
    const saved = installedHints ? readJson(path.join(this.settingsRoot, 'comfyui-discovery.json')) as RuntimeDiscovery | null : null;
    const found = saved && Array.isArray(saved.installations) ? saved : { installations: [], limited: false, scanned: 0, driveCount: 0 };
    const known = new Map<string, ExistingRuntime>();
    for (const item of found.installations) if (typeof item?.directory === 'string') known.set(localPathKey(item.directory), item);
    // Read exact saved selections, including offline drives, without probing their folders.
    if (installedHints) {
      if (localInstallation) {
        const directory = localInstallation.installationRoot || localInstallation.directory;
        known.set(localPathKey(directory), { directory, label: localInstallation.layout, layout: localInstallation.layout, python: localInstallation.python, source: '已使用' });
      }
      for (const item of readRuntimeSelections(this.settingsRoot).installations) known.set(localPathKey(item.directory), {
        directory: item.directory, label: item.label || '已添加环境', layout: item.label || '本地安装', python: item.python || null, source: '已添加', remembered: true,
      });
    }
    return { services, installed, localInstallation, selectedLocalDirectory: readRuntimeSelections(this.settingsRoot).selected, existingInstallations: [...known.values()], discovery: { limited: found.limited, scanned: found.scanned, driveCount: found.driveCount }, state: this.state(), supported: process.platform === 'win32' && process.arch === 'x64',
      ...await this.hardware, packages: Object.values(RUNTIME_PACKAGES), pythonBytes: RUNTIME_PYTHON.bytes, defaultDirectory: this.defaultDirectory };
  }
  private begin(action: (signal: AbortSignal) => Promise<void>): RuntimeState {
    if (this.stopping) throw new Error('正在停止服务，请稍后再启动');
    if (this.pending) return this.state();
    const controller = new AbortController(); this.controller = controller;
    this.status = { phase: 'installing', message: uiText('preparingTheComfyuiEnvironment') };
    this.pending = action(controller.signal).then(() => {
      if (this.status.phase === 'ready' && this.status.root) rememberRuntimeRoot(this.settingsRoot, this.status.root);
    }).then(async () => { if (this.status.phase === 'ready' && this.status.baseUrl) await this.claimService(this.status.baseUrl); }).catch(error => {
      this.status = { ...this.status, phase: controller.signal.aborted ? 'cancelled' : 'failed', message: controller.signal.aborted ? uiText('operationCancelledExistingFilesAndPartialDownloadsAre') : (error as Error).message };
    }).finally(() => { this.controller = undefined; this.pending = undefined; });
    return this.state();
  }
  cancel(): RuntimeState { this.controller?.abort(new Error('用户取消操作')); return this.state(); }
  async settled(): Promise<RuntimeState> { await this.pending; return this.state(); }
  async stop(address: string, confirmed = false, beforeStop?: () => Promise<void>): Promise<RuntimeStopResult> {
    if (this.pending || this.stopping) throw new Error('环境操作尚未完成，请稍后再停止');
    const baseUrl = normalizeWorkflowServer(address);
    this.stopping = true;
    let unlock: (() => void) | undefined;
    try {
      const stats = await probeRuntime(baseUrl);
      const spec = stats && this.verifiedService(baseUrl, stats.argv);
      if (!spec) throw new Error('此服务不是由 Dopi 管理的本机服务，请在启动它的软件或终端中停止');
      unlock = lockRuntimeRoot(spec.root);
      const result = await stopRuntime(spec, confirmed, beforeStop);
      if (result.stopped) this.status = { phase: 'stopped', message: uiText('serviceStoppedTheEnvironmentAndWorkflowsArePreserved'), root: spec.root };
      return result;
    } finally { unlock?.(); this.stopping = false; }
  }
  useLocal(request?: LocalRuntimeRequest): RuntimeState {
    return this.begin(signal => startLocalRuntime(this.settingsRoot, request, signal, state => { this.status = state; }, lockRuntimeRoot));
  }
  install(directory: string, target: RuntimeTarget): RuntimeState {
    if (process.platform !== 'win32' || process.arch !== 'x64') throw new Error('自动安装目前支持 Windows x64，其他平台可连接已有服务');
    const pack = RUNTIME_PACKAGES[target]; if (!pack) throw new Error('未知的显卡安装包');
    return this.begin(async signal => {
      const root = claimRuntimeRoot(directory), unlock = lockRuntimeRoot(root);
      try {
        this.status = { phase: 'installing', message: uiText('checkingDiskSpaceAndInstallationFolder'), root, logPath: path.join(root, 'install.log') };
        if (fs.existsSync(path.join(root, 'current.json'))) {
          const current = readJson(path.join(root, 'current.json')) as RuntimeInstalled | null;
          if (current?.owner !== OWNER || current.root !== root || !/^[a-f0-9-]{8,40}$/.test(current.release)) throw new Error('已有安装记录无法识别，请选择新的空目录');
          if (current.target !== target) throw new Error('此目录已有不同运行方式的环境，请连接现有环境或选择新的空目录');
          const running = await probeRuntime(`http://127.0.0.1:${current.port}`);
          if (running && matchesRuntime(current, running.argv)) this.status = { phase: 'ready', message: uiText('reusingTheIsolatedEnvironmentInThisFolder'), root, baseUrl: `http://127.0.0.1:${current.port}` };
          else { current.port = await freePort(current.port); await this.launch(current, signal); writeJsonFileAtomic(path.join(root, 'current.json'), current); }
          writeJsonFileAtomic(path.join(this.settingsRoot, 'comfyui-runtime.json'), { root });
          return;
        }
        const available = fs.statfsSync(root); const required = pack.bytes + pack.installedBytes * 2 + 1024 ** 3;
        if (available.bavail * available.bsize < required) throw new Error(`可用空间不足，安装时至少需要 ${(required / 1024 ** 3).toFixed(1)} GiB（不含模型）`);
        fs.mkdirSync(path.join(root, 'data', 'temp'), { recursive: true });
        const artifacts: string[] = [];
        for (const [label, artifact] of [['Python', RUNTIME_PYTHON], ['ComfyUI', pack]] as const) {
          this.status = { ...this.status, phase: 'downloading', message: uiText('downloadingSha256WillBeVerifiedWhenComplete', { value1: label }), received: 0, total: artifact.bytes };
          artifacts.push(await downloadArtifact(artifact, path.join(root, 'cache'), signal, received => { this.status = { ...this.status, received }; }));
        }
        signal.throwIfAborted();
        const release = crypto.randomUUID().slice(0, 8), releaseDir = path.join(root, 'r', release);
        this.status = { ...this.status, phase: 'extracting', message: uiText('extractingTheIsolatedPythonRuntimeAndBackend'), received: undefined, total: undefined };
        await extractArtifact(artifacts[0], releaseDir, 512 * 1024 ** 2, signal);
        await extractArtifact(artifacts[1], releaseDir, pack.installedBytes * 1.3, signal);
        const python = path.join(releaseDir, 'python', 'python.exe'), backend = path.join(releaseDir, 'comfyui-backend'), comfy = path.join(backend, 'ComfyUI');
        for (const file of [python, path.join(comfy, 'main.py'), path.join(backend, 'bundle.json')]) if (!fs.existsSync(file)) throw new Error('安装包目录结构不兼容：' + path.basename(file));
        this.status = { ...this.status, phase: 'installing', message: uiText('installingBundledDependenciesOfflineFirstInstallationMayTake') };
        const direct = path.join(comfy, 'requirements-directml.txt');
        const requirements = (target === 'directml' || target === 'cpu') && fs.existsSync(direct) ? direct : path.join(comfy, 'requirements.txt');
        const args = ['-I', '-m', 'pip', '--isolated', 'install', '--no-index', '--no-cache-dir', '--no-compile', '--only-binary=:all:', '--find-links', path.join(backend, 'wheels'), '-r', requirements];
        // Manager is not enabled by this adapter (it requires a separate Git/toolchain lifecycle).
        // The published DirectML bundle even lists manager_requirements without shipping that wheel.
        // Install the complete core requirements offline, not unused environment-management plugins.
        await runInstallerCommand(python, args, root, comfy, this.status.logPath!, signal);
        signal.throwIfAborted();
        const record: RuntimeInstalled = { schema: 1, owner: OWNER, root, release, target, version: pack.version, port: await freePort() };
        await this.launch(record, signal);
        // Activation occurs only after the candidate passes health and core API checks.
        writeJsonFileAtomic(path.join(root, 'current.json'), record);
        writeJsonFileAtomic(path.join(this.settingsRoot, 'comfyui-runtime.json'), { root });
      } finally { unlock(); }
    });
  }
  start(): RuntimeState {
    return this.begin(async signal => {
      const record = this.installed(); if (!record) throw new Error('尚未安装独立环境');
      claimRuntimeRoot(record.root); const unlock = lockRuntimeRoot(record.root);
      try {
        const existing = await probeRuntime(`http://127.0.0.1:${record.port}`);
        if (existing && matchesRuntime(record, existing.argv)) {
          this.status = { phase: 'ready', message: uiText('isolatedEnvironmentStarted'), root: record.root, baseUrl: `http://127.0.0.1:${record.port}` }; return;
        }
        record.port = await freePort(record.port);
        await this.launch(record, signal);
        writeJsonFileAtomic(path.join(record.root, 'current.json'), record);
      } finally { unlock(); }
    });
  }
  private async launch(record: RuntimeInstalled, signal: AbortSignal): Promise<void> {
    const { root } = record, release = path.join(root, 'r', record.release);
    const python = path.join(release, 'python', 'python.exe'), comfy = path.join(release, 'comfyui-backend', 'ComfyUI');
    const extraArgs = record.target === 'cpu' ? ['--cpu'] : record.target === 'directml' ? ['--directml'] : [];
    record.port = await launchComfyRuntime({ root, directory: comfy, python, port: record.port, extraArgs }, signal, state => { this.status = state; });
  }
}
