import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const python = process.env.OXLYC_CREW_TEST_PYTHON;
const source = process.env.OXLYC_CREW_TEST_SOURCE;
describe.skipIf(!python || !source)('installed Hermes: native project and crew hooks', () => {
  it('routes isolated boards, transfers acting to camera and preserves work across native compression', () => {
    const script = path.resolve('scripts/check-crew-integration.mjs');
    const run = spawnSync(process.execPath, [script, python!, source!], {
      encoding: 'utf8', timeout: 110000, windowsHide: true,
    });
    expect(run.error).toBeUndefined();
    expect(run.status, run.stderr + '\n' + run.stdout).toBe(0);
    for (const scenario of ['test_native_boards_keep_default_and_other_project_tasks_separate',
      'test_same_turn_binding_follows_real_native_compression_chain',
      'test_native_final_completion_binds_return_turn_and_next_camera_dispatch', 'NativeHostHookIntegrationTests']) {
      expect(run.stdout).toContain(scenario);
    }
  }, 120000);
});
