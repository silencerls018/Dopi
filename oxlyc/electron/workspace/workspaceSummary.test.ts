import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readWorkspaceManifestSummary, writeWorkspaceManifest } from './workspaceManifest';
import { createWorkspaceProject, listWorkspaceProjects } from './workspaceRepository';
import { workspaceProjectFile } from './workspacePaths';
import type { WorkspaceProjectRecordV2 } from './workspaceTypes';
import { readWorkspaceSummary } from './workspaceSummary';

const roots: string[] = [];
function temp() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-summary-'));
  roots.push(root);
  fs.mkdirSync(path.join(root, '.oxlyc'));
  return root;
}
function record(): WorkspaceProjectRecordV2 {
  return {
    id: 'p', name: 'Film', version: 2, createdAt: 1, updatedAt: 2, savedAt: 2, revision: 1,
    payload: { generationCanvas: { nodes: [{ result: { type: 'image', url: 'oxlyc-local://asset/p/cover.png' } }] }, text: 'x'.repeat(200_000) },
  };
}
afterEach(() => {
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe('project list summaries', () => {
  it('does not cache a stale payload when another process writes during loading', () => {
    const root = temp();
    const manifest = workspaceProjectFile(root);
    fs.writeFileSync(manifest, JSON.stringify(record()));
    readWorkspaceSummary(root, () => {
      fs.writeFileSync(manifest, JSON.stringify({ ...record(), name: 'Concurrent external edit' }));
      return record();
    });
    expect(readWorkspaceManifestSummary(root)?.name).toBe('Concurrent external edit');
  });
  it('reads a small saved summary instead of the full payload, retaining cover and draft metadata', () => {
    const root = temp();
    writeWorkspaceManifest(root, { ...record(), draft: true, seedKey: 'demo' });
    const reads = vi.spyOn(fs, 'readFileSync');
    const summary = readWorkspaceManifestSummary(root);
    expect(summary).toMatchObject({ id: 'p', draft: true, seedKey: 'demo', thumbnail: 'oxlyc-local://asset/p/cover.png' });
    expect(summary).not.toHaveProperty('payload');
    expect(reads.mock.calls.some(([file]) => String(file) === workspaceProjectFile(root))).toBe(false);
    expect(fs.statSync(path.join(root, '.oxlyc', 'project-summary.json')).size).toBeLessThan(2_000);
  });
  it('rebuilds old or corrupt summaries and detects external project edits and deletion', () => {
    const root = temp();
    const manifest = workspaceProjectFile(root);
    fs.writeFileSync(manifest, JSON.stringify(record()));
    expect(readWorkspaceManifestSummary(root)?.name).toBe('Film');
    const summaryFile = path.join(root, '.oxlyc', 'project-summary.json');
    fs.writeFileSync(summaryFile, '{broken');
    expect(readWorkspaceManifestSummary(root)?.id).toBe('p');
    fs.writeFileSync(manifest, JSON.stringify({ ...record(), name: 'Externally renamed film', revision: 7 }));
    expect(readWorkspaceManifestSummary(root)).toMatchObject({ name: 'Externally renamed film', revision: 7 });
    const reads = vi.spyOn(fs, 'readFileSync');
    readWorkspaceManifestSummary(root);
    expect(reads.mock.calls.some(([file]) => String(file) === manifest)).toBe(false);
    fs.unlinkSync(manifest);
    expect(readWorkspaceManifestSummary(root)).toBeNull();
  });
  it('refreshes and removes obsolete covers on save; cache write failures cannot break the project', () => {
    const root = temp();
    writeWorkspaceManifest(root, record());
    const summaryFile = path.join(root, '.oxlyc', 'project-summary.json');
    fs.unlinkSync(summaryFile);
    fs.mkdirSync(summaryFile); // Simulate an unwritable cache destination.
    const next = { ...record(), name: 'Saved', revision: 2, payload: {} };
    expect(() => writeWorkspaceManifest(root, next)).not.toThrow();
    expect(readWorkspaceManifestSummary(root)).toMatchObject({ name: 'Saved', revision: 2 });
    expect(readWorkspaceManifestSummary(root)?.thumbnail).toBeUndefined();
  });
  it('does not read any full project manifests while listing already indexed projects', () => {
    const settingsRoot = temp();
    const defaultProjectsRoot = temp();
    const deps = { settingsRoot, defaultProjectsRoot };
    const manifests: string[] = [];
    for (let i = 0; i < 3; i++) {
      const rootPath = path.join(defaultProjectsRoot, String(i));
      createWorkspaceProject({ rootPath, record: { ...record(), id: `p${i}` } }, deps);
      manifests.push(workspaceProjectFile(rootPath));
    }
    const reads = vi.spyOn(fs, 'readFileSync');
    const projects = listWorkspaceProjects(deps);
    expect(projects).toHaveLength(3);
    expect(projects.every((project) => project.thumbnail === 'oxlyc-local://asset/p/cover.png')).toBe(true);
    expect(reads.mock.calls.filter(([file]) => manifests.includes(String(file)))).toHaveLength(0);
  });
});
