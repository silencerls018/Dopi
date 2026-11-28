import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { discoverRuntimes } from './runtimeDiscovery';
import { inspectLocalRuntime } from './localRuntimePaths';
import { readRuntimeHints, readRuntimeSelections, rememberRuntimeSelection } from './runtimeRegistry';

const fixtures: string[] = [];
const temp = () => { const value = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-discovery-')); fixtures.push(value); return value; };
const put = (file: string, text = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
function core(directory: string) { put(path.join(directory, 'main.py')); put(path.join(directory, 'comfy', 'cli_args.py')); return directory; }
function portable(directory: string) { const source = core(path.join(directory, 'ComfyUI')), python = path.join(directory, 'python_embeded', 'python.exe'); put(python); return { source, python, directory }; }
afterEach(() => { for (const directory of fixtures.splice(0)) fs.rmSync(directory, { recursive: true, force: true }); });

describe('multi-drive installation discovery without machine-specific configuration', () => {
  it('finds a nested named package before unrelated top-level folders exhaust the same disk quota', async () => {
    const home = temp(), drive = temp();
    for (let index = 0; index < 90; index++) fs.mkdirSync(path.join(drive, 'unrelated-' + index));
    const install = path.join(drive, 'SimpAI', 'SimpAI_win_dev');
    core(path.join(install, 'SimpAI_Studio', 'comfy')); put(path.join(install, 'python_embeded', 'python.exe'));
    const result = await discoverRuntimes({ home, roots: [drive], hints: [], maxDirectories: 70 });
    expect(result.installations).toContainEqual(expect.objectContaining({ directory: install, layout: 'SimpAI 整合包' }));
    expect(result.scanned).toBeLessThanOrEqual(70);
  });
  it('remembers manual selections without starting, survives switching/re-reading, and retains offline entries', async () => {
    const home = temp(), settings = temp(), a = portable(path.join(temp(), 'custom', 'a')), b = portable(path.join(temp(), 'custom', 'b'));
    rememberRuntimeSelection(settings, a.directory, inspectLocalRuntime(a.directory, undefined, []));
    rememberRuntimeSelection(settings, b.directory, inspectLocalRuntime(b.directory, undefined, []));
    expect(readRuntimeSelections(settings).selected).toBe(b.directory);
    expect(readRuntimeSelections(settings).installations).toHaveLength(2);
    expect(inspectLocalRuntime(a.directory, undefined, readRuntimeHints(settings, home)).layout).toBe('Windows 便携版');
    expect(fs.existsSync(path.join(settings, 'comfyui-local.json'))).toBe(false);
    const result = await discoverRuntimes({ home, settings, roots: [], maxDirectories: 1 });
    expect(result.installations).toHaveLength(2);
    fs.renameSync(a.directory, a.directory + '-offline');
    const offline = await discoverRuntimes({ home, settings, roots: [], maxDirectories: 1 });
    expect(offline.installations).toContainEqual(expect.objectContaining({ directory: a.directory, remembered: true, unavailable: true }));
    fs.renameSync(a.directory + '-offline', a.directory);
    expect((await discoverRuntimes({ home, settings, roots: [] })).installations.every(item => !item.unavailable)).toBe(true);
    rememberRuntimeSelection(settings, a.source, inspectLocalRuntime(a.source, undefined, []));
    expect(readRuntimeSelections(settings).installations).toHaveLength(2);
  });
  it('lists installations on multiple drive roots, including two on one drive, keeping each Python separate', async () => {
    const home = temp(), driveC = temp(), driveE = temp(), driveF = temp();
    const installs = [portable(path.join(driveC, 'ComfyUI portable')), portable(path.join(driveE, 'AI', '绘画环境 一')),
      portable(path.join(driveE, 'AI', '绘画环境 二')), portable(path.join(driveF, '任意名字'))];
    const result = await discoverRuntimes({ home, roots: [driveC, driveE, driveF], hints: [] });
    expect(result.installations).toHaveLength(4);
    for (const install of installs) expect(result.installations).toContainEqual(expect.objectContaining({ directory: install.directory, python: install.python }));
  });
  it('does not let a crowded first disk starve later disks', async () => {
    const home = temp(), first = temp(), last = temp();
    for (let index = 0; index < 180; index++) fs.mkdirSync(path.join(first, 'unrelated-' + index));
    const target = portable(path.join(last, 'AI', 'ComfyUI portable'));
    const result = await discoverRuntimes({ home, roots: [first, last], hints: [], maxDirectories: 120 });
    expect(result.installations).toContainEqual(expect.objectContaining({ directory: target.directory }));
    expect(result.scanned).toBeLessThanOrEqual(120); expect(result.limited).toBe(true);
  });
  it('uses saved paths for arbitrary nesting but ignores deleted records and never searches inside models', async () => {
    const home = temp(), drive = temp(), settings = temp();
    const target = portable(path.join(drive, '客户资料', '甲', '乙', '丙', '安装包'));
    portable(path.join(drive, 'ComfyUI', 'models', 'do-not-scan'));
    put(path.join(settings, 'comfyui-local-installations.json'), JSON.stringify([{ directory: target.directory }, { directory: path.join(drive, 'deleted') }]));
    const result = await discoverRuntimes({ home, roots: [drive, path.join(drive, 'offline')], settings });
    expect(result.installations).toHaveLength(1); expect(result.installations[0].directory).toBe(target.directory);
  });
  it('deduplicates a package found via its root, core, history and a junction', async () => {
    const home = temp(), install = portable(path.join(temp(), 'ComfyUI portable')), alias = path.join(temp(), 'alias');
    fs.symlinkSync(install.directory, alias, process.platform === 'win32' ? 'junction' : 'dir');
    const result = await discoverRuntimes({ home, roots: [], hints: [{ directory: install.directory }, { directory: install.source }, { directory: alias }] });
    expect(result.installations).toHaveLength(1); expect(result.installations[0].python).toBe(install.python);
  });
  it('recognizes all three SimpAI selection levels with only the matching package Python', () => {
    const install = path.join(temp(), '软件 空格', 'SimpAI_Studio_win'), studio = path.join(install, 'SimpAI_Studio'), source = core(path.join(studio, 'comfy'));
    const python = path.join(install, 'python_embeded', 'python.exe'); put(python);
    put(path.join(path.dirname(install), '.venv', 'Scripts', 'python.exe'));
    for (const selection of [install, studio, source]) expect(inspectLocalRuntime(selection, undefined, [])).toMatchObject({ python, pythonCandidates: [python], layout: 'SimpAI 整合包' });
  });
  it('supports a renamed package with a local venv and refuses an unrelated parent venv', () => {
    const install = path.join(temp(), '绘画环境'), source = core(path.join(install, 'ComfyUI'));
    const executable = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
    const python = path.join(install, '.venv', executable); put(python);
    expect(inspectLocalRuntime(install, undefined, []).python).toBe(python);
    expect(inspectLocalRuntime(source, undefined, []).python).toBeNull();
    // The user must select the package root or a persisted association, never a neighboring install.
    const other = core(path.join(install, 'second-install'));
    expect(inspectLocalRuntime(other, undefined, []).python).toBeNull();
  });
  it('reports incomplete environments without trying a global Python and ignores main.py impostors', async () => {
    const home = temp(), drive = temp(), source = core(path.join(drive, 'ComfyUI'));
    put(path.join(drive, 'random', 'main.py')); put(path.join(drive, 'python.exe'));
    const result = await discoverRuntimes({ home, roots: [drive], hints: [] });
    expect(result.installations).toEqual([expect.objectContaining({ directory: source, python: null })]);
  });
  it('reads Desktop multiple-install records and explicit external environment associations', async () => {
    const home = temp(), drive = temp();
    const one = portable(path.join(drive, 'One'));
    const two = core(path.join(drive, 'Two', 'ComfyUI')), external = path.join(temp(), 'conda', 'envs', 'comfy', 'python.exe'); put(external);
    put(path.join(home, 'AppData', 'Roaming', 'comfyui-desktop-2', 'installations.json'), JSON.stringify([
      { installPath: one.directory }, { installPath: two, adoptedPythonPath: external }, { installPath: '../../unsafe' }, { installPath: path.join(drive, 'deleted') },
    ]));
    const hints = readRuntimeHints(undefined, home);
    const result = await discoverRuntimes({ home, roots: [], hints });
    expect(result.installations).toHaveLength(2);
    expect(inspectLocalRuntime(two, undefined, hints).python).toBe(external);
    expect(inspectLocalRuntime(one.directory, undefined, hints).python).toBe(one.python);
  });
  it('supports the old Desktop split basePath while preserving its external models', () => {
    const home = temp(), base = temp();
    const source = core(path.join(home, 'AppData', 'Local', 'Programs', 'ComfyUI', 'resources', 'ComfyUI'));
    const python = path.join(base, '.venv', 'Scripts', 'python.exe'); put(python); fs.mkdirSync(path.join(base, 'models'));
    put(path.join(home, 'AppData', 'Roaming', 'ComfyUI', 'config.json'), JSON.stringify({ basePath: base }));
    const candidate = inspectLocalRuntime(base, undefined, readRuntimeHints(undefined, home));
    expect(candidate).toMatchObject({ directory: source, python, installationRoot: base, models: [path.join(base, 'models')] });
  });
  it('refuses an ambiguous package instead of silently picking a backend', () => {
    const root = temp(); core(path.join(root, 'ComfyUI')); core(path.join(root, 'comfy'));
    expect(() => inspectLocalRuntime(root, undefined, [])).toThrow('多个 ComfyUI');
  });
  it('lists two backends in one outer folder with distinct usable selection paths', async () => {
    const folder = path.join(temp(), 'ComfyUI portable'), first = core(path.join(folder, 'ComfyUI')), second = core(path.join(folder, 'comfy'));
    put(path.join(folder, 'python_embeded', 'python.exe'));
    const result = await discoverRuntimes({ home: temp(), roots: [], hints: [{ directory: folder }] });
    expect(result.installations.map(item => item.directory).sort()).toEqual([first, second].sort());
    for (const item of result.installations) expect(inspectLocalRuntime(item.directory, undefined, []).python).toBe(item.python);
  });
});
