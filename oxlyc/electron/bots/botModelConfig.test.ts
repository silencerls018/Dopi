import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { atomicModelWrite } from './botModelConfig';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-model-write-')); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });
const locked = () => Object.assign(new Error('EPERM: target is temporarily held'), { code: 'EPERM' });
it('retries a Windows sharing violation without deleting the existing configuration', () => {
  const file = path.join(root, 'config.yaml'); fs.writeFileSync(file, 'old');
  const rename = fs.renameSync.bind(fs);
  const calls = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
    expect(fs.readFileSync(file, 'utf8')).toBe('old'); throw locked();
  }).mockImplementation(rename);
  atomicModelWrite(file, 'new');
  expect(calls).toHaveBeenCalledTimes(2);
  expect(fs.readFileSync(file, 'utf8')).toBe('new');
  expect(fs.readdirSync(root)).toEqual(['config.yaml']);
});
it('does not rewrite byte-identical provider/config data during refresh', () => {
  const file = path.join(root, 'config.yaml'); fs.writeFileSync(file, 'same');
  const rename = vi.spyOn(fs, 'renameSync');
  atomicModelWrite(file, 'same'); expect(rename).not.toHaveBeenCalled();
});
it('retains the original config and reports a persistent lock after bounded retries', () => {
  const file = path.join(root, 'config.yaml'); fs.writeFileSync(file, 'old');
  const rename = vi.spyOn(fs, 'renameSync').mockImplementation(() => { throw locked(); });
  expect(() => atomicModelWrite(file, 'new')).toThrow(/EPERM/);
  expect(rename).toHaveBeenCalledTimes(6);
  expect(fs.readFileSync(file, 'utf8')).toBe('old');
  expect(fs.readdirSync(root)).toEqual(['config.yaml']);
});
