import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import path from 'node:path';
import { verifyReleaseEnvelope } from '../../../electron/ai/hermes/portable/manifest';
import type { InstalledRuntime } from '../../../electron/ai/hermes/portable/store';
import { configurePortableRuntimeBinding, selectPortableRuntime, getSelectedPortableRuntime,
  registerPortableRuntimeCandidate, runPortableRuntimeCandidate, mapPythonInvocation, waitForPortableRuntimeReady } from '../../../electron/ai/hermes/portableRuntimeBinding';

const keys = generateKeyPairSync('ed25519');
const hash = createHash('sha256').update('x').digest('hex');
function runtime(name: string): InstalledRuntime {
  const paths = { python: 'tools/python/python.exe', bootstrap: 'runtime/python.py', worker: 'bin/hermes.exe',
    repo: 'hermes-agent', sitePackages: 'venv/Lib/site-packages', desktop: 'desktop' };
  const names = ['manifest.json', paths.python, paths.bootstrap, paths.worker, paths.repo + '/hermes_bootstrap.py',
    paths.sitePackages + '/fixture.py', paths.desktop + '/index.html', paths.desktop + '/oxlyc-build.json'];
  const payload = Buffer.from(JSON.stringify({ schema: 'dopi-hermes-release/v1', releaseId: name, sequence: 1,
    hermes: { version: '0.22.5', sha: 'a'.repeat(40) }, platform: 'win32', arch: 'x64', minimumAppVersion: '0.19.11',
    createdAt: '2026-11-02T00:00:00.000Z', archive: { url: 'https://example.com/a.tar.gz', format: 'tar.gz',
      size: 1, sha256: hash, unpackedSize: names.length }, runtime: paths,
    files: Object.fromEntries(names.map(name => [name, { size: 1, sha256: hash }])) }));
  const release = verifyReleaseEnvelope({ keyId: createHash('sha256').update(keys.publicKey.export({ format: 'der', type: 'spki' })).digest('hex').slice(0, 16),
    payload: payload.toString('base64'), signature: sign(null, payload, keys.privateKey).toString('base64') },
  { publicKeyPem: keys.publicKey.export({ format: 'pem', type: 'spki' }).toString(), appVersion: '0.19.11',
    platform: 'win32', arch: 'x64', allowedOrigins: new Set(['https://example.com']) });
  return { root: path.resolve('.tmp/hermes-portable-integration', name), slot: name, release };
}
afterEach(() => { selectPortableRuntime(undefined); configurePortableRuntimeBinding({ required: false }); });

test('packaged readiness refuses an unprepared runtime and does not trust environment Python', async () => {
  configurePortableRuntimeBinding({ required: true });
  await assert.rejects(waitForPortableRuntimeReady(), /正在准备/);
  assert.throws(() => mapPythonInvocation('python', ['-c', 'pass']), /未经验证/);
});

test('verified selection preserves user state and normalizes helper flags into a contained launch', () => {
  selectPortableRuntime(runtime('active'));
  const context = getSelectedPortableRuntime()!;
  const invocation = mapPythonInvocation(context.python, ['-B', '-X', 'utf8', '-c', 'print(42)', 'arg'],
    { HERMES_HOME: 'profile', HOME: 'home', API_KEY: 'selected-model', PYTHONHOME: 'foreign', PYTHONPATH: 'foreign',
      HERMES_INSTALL_ROOT: 'foreign', HERMES_WEB_DIST: 'foreign', HERMES_INSTALL_STATE_DIR: path.resolve('old-launcher') });
  assert.deepEqual(invocation.args, ['-I', '-B', '-u', '-X', 'utf8', context.bootstrap, '-c', 'print(42)', 'arg']);
  assert.equal(invocation.env.HERMES_HOME, 'profile');
  assert.equal(invocation.env.HOME, 'home');
  assert.equal(invocation.env.API_KEY, 'selected-model');
  assert.equal(invocation.env.PYTHONPATH, undefined);
  assert.equal(invocation.env.PYTHONHOME, undefined);
  assert.equal(invocation.env.HERMES_INSTALL_ROOT, undefined);
  assert.equal(invocation.env.HERMES_INSTALL_STATE_DIR, undefined);
  assert.equal(invocation.env.HERMES_WEB_DIST, context.desktop);
  assert.equal(invocation.env.HERMES_BIN, context.worker);
});

test('candidate execution remains separate from the active selection and is revoked afterward', () => {
  configurePortableRuntimeBinding({ required: true });
  selectPortableRuntime(runtime('working'));
  const active = getSelectedPortableRuntime();
  const admission = registerPortableRuntimeCandidate(runtime('candidate'));
  assert.equal(getSelectedPortableRuntime(), active);
  assert.equal(mapPythonInvocation(admission.context.python, ['-m', 'hermes_cli.main']).command, admission.context.python);
  admission.release();
  assert.throws(() => mapPythonInvocation(admission.context.python, ['-c', 'pass']), /未经验证/);
  assert.equal(getSelectedPortableRuntime(), active);
});

test('cloned signed metadata does not admit arbitrary runtime execution', () => {
  const forged = runtime('forged');
  assert.throws(() => selectPortableRuntime({ ...forged, release: { ...forged.release } }), /RELEASE_NOT_VERIFIED/);
});

test('direct helpers respect the update gate and candidate paths alone cannot bypass it', async () => {
  configurePortableRuntimeBinding({ required: true, assertInvocationAllowed: () => { throw new Error('update gate'); } });
  const active = runtime('same-path');
  selectPortableRuntime(active);
  const selected = getSelectedPortableRuntime()!;
  const candidate = registerPortableRuntimeCandidate(active);
  assert.throws(() => mapPythonInvocation(selected.python, ['-c', 'pass']), /update gate/);
  await runPortableRuntimeCandidate(candidate.context, async () => {
    assert.equal(mapPythonInvocation(candidate.context.python, ['-c', 'pass']).command, selected.python);
  });
  assert.throws(() => mapPythonInvocation(candidate.context.python, ['-c', 'pass']), /update gate/);
  candidate.release();
  await assert.rejects(runPortableRuntimeCandidate(candidate.context, async () => undefined), /签名准入/);
  assert.throws(() => mapPythonInvocation(selected.python, ['-c', 'pass']), /update gate/);
});

test('the managed interpreter uses native plugin state for every home, leaving the parent environment intact', () => {
  const python = path.resolve('venv', 'Scripts', 'python.exe');
  const env = { OXLYC_HERMES_PYTHON: python, HERMES_HOME: path.resolve('project'), HERMES_INSTALL_STATE_DIR: path.resolve('old'),
    Hermes_Install_State_Dir: path.resolve('inherited') };
  for (const args of [['-m', 'hermes_cli.main', 'gateway', 'run'], ['-c', 'import hermes_cli.main']]) {
    const child = mapPythonInvocation(python, args, env);
    assert.deepEqual(child.env, { OXLYC_HERMES_PYTHON: python, HERMES_HOME: env.HERMES_HOME });
  }
  assert.equal(env.HERMES_INSTALL_STATE_DIR, path.resolve('old'));
  assert.equal(mapPythonInvocation('other-python', ['-c', 'pass'], env).env, env);
});

test('legacy developer Python invocations preserve their original flags and environment', () => {
  const env = { HERMES_HOME: 'legacy-profile', PYTHONPATH: 'legacy-source' };
  assert.deepEqual(mapPythonInvocation('legacy-python', ['-X', 'utf8', '-c', 'pass'], env),
    { command: 'legacy-python', args: ['-X', 'utf8', '-c', 'pass'], env });
});
