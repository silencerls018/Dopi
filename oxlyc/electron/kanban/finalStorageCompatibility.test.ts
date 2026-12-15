import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it, vi } from 'vitest';
import { graph } from './crewContractTestFixtures';
import { writeHistoricalPromptFixture } from '../../tests/support/historicalPromptFixture';
import { finalPromptArtifacts } from './promptExport';

const python = process.env.OXLYC_CREW_TEST_PYTHON;
const source = process.env.OXLYC_CREW_TEST_SOURCE;
describe.skipIf(!python || !source)('native final storage and historical delivery format', () => {
  it('reads saved v1, v2 and v3 results through native Hermes and preserves project and desktop text', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-final-storage-'));
    try {
      fs.writeFileSync(path.join(root, 'fixture.json'), JSON.stringify(graph()));
      const processResult = spawnSync(python!, ['-B', '-X', 'utf8', path.resolve('resources/hermes-plugins/oxlyc-project-board/check_final_storage_compat.py'),
        source!, root], { encoding: 'utf8', timeout: 45000, windowsHide: true });
      expect(processResult.status, processResult.stdout + '\n' + processResult.stderr).toBe(0);
      const cases = JSON.parse(fs.readFileSync(path.join(root, 'completed.json'), 'utf8'));
      expect(cases.map((item: { expected: { schema: string } }) => item.expected.schema))
        .toEqual(['final-prompt/v1', 'final-video-prompts/v2', 'final-video-prompts/v3']);
      fs.writeFileSync(path.join(root, 'crew-acceptance.json'), '{"enabled":false}');
      vi.stubEnv('HERMES_HOME', root);
      for (const item of cases) {
        const project = path.join(root, item.projectId);
        const desktop = path.join(root, 'desktop');
        fs.mkdirSync(project);
        const options = { result: item.task.result, taskId: item.task.id, taskTitle: item.task.title || '', sessionId: item.task.session_id || '',
          projectId: item.projectId, boardId: item.boardId, projectRoot: project, desktopRoot: desktop };
        const { entry } = writeHistoricalPromptFixture(options);
        for (const artifact of finalPromptArtifacts(item.expected)) {
          for (const destination of ['project', 'desktop'] as const) {
            const file = entry.destinations[destination]!.files![artifact.key]!;
            expect(fs.readFileSync(file.path, 'utf8')).toBe(artifact.content);
          }
        }
        expect(writeHistoricalPromptFixture(options).unchanged).toBe(true);
      }
    } finally {
      vi.unstubAllEnvs();
      fs.rmSync(root, { recursive: true, force: true });
    }
  }, 60000);
});
