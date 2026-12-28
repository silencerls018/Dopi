import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { checkCodexLogin, startCodexSignIn } from './codexLogin';
import { readCodexModelCatalog } from '../ai/codexAgent/workerLaunch';

const fixture = vi.hoisted(() => ({ command: '' }));
vi.mock('../catalog/codexCli', async importActual => {
  const { buildCodexSpawnInvocation } = await importActual<typeof import('../catalog/codexCli')>();
  return { buildCodexSpawnInvocation, discoverCodexBin: async () => fixture.command,
    buildCodexSpawnEnv: () => ({ SystemRoot: process.env.SystemRoot, FIXTURE_NODE: process.execPath }) };
});

// Exercise actual cmd.exe argument handling, never the machine's installed Codex or account.
it.skipIf(process.platform !== 'win32')('signs in, checks status and reads models through a Windows npm shim in a non-ASCII path', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi Codex 登录-'));
  try {
    fixture.command = path.join(root, 'codex.cmd');
    fs.writeFileSync(fixture.command, '@echo off\r\n"%FIXTURE_NODE%" "%~dp0cli.cjs" %*\r\n');
    fs.writeFileSync(path.join(root, 'cli.cjs'), `
      const fs = require('node:fs'), marker = require('node:path').join(__dirname, 'fixture.ready')
      const [action, subcommand] = process.argv.slice(2)
      if (action === 'login') {
        if (!subcommand) fs.writeFileSync(marker, 'ready')
        else if (subcommand === 'status') console.log(fs.existsSync(marker) ? 'Logged in using ChatGPT' : 'Not logged in')
        else process.exit(2)
      } else if (action === 'app-server' && fs.existsSync(marker) && process.argv.includes('forced_login_method="chatgpt"')) {
        require('node:readline').createInterface({input: process.stdin}).on('line', line => {
          const {id, method} = JSON.parse(line)
          if (method === 'initialized') return
          if (method !== 'initialize' && method !== 'model/list') process.exit(3)
          const result = method === 'model/list' ? {data:[{model:'native'}]} : {}
          console.log(JSON.stringify({id, result}))
        })
      } else process.exit(4)
    `);
    expect((await checkCodexLogin()).error).toContain('尚未登录');
    await expect(startCodexSignIn()).resolves.toEqual({ ok: true, accountType: 'chatgpt' });
    expect((await readCodexModelCatalog(fixture.command, 4000)).models[0].id).toBe('native');
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}, 15_000);
