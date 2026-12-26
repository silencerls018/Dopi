import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { HermesRuntimeManager } from './runtimeManager';

it('keeps the project gateway during a canvas settings reload, then drains it on a real update', async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), 'dopi-project-models-'));
  const home = path.join(root, 'project');
  const managed = path.join(root, 'managed');
  const manager = new HermesRuntimeManager({ env: {
    HERMES_HOME: root, API_SERVER_KEY: 'fixture-key', API_SERVER_PORT: '49152',
  } });
  manager.projectEnvironment = () => ({ HERMES_MANAGED_DIR: managed });
  try {
    const project = manager['forHome'](home);
    const suspend = vi.spyOn(project, 'suspendForUpdate');
    expect(project['env'].HERMES_MANAGED_DIR).toBe(managed);
    expect(manager['env'].HERMES_MANAGED_DIR).toBeUndefined();
    const reloading = manager.restart({ keepProjectBots: true });
    expect(manager['forHome'](home)).toBe(project);
    await reloading;
    expect(suspend).not.toHaveBeenCalled();
    expect(manager['forHome'](home)).toBe(project);
    await manager.suspendForUpdate();
    expect(suspend).toHaveBeenCalledOnce();
    expect(() => manager['forHome'](home)).toThrow('shutting down');
  } finally {
    manager.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
