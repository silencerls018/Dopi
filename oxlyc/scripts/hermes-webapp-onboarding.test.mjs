import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';

// Legacy regression fixtures only. The native Webapp build must never apply these edits.
// Hermes 1.0.0 keeps DesktopOnboardingOverlay mounted between provider changes.
// Its model-confirm exit latches "leaving" forever, so the next open dialog
// is transparent while its modal backdrop still owns all input. Use the
// native immediate-confirm path and the store's existing saving/generation
// semantics. Restrict this workaround to the two affected upstream files.
const digest = text => createHash('sha256').update(text.replace(/\r\n/g, '\n')).digest('hex');
function webappOnboardingFix(source) {
  const overlay = resolve(source, 'apps/desktop/src/components/onboarding/index.tsx');
  const store = resolve(source, 'apps/desktop/src/store/onboarding.ts');
  if (!existsSync(overlay) || !existsSync(store)) return [];
  const view = readFileSync(overlay, 'utf8'), state = readFileSync(store, 'utf8');
  if (digest(view) !== '91ceec91cf6a68946e2b953d6b87c02ca0ed218c4f730af597c8dacae1e69120' ||
      digest(state) !== 'e8a9eb864e672d061325c219283b094c1b1df8c5921210f3371d5fe4ef426d2d') return [];
  const start = view.indexOf('  const finalizeOnboarding = () => {');
  const end = view.indexOf('  // The free-tier intro', start);
  const confirm = state.indexOf('export async function confirmOnboardingModel(');
  const guard = state.indexOf("  if (flow.status !== 'confirming_model')", confirm);
  const finish = state.indexOf('  completeDesktopOnboarding(true)', guard);
  if (start < 0 || end < 0 || confirm < 0 || guard < 0 || finish < 0) throw Error('HERMES_ONBOARDING_LAYOUT_CHANGED');
  return [
    { file: overlay, original: view, updated: view.slice(0, start) +
      '  const finalizeOnboarding = () => { if (!leaving) void confirmOnboardingModel(ctx) }\n\n' + view.slice(end) },
    { file: store, original: state, updated: state.slice(0, guard) +
      '  const generation = flowGeneration\n' + state.slice(guard, finish)
        .replace("flow.status !== 'confirming_model'", "flow.status !== 'confirming_model' || flow.saving")
        .replace('if (manual && !flow.savedModel) {', 'if (manual && !flow.savedModel) {\n    setFlow({ ...flow, saving: true })')
        .replace(/^( +)(notifyGatewayTools|notifyError)\(/gm, '$1if (generation !== flowGeneration) return\n$1$2(') +
      "  if (generation !== flowGeneration || $desktopOnboarding.get().flow.status !== 'confirming_model') return\n" +
      state.slice(finish) },
  ];
}

// Only the disposable Desktop build tree receives these edits. The official
// builder hashes the actual inputs and owns the output receipt. Restore the
// source bytes even if Vite fails, without touching the Python installation.
async function buildWebappWithFix(edits, build) {
  const applied = [];
  try {
    for (const edit of edits) {
      if (readFileSync(edit.file, 'utf8') !== edit.original) throw Error('HERMES_ONBOARDING_INPUT_CHANGED');
      writeFileSync(edit.file, edit.updated);
      applied.push(edit);
    }
    await build();
  } finally {
    for (const edit of applied.reverse()) {
      if (readFileSync(edit.file, 'utf8') === edit.updated) writeFileSync(edit.file, edit.original);
    }
  }
}

const pinned = '2e0157dd930767521e3f9ed1a7f61a7b59a0576d';
const root = fileURLToPath(new URL('../../.runtime/hermes-agent-sources/' + pinned, import.meta.url));
const files = ['apps/desktop/src/components/onboarding/index.tsx', 'apps/desktop/src/store/onboarding.ts'];
const cached = files.every(file => existsSync(join(root, file)));
const temp = [];

function fixture(inputs) {
  const source = mkdtempSync(join(tmpdir(), 'dopi-onboarding-'));
  temp.push(source);
  files.forEach((name, i) => {
    mkdirSync(dirname(join(source, name)), { recursive: true });
    writeFileSync(join(source, name), inputs[i]);
  });
  return source;
}

afterEach(() => {
  for (const source of temp.splice(0)) {
    if (dirname(source) === resolve(tmpdir()) && basename(source).startsWith('dopi-onboarding-')) {
      rmSync(source, { recursive: true, force: true });
    }
  }
});

it('leaves missing or unfamiliar upstream layouts alone', async () => {
  const inputs = ['// later overlay', '// later store'];
  const source = fixture(inputs);
  expect(webappOnboardingFix(join(source, 'missing'))).toEqual([]);
  expect(webappOnboardingFix(source)).toEqual([]);
  const build = vi.fn();
  await buildWebappWithFix([], build);
  expect(build).toHaveBeenCalledOnce();
  expect(files.map(file => readFileSync(join(source, file), 'utf8'))).toEqual(inputs);
});

it.each([true, false])('restores original bytes after a disposable build (success=%s)', async success => {
  const inputs = ['original overlay\r\n', 'original store\n'];
  const source = fixture(inputs);
  const edits = files.map((name, i) => ({ file: join(source, name), original: inputs[i], updated: 'modified ' + i }));
  const output = [];
  const result = buildWebappWithFix(edits, async () => {
    await Promise.resolve();
    output.push(...edits.map(edit => readFileSync(edit.file, 'utf8')));
    if (!success) throw Error('simulated build failure');
  });
  if (success) await result;
  else await expect(result).rejects.toThrow('simulated build failure');
  expect(output).toEqual(edits.map(edit => edit.updated));
  expect(edits.map(edit => readFileSync(edit.file, 'utf8'))).toEqual(inputs);
});

// Run only the verified upstream confirm function and its actual React callback.
// Keep one overlay across opens, replacing the store's I/O with controlled promises.
function overlay() {
  const [view, store] = webappOnboardingFix(root);
  const callback = view.updated.slice(view.updated.indexOf('  const finalizeOnboarding ='), view.updated.indexOf('  // The free-tier intro'));
  const confirm = store.updated.slice(store.updated.indexOf('export async function confirmOnboardingModel('));
  const js = ts.transpileModule(confirm, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText;
  const save = vi.fn(async () => ({})), notifyError = vi.fn(), completed = vi.fn(), notifyGatewayTools = vi.fn();
  const state = { manual: false, flow: { status: 'idle' } };
  const scope = { profile: 'fixture' };
  const env = {
    exports: {}, flowGeneration: 0, $desktopOnboarding: { get: () => state },
    setFlow: flow => { state.flow = flow }, setMainModelAssignment: save, notifyError, notifyGatewayTools,
    completeDesktopOnboarding: () => { state.manual = false; state.flow = { status: 'idle' } },
  };
  runInNewContext(js, env);
  const ui = {
    ctx: { scope, onCompleted: completed }, leaving: false,
    setLeaving: leaving => { ui.leaving = leaving },
    confirmOnboardingModel: ctx => { ui.pending = env.exports.confirmOnboardingModel(ctx) },
  };
  const begin = runInNewContext(callback + '\nfinalizeOnboarding', ui);
  function open(model, manual = true) {
    env.flowGeneration++;
    state.manual = manual;
    state.flow = { status: 'confirming_model', currentModel: model, providerSlug: 'example', saving: false };
  }
  return { state, save, open, scope, ui, completed, notifyError, notifyGatewayTools, begin: () => { begin(); return ui.pending } };
}

describe.skipIf(!cached)('Hermes 1.0.0 provider setup', () => {
  it('edits only the two pinned inputs, builds repeatably and restores both files', async () => {
    const inputs = files.map(file => readFileSync(join(root, file), 'utf8').replace(/\r?\n/g, '\r\n'));
    const source = fixture(inputs);
    const edits = webappOnboardingFix(source);
    expect(edits.map(edit => edit.original)).toEqual(inputs);
    await buildWebappWithFix(edits, async () => {
      expect(files.map(file => readFileSync(join(source, file), 'utf8'))).toEqual(edits.map(edit => edit.updated));
    });
    expect(webappOnboardingFix(source)).toEqual(edits);
    writeFileSync(join(source, files[1]), inputs[1] + '// changed upstream\n');
    expect(webappOnboardingFix(source)).toEqual([]);
  });

  it('keeps the card visible while saving, ignores double clicks, then confirms a second opening', async () => {
    const app = overlay();
    const slow = Promise.withResolvers();
    app.save.mockReturnValueOnce(slow.promise);
    app.open('first');
    const first = app.begin();
    expect(app.state.flow.saving).toBe(true);
    expect(app.ui.leaving).toBe(false);
    void app.begin();
    expect(app.save).toHaveBeenCalledExactlyOnceWith({ provider: 'example', model: 'first' }, app.scope, { skipConfirmPrompt: true });
    expect(app.completed).not.toHaveBeenCalled();
    slow.resolve({ gateway_tools: ['ready'] });
    await first;
    expect(app.notifyGatewayTools).toHaveBeenCalledWith(['ready']);
    expect(app.state.manual).toBe(false);
    app.open('second');
    await app.begin();
    expect(app.save).toHaveBeenLastCalledWith({ provider: 'example', model: 'second' }, app.scope, { skipConfirmPrompt: true });
    expect(app.completed).toHaveBeenCalledTimes(2);
    expect(app.ui.leaving).toBe(false);
  });

  it.each([true, false])('ignores the previous save after a new dialog opens (success=%s)', async success => {
    const app = overlay();
    const slow = Promise.withResolvers();
    app.open('old');
    app.save.mockReturnValueOnce(slow.promise);
    const old = app.begin();
    app.open('current');
    if (success) slow.resolve({});
    else slow.reject(Error('stale failure'));
    await old;
    expect(app.notifyGatewayTools).not.toHaveBeenCalled();
    expect(app.notifyError).not.toHaveBeenCalled();
    expect(app.completed).not.toHaveBeenCalled();
    expect(app.state.flow).toMatchObject({ currentModel: 'current', saving: false });
    await app.begin();
    expect(app.completed).toHaveBeenCalledOnce();
  });

  it('reports save failure, releases the dialog and lets the next provider complete', async () => {
    const app = overlay();
    app.open('unavailable');
    app.save.mockRejectedValueOnce(Error('failed'));
    await app.begin();
    expect(app.notifyError).toHaveBeenCalledOnce();
    expect(app.state.manual).toBe(false);
    expect(app.ui.leaving).toBe(false);
    app.open('next');
    await app.begin();
    expect(app.completed).toHaveBeenCalledTimes(2);
  });

  it('keeps first-run and already-saved confirmations free of extra writes', async () => {
    const app = overlay();
    app.open('first', false);
    await app.begin();
    app.open('existing');
    app.state.flow.savedModel = true;
    await app.begin();
    expect(app.save).not.toHaveBeenCalled();
    expect(app.completed).toHaveBeenCalledTimes(2);
  });
});
