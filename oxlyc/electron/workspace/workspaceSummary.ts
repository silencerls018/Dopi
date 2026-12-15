import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile';
import { deriveProjectCoverFromRaw } from './projectCoverDerive';
import { assertInsideWorkspace, workspaceOxlycDir, workspaceProjectFile } from './workspacePaths';
import { workspaceProjectRecordSchema, type WorkspaceProjectRecordV2 } from './workspaceTypes';

const summarySchema = workspaceProjectRecordSchema.omit({ payload: true }).extend({
  savedAt: z.number().finite(),
  revision: z.number().int().nonnegative(),
  thumbnail: z.string().optional(),
  thumbnailUrls: z.array(z.string()).max(4).optional(),
  coverVideoUrl: z.string().optional(),
});
const cacheSchema = z.object({ version: z.literal(1), source: z.string(), summary: summarySchema });
export type WorkspaceManifestSummary = z.infer<typeof summarySchema>;

function summaryPath(rootPath: string): string {
  return assertInsideWorkspace(rootPath, path.join(workspaceOxlycDir(rootPath), 'project-summary.json'));
}

function manifestSignature(rootPath: string): string {
  const stat = fs.statSync(workspaceProjectFile(rootPath));
  return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

function summarize(record: WorkspaceProjectRecordV2): WorkspaceManifestSummary {
  const { payload: _payload, ...summary } = record;
  const cover = deriveProjectCoverFromRaw(record);
  return {
    ...summary,
    ...(cover.imageUrls.length ? { thumbnail: cover.imageUrls[0], thumbnailUrls: cover.imageUrls } : {}),
    ...(cover.videoUrl ? { coverVideoUrl: cover.videoUrl } : {}),
  };
}

/** Cache failure must never turn a successful project save into an error. */
export function writeWorkspaceSummary(rootPath: string, record: WorkspaceProjectRecordV2): WorkspaceManifestSummary {
  const summary = summarize(record);
  try {
    writeJsonFileAtomic(summaryPath(rootPath), { version: 1, source: manifestSignature(rootPath), summary });
  } catch { /* Read-only directories and missing caches fall back to the manifest. */ }
  return summary;
}

/** Renaming changes no canvas data. Reuse the known cover without loading the entire manifest on the UI's next read. */
export function renameWorkspaceSummary(root: string, cached: WorkspaceManifestSummary, fields: {
  name: string; updatedAt: number; savedAt: number; revision: number
}): void {
  try {
    writeJsonFileAtomic(summaryPath(root), { version: 1, source: manifestSignature(root),
      summary: { ...cached, ...fields, lastKnownRootPath: root, draft: undefined } });
  } catch { /* The standard cache reader can rebuild this file. */ }
}

export function readWorkspaceSummary(
  rootPath: string,
  loadManifest: () => WorkspaceProjectRecordV2 | null,
): WorkspaceManifestSummary | null {
  let source: string | undefined;
  try {
    source = manifestSignature(rootPath);
    const cached = cacheSchema.safeParse(readJsonFile(summaryPath(rootPath)));
    if (cached.success && cached.data.source === source) return cached.data.summary;
  } catch { /* Missing, stale or corrupt sidecars are rebuildable. */ }
  const record = loadManifest();
  if (!record) return null;
  // A migration or another process may replace the manifest during the read.
  // Never stamp the older payload with the newer file's signature.
  try {
    if (source === manifestSignature(rootPath)) return writeWorkspaceSummary(rootPath, record);
  } catch { /* A concurrently removed project must not get a fresh cache. */ }
  return summarize(record);
}
