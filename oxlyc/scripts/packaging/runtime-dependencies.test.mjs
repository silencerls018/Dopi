import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { assertRuntimeDependencies, collectRuntimeDependencies } from './runtime-dependencies.mjs';

let root;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-runtime-deps-')); });
afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

it('retains the archive decoder and its offline WASM in production dependencies', () => {
  const require = createRequire(import.meta.url);
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const manifest = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
  expect(manifest.dependencies['libarchive-wasm']).toBe('1.2.0');
  expect(fs.statSync(require.resolve('libarchive-wasm/dist/libarchive.wasm')).size).toBeGreaterThan(100000);
  const source = fs.readFileSync(path.join(appRoot, 'electron/files/archiveReader.ts'), 'utf8');
  fs.writeFileSync(path.join(root, 'archiveReader.js'), ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
  expect(assertRuntimeDependencies(appRoot, root)).toContain('libarchive-wasm');
});

it('retains the PDF ESM loader, worker/font resources and its current-platform canvas native binding in production dependencies', () => {
  const require = createRequire(import.meta.url);
  const appRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
  const source = fs.readFileSync(path.join(appRoot, 'electron/files/pdfText.ts'), 'utf8');
  fs.writeFileSync(path.join(root, 'pdfText.js'), ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
  expect([...collectRuntimeDependencies([root]).keys()]).toEqual(['pdfjs-dist']);
  const manifest = JSON.parse(fs.readFileSync(path.join(appRoot, 'package.json'), 'utf8'));
  expect(manifest.dependencies['pdfjs-dist']).toBe('5.4.624');
  const pdfManifestPath = require.resolve('pdfjs-dist/package.json'), pdfRoot = path.dirname(pdfManifestPath);
  for (const file of ['legacy/build/pdf.mjs', 'legacy/build/pdf.worker.mjs', 'cmaps/UniGB-UCS2-H.bcmap', 'standard_fonts/LiberationSans-Regular.ttf']) {
    expect(fs.statSync(path.join(pdfRoot, file)).isFile()).toBe(true);
  }
  const pdfRequire = createRequire(pdfManifestPath), pdfManifest = pdfRequire('./package.json');
  expect(pdfManifest.optionalDependencies['@napi-rs/canvas']).toBeTruthy();
  const canvas = pdfRequire('@napi-rs/canvas');
  expect(canvas.createCanvas(1, 1).width).toBe(1);
  expect(Object.keys(pdfRequire.cache).some(file => file.endsWith('.node') && /canvas/i.test(file))).toBe(true);
  expect(assertRuntimeDependencies(appRoot, root)).toContain('pdfjs-dist');
});

it('finds runtime imports and require.resolve without treating comments, text or builtins as packages', () => {
  fs.writeFileSync(path.join(root, 'entry.js'), `
    const fs = require('node:fs'); require('electron');
    require.resolve('@vendor/sdk/cli');
    import('runtime-lib/submodule');
    // require('comment-only');
    const help = "require('example-only')";
  `);
  fs.writeFileSync(path.join(root, 'module.mjs'), "import value from 'module-lib'; export { x } from 'export-lib';");
  expect([...collectRuntimeDependencies([root]).keys()].sort())
    .toEqual(['@vendor/sdk', 'export-lib', 'module-lib', 'runtime-lib']);
});

it('rejects runtime-only dependencies incorrectly moved to devDependencies, including resource processes', () => {
  const output = path.join(root, 'dist-electron');
  const music = path.join(root, 'resources/music-workbench');
  fs.mkdirSync(output);
  fs.mkdirSync(music, { recursive: true });
  fs.writeFileSync(path.join(output, 'main.js'), "require('@vendor/sdk');");
  fs.writeFileSync(path.join(music, 'main.js'), "require('audio-runtime');");
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    dependencies: { '@vendor/sdk': '1' }, devDependencies: { 'audio-runtime': '1' },
  }));
  expect(() => assertRuntimeDependencies(root, output)).toThrow('audio-runtime');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    dependencies: { '@vendor/sdk': '1', 'audio-runtime': '1' },
  }));
  expect(assertRuntimeDependencies(root, output)).toEqual(['@vendor/sdk', 'audio-runtime']);
});
