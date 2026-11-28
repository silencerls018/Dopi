// Explicit one-shot fixture generation for historical delivery compatibility tests.
// This does not scan boards, schedule work, retry, or run in the application.
import {
  buildFinalPromptArtifactDestinationPaths, finalPromptArtifacts, parseFinalPromptResult,
  sha256Text, writeFileAtomicVerified,
} from '../../electron/kanban/promptExport';
import type { PromptExportLedgerEntry, PromptExportDestinationLedger } from '../../electron/kanban/promptExportLedgerTypes';

export function writeHistoricalPromptFixture(input: {
  result: string; taskId: string; taskTitle: string; sessionId: string;
  boardId: string; projectId: string; projectRoot: string; desktopRoot: string;
  env?: NodeJS.ProcessEnv;
}): { entry: PromptExportLedgerEntry; unchanged: boolean } {
  const payload = parseFinalPromptResult(input.result, input.env);
  if (!payload) throw new Error('Historical prompt fixture is not a valid final result');
  const artifacts = finalPromptArtifacts(payload);
  const paths = buildFinalPromptArtifactDestinationPaths({ ...input, payload });
  const destinations: PromptExportLedgerEntry['destinations'] = {};
  let unchanged = true;
  for (const kind of ['project', 'desktop'] as const) {
    const files: NonNullable<PromptExportDestinationLedger['files']> = {};
    for (const artifact of artifacts) {
      const written = writeFileAtomicVerified(paths[kind][artifact.key], artifact.content);
      if (!written.ok) throw new Error(written.error);
      unchanged &&= Boolean(written.unchanged);
      files[artifact.key] = { path: written.path, status: 'written', sha256: written.sha256, updatedAt: 1 };
    }
    const primary = files[artifacts[0].key]!;
    destinations[kind] = { ...primary, files, sha256: artifacts.length === 1 ? primary.sha256
      : sha256Text(artifacts.map(artifact => `${artifact.key}:${files[artifact.key]!.sha256}`).join('\n')) };
  }
  return { unchanged, entry: {
    boardId: input.boardId, taskId: input.taskId, projectId: input.projectId, sessionId: input.sessionId,
    resultHash: sha256Text(input.result), state: 'complete', destinations, attempts: 0, updatedAt: 1,
  } };
}
