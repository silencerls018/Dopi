import path from 'node:path';
import { AsyncLocalStorage } from 'node:async_hooks';
import { assertVerifiedRelease } from './portable/manifest';
import type { InstalledRuntime } from './portable/store';
import { assertOfficialVerifiedRelease, type OfficialInstalledRuntime } from './officialRuntimeTrust';

export type ManagedInstalledRuntime = InstalledRuntime | OfficialInstalledRuntime;

export type PortableRuntimeContext = Readonly<{
  root: string; releaseId: string; python: string; bootstrap: string; worker: string;
  repo: string; sitePackages: string; desktop: string;
}>;

const admitted = new WeakSet<object>();
const candidates = new WeakSet<object>();
const candidateScope = new AsyncLocalStorage<{ context: PortableRuntimeContext; active: boolean }>();
const registered = new Map<string, PortableRuntimeContext>();
let selected: PortableRuntimeContext | undefined;
let required = false;
let ensureReady: (() => Promise<void>) | undefined;
let assertInvocationAllowed: (() => void) | undefined;
const identity = (value: string) => process.platform === 'win32' ? path.resolve(value).toLowerCase() : path.resolve(value);

/** The main-process host calls this before any runtime consumer is initialized. */
export function configurePortableRuntimeBinding(options: { required: boolean; ensureReady?: () => Promise<void>; assertInvocationAllowed?: () => void }): void {
  required = options.required;
  ensureReady = options.ensureReady;
  assertInvocationAllowed = options.assertInvocationAllowed;
}

export function portableRuntimeRequired(): boolean { return required; }
export function getSelectedPortableRuntime(): PortableRuntimeContext | undefined { return selected; }
export async function waitForPortableRuntimeReady(): Promise<void> {
  if (ensureReady) await ensureReady();
  if (required && !selected) throw new Error('Hermes 正在准备，请稍后重试；若准备失败，可在设置中重试。');
}

function admit(runtime: ManagedInstalledRuntime): PortableRuntimeContext {
  if ('distribution' in runtime.release && runtime.release.distribution === 'official') {
    assertOfficialVerifiedRelease(runtime.release);
    if (runtime.root !== runtime.release.root || runtime.slot !== runtime.release.slot)
      throw new Error('Hermes 官方运行时目录与本机校验记录不一致');
  } else assertVerifiedRelease(runtime.release as InstalledRuntime['release']);
  if (!path.isAbsolute(runtime.root)) throw new Error('Hermes 运行目录必须是绝对路径');
  const root = path.resolve(runtime.root);
  const paths = Object.fromEntries(Object.entries(runtime.release.runtime).map(([name, relative]) => [name, path.join(root, relative)]));
  const context = Object.freeze({ root, releaseId: runtime.release.releaseId, ...paths }) as PortableRuntimeContext;
  admitted.add(context);
  registered.set(identity(context.python), context);
  return context;
}

/** Called only after the store has verified both the signature and complete file inventory. */
export function selectPortableRuntime(runtime: ManagedInstalledRuntime | undefined): void {
  selected = runtime ? admit(runtime) : undefined;
}

export function registerPortableRuntimeCandidate(runtime: ManagedInstalledRuntime): { context: PortableRuntimeContext; release(): void } {
  const key = identity(path.join(runtime.root, runtime.release.runtime.python));
  const previous = registered.get(key);
  const context = admit(runtime);
  candidates.add(context);
  return { context, release() {
    candidates.delete(context); admitted.delete(context);
    if (registered.get(key) !== context) return;
    if (previous && admitted.has(previous)) registered.set(key, previous); else registered.delete(key);
  } };
}

/** A candidate's bootstrap is admitted only inside this main-process verification call. */
export async function runPortableRuntimeCandidate<T>(context: PortableRuntimeContext, operation: () => Promise<T>): Promise<T> {
  assertPortableRuntimeContext(context);
  if (!candidates.has(context)) throw new Error('Hermes 候选运行时验证已结束');
  const scope = { context, active: true };
  try { return await candidateScope.run(scope, operation); }
  finally { scope.active = false; }
}

export function assertPortableRuntimeContext(context: PortableRuntimeContext): void {
  if (!admitted.has(context)) throw new Error('Hermes 运行时未通过签名准入');
}

export function portableRuntimeForPython(python: string): PortableRuntimeContext | undefined {
  return path.isAbsolute(python) ? registered.get(identity(python)) : undefined;
}

/** Keep logical -m/-c/script arguments in callers; add the contained bootstrap only at process boundaries. */
export function mapPythonInvocation(python: string, logicalArgs: readonly string[], env: NodeJS.ProcessEnv = process.env): {
  command: string; args: string[]; env: NodeJS.ProcessEnv;
} {
  const context = portableRuntimeForPython(python);
  if (!context) {
    if (required) throw new Error('Hermes 运行时尚未准备完成，无法调用未经验证的解释器。');
    // An older parent launcher can still have the named-state override. It
    // makes Hermes refuse all plugin publications, even dependency-free ones.
    if (env.OXLYC_HERMES_PYTHON && identity(python) === identity(env.OXLYC_HERMES_PYTHON)) {
      env = withoutNamedInstallState(env);
    }
    return { command: python, args: [...logicalArgs], env };
  }
  const candidate = candidateScope.getStore();
  if (!(candidate?.active && candidate.context === context && candidates.has(context))) assertInvocationAllowed?.();
  const args = [...logicalArgs];
  while (args.length) {
    if (['-I', '-B', '-u', '-E', '-s', '-Xutf8'].includes(args[0])) { args.shift(); continue; }
    if (args[0] === '-X' && args[1] === 'utf8') { args.splice(0, 2); continue; }
    break;
  }
  if (!args.length || (args[0].startsWith('-') && !['-m', '-c'].includes(args[0]))) {
    throw new Error('不支持的 Hermes Python 调用方式');
  }
  const clean = withoutNamedInstallState(env);
  for (const name of ['PYTHONHOME', 'PYTHONPATH', 'PYTHONSTARTUP', 'PYTHONUSERBASE', 'PYTHONPYCACHEPREFIX',
    'VIRTUAL_ENV', 'HERMES_PYTHON_SRC_ROOT', 'HERMES_INSTALL_ROOT', 'HERMES_RUNTIME_DIR']) delete clean[name];
  Object.assign(clean, { PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', HERMES_BIN: context.worker,
    HERMES_WEB_DIST: context.desktop, OXLYC_HERMES_SOURCE_DIR: context.repo });
  return { command: context.python, args: ['-I', '-B', '-u', '-X', 'utf8', context.bootstrap, ...args], env: clean };
}

function withoutNamedInstallState(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const clean = { ...env };
  for (const key of Object.keys(clean)) {
    if (key.toUpperCase() === 'HERMES_INSTALL_STATE_DIR') delete clean[key];
  }
  return clean;
}
