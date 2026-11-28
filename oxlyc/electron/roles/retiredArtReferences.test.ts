import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RETIRED_ART_REFERENCES, retireLegacyArtReferences } from './retiredArtReferences';

let home: string;
const refs = () => path.join(home, 'skills/production-design/references');
beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-retire-art-'));
  fs.mkdirSync(refs(), { recursive: true });
  for (const name of RETIRED_ART_REFERENCES) fs.writeFileSync(path.join(refs(), name), `original ${name}\r\n`);
});
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(home, { recursive: true, force: true }); });

it('backs up exact bytes, removes only the six references and preserves current rules and project data', () => {
  const keep = ['skills/production-design/SKILL.md', 'skills/production-design/references/my-reference.md', 'SOUL.md', 'config.yaml', 'state.db', 'memories/MEMORY.md'];
  for (const rel of keep) {
    fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
    fs.writeFileSync(path.join(home, rel), `user content ${rel}`);
  }
  const result = retireLegacyArtReferences('production-designer', home);
  expect(result.removed).toHaveLength(6);
  expect(result.updated).toEqual([]);
  for (const rel of result.removed) {
    expect(fs.existsSync(path.join(home, rel))).toBe(false);
    expect(fs.readFileSync(path.join(result.backupPath!, rel), 'utf8')).toBe(`original ${path.basename(rel)}\r\n`);
  }
  for (const rel of keep) expect(fs.readFileSync(path.join(home, rel), 'utf8')).toBe(`user content ${rel}`);
  expect(JSON.parse(fs.readFileSync(path.join(result.backupPath!, 'manifest.json'), 'utf8'))).toHaveLength(6);
  expect(retireLegacyArtReferences('production-designer', home)).toEqual({ removed: [], updated: [] });
  const resurrected = path.join(refs(), RETIRED_ART_REFERENCES[0]);
  fs.writeFileSync(resurrected, 'reintroduced customized copy');
  const retry = retireLegacyArtReferences('production-designer', home);
  expect(retry.backupPath).not.toBe(result.backupPath);
  expect(fs.readFileSync(path.join(retry.backupPath!, retry.removed[0]), 'utf8')).toBe('reintroduced customized copy');
  expect(fs.existsSync(resurrected)).toBe(false);
});

it('patches only known obsolete citations, retaining surrounding customized rules', () => {
  const file = path.join(home, 'skills/production-design/SKILL.md');
  fs.writeFileSync(file, 'my rule\r\n不照抄 references/lira-art-*.md 里别的项目的模型路由。\r\nother rule');
  const result = retireLegacyArtReferences('production-designer', home);
  expect(result.updated).toEqual(['skills/production-design/SKILL.md']);
  expect(fs.readFileSync(file, 'utf8')).toBe('my rule\r\n依据当前模型能力与本场需求选用，不套用其他项目的固定模型路由。\r\nother rule');
});

it('does not touch another role or delete anything if backup fails', () => {
  expect(retireLegacyArtReferences('screenwriter', home)).toEqual({ removed: [], updated: [] });
  vi.spyOn(fs, 'writeFileSync').mockImplementation(() => { throw new Error('backup unavailable'); });
  expect(() => retireLegacyArtReferences('production-designer', home)).toThrow('backup unavailable');
  for (const name of RETIRED_ART_REFERENCES) expect(fs.readFileSync(path.join(refs(), name), 'utf8')).toBe(`original ${name}\r\n`);
});

it('refuses linked skill directories without deleting external files', () => {
  const external = path.join(home, 'external');
  fs.renameSync(path.join(home, 'skills/production-design'), external);
  fs.symlinkSync(external, path.join(home, 'skills/production-design'), 'junction');
  expect(() => retireLegacyArtReferences('production-designer', home)).toThrow('Refusing linked');
  for (const name of RETIRED_ART_REFERENCES) expect(fs.existsSync(path.join(external, 'references', name))).toBe(true);
});

it('ships no active retired references, citations or copy-migration rows', () => {
  const bundle = path.resolve('resources/film-crew-profiles-v2');
  expect(fs.existsSync(`${bundle}.zip`)).toBe(false);
  const active = path.join(bundle, 'profiles/production-designer/skills/production-design');
  for (const name of RETIRED_ART_REFERENCES) expect(fs.existsSync(path.join(active, 'references', name))).toBe(false);
  const docs = [fs.readFileSync(path.join(active, 'SKILL.md'), 'utf8'),
    ...fs.readdirSync(path.join(active, 'references')).filter(name => name.endsWith('.md')).map(name => fs.readFileSync(path.join(active, 'references', name), 'utf8'))];
  expect(docs.join('\n')).not.toMatch(/lira-art-|cinedance-location-map/);
  const migrations = fs.readdirSync(bundle).filter(name => name.endsWith('migration.json'));
  for (const name of migrations) {
    const rows = JSON.parse(fs.readFileSync(path.join(bundle, name), 'utf8'));
    for (const row of rows) {
      if (row.path && row.action !== 'retire') expect(fs.existsSync(path.join(bundle, 'profiles', row.profile, row.path)), `${name}: ${row.path}`).toBe(true);
    }
  }
  const coverage = JSON.parse(fs.readFileSync(path.join(bundle, 'audit/coverage-manifest.json'), 'utf8'));
  const assignments = coverage.sources.flatMap((source: { assignments: Array<{ status?: string; retired_reference_file?: string }> }) => source.assignments);
  for (const name of RETIRED_ART_REFERENCES) {
    expect(assignments.find((row: { retired_reference_file?: string }) => row.retired_reference_file?.endsWith(`/${name}`))?.status).toBe('retired');
  }
});
