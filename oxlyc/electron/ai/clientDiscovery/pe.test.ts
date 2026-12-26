import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { writePeFixture } from './peFixtures';
import { isWindowsConsoleExecutable, isWindowsDesktopExecutable } from './pe';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-pe-')); });
afterEach(() => {
  if (path.dirname(path.resolve(root)) !== path.resolve(os.tmpdir())) throw new Error('Unexpected fixture root');
  fs.rmSync(root, { recursive: true, force: true });
});
it('distinguishes console apps, desktop apps and invalid files without spawning them', () => {
  const file = path.join(root, '应用程序.EXE');
  expect(isWindowsConsoleExecutable(file)).toBe(false);
  expect(isWindowsConsoleExecutable(writePeFixture(file, 3, 0x10b))).toBe(true);
  expect(isWindowsConsoleExecutable(writePeFixture(file, 3, 0x20b))).toBe(true);
  expect(isWindowsDesktopExecutable(file)).toBe(false);
  expect(isWindowsConsoleExecutable(writePeFixture(file, 2))).toBe(false);
  expect(isWindowsDesktopExecutable(file)).toBe(true);
  expect(isWindowsConsoleExecutable(writePeFixture(file, 3, 0))).toBe(false);
  const dll = fs.readFileSync(writePeFixture(file));
  dll.writeUInt16LE(0x2002, dll.readUInt32LE(60) + 22);
  fs.writeFileSync(file, dll);
  expect(isWindowsConsoleExecutable(file)).toBe(false);
  fs.writeFileSync(file, dll.subarray(0, 100));
  expect(isWindowsConsoleExecutable(file)).toBe(false);
  fs.writeFileSync(file, 'echo this is not an executable');
  expect(isWindowsConsoleExecutable(file)).toBe(false);
});
