import { expect, it, vi } from 'vitest';
import { libtvDiagnostics } from './libtvDiagnostics';
vi.mock('./libtvLoginIpc', () => ({ libtvStatus: async () => ({ version: '1.2.0', installed: true, needsUpdate: false, connectionState: 'unauthenticated' }) }));
vi.mock('./libtvProcess', () => ({ resolveLibtvBin: () => 'fixture', runLibtvCli: async () => ({ code: 0, stdout: JSON.stringify({ nodeVersion: '24', auth: { token: 'SECRET', userUuid: 'PRIVATE' }, binding: { projectUuid: 'canvas-1', stateFile: { secret: 'HIDDEN' } } }) }) }));
it('diagnostics return an explicit safe subset, never credentials or raw status', async () => {
  const output = await libtvDiagnostics();
  expect(JSON.parse(output)).toMatchObject({ version: '1.2.0', binding: { projectUuid: 'canvas-1' } });
  expect(output).not.toMatch(/SECRET|PRIVATE|HIDDEN|"auth"|"token"|stateFile/);
});
