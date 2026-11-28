import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { graph } from './crewContractTestFixtures';
import { validateProductionCrewCandidate } from './promptExportRuntime';
import { finalPromptArtifacts, parseFinalPromptResult } from './promptExport';
import { writeHistoricalPromptFixture } from '../../tests/support/historicalPromptFixture';

const python = process.env.OXLYC_CREW_TEST_PYTHON;
const source = process.env.OXLYC_CREW_TEST_SOURCE;
describe.skipIf(!python || !source)('installed Hermes: isolated complete crew compatibility', () => {
  it('checks actual tool hooks, formal handoffs, recovery, model failure diagnosis and project isolation without an LLM', async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-crew-fixture-'));
    try {
      const fixture = path.join(temporary, 'graph.json');
      fs.writeFileSync(fixture, JSON.stringify(graph()));
      const script = path.resolve('resources/hermes-plugins/oxlyc-project-board/check_hermes_compat.py');
      const result = spawnSync(python!, ['-X', 'utf8', script, source!, process.execPath, fixture], {
        encoding: 'utf8', timeout: 55000, windowsHide: true,
      });
      expect(result.status, result.stderr + '\n' + result.stdout).toBe(0);
      expect(result.stdout).toContain('enforces root/departments/final');
      expect(result.stdout).toContain('progressing local repair continues');
      expect(result.stdout).toContain('isolated DBs');
      expect(result.stdout).toContain('screen-space final keeps internal continuity out of prompts');
      expect(result.stdout).toContain('real Hermes provider/response-retry phases catch truncation before post_api_request');
      expect(result.stdout).toContain('real selected tools -> provider boundary -> tool validator -> scoped dispatch -> draft disk');
      expect(result.stdout).toContain('real root sequential repairs preserve earlier fixes');
      expect(result.stdout).toContain('real Hermes malformed save envelopes repaired without rewriting inner arguments');
      expect(result.stdout).toContain('typed final unit auto-scaffold, idempotent save, cross-variant reuse and quality rejection/repair through real Hermes; tool search on');
      expect(result.stdout).toContain('typed final unit auto-scaffold, idempotent save, cross-variant reuse and quality rejection/repair through real Hermes; tool search off');
      expect(result.stdout).toContain('typed final preserves strict generation-plan validation and exact start/end states');
      const completed = JSON.parse(fs.readFileSync(path.join(temporary, 'completed-graph.json'), 'utf8'));
      const project = path.join(temporary, 'project');
      const desktop = path.join(temporary, 'desktop');
      fs.mkdirSync(project); fs.mkdirSync(desktop);
      const task = completed.shows.t_final.task;
      const validation = await validateProductionCrewCandidate(task, completed.tasks, { runCli: async args => {
        const value = args[3] === 'show' ? completed.shows[args[4]] : null;
        if (!value) throw new Error('Unexpected validation command: ' + args.join(' '));
        return { code: 0, stdout: JSON.stringify(value), stderr: '' };
      } });
      expect(validation).toEqual({ ok: true });
      const { entry } = writeHistoricalPromptFixture({ result: task.result, taskId: task.id, taskTitle: task.title || '', sessionId: task.session_id || '',
        projectId: completed.projectId, boardId: completed.boardId, projectRoot: project, desktopRoot: desktop });
      const final = JSON.parse(completed.shows.t_final.task.result);
      for (const { key: variant } of finalPromptArtifacts(parseFinalPromptResult(task.result)!)) {
        const projectFile = entry.destinations.project?.files?.[variant]?.path || '';
        const desktopFile = entry.destinations.desktop?.files?.[variant]?.path || '';
        expect(projectFile.startsWith(project + path.sep)).toBe(true);
        expect(desktopFile.startsWith(desktop + path.sep)).toBe(true);
        const bytes = fs.readFileSync(projectFile);
        expect(bytes).toEqual(fs.readFileSync(desktopFile));
        for (const unit of final.variants[variant]) expect(bytes.toString('utf8')).toContain(unit.prompt);
      }
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }, 60000);
});
