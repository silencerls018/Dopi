import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { runtimeEnvironment } from './runtimeProcess';

type RuntimeLocation = { directory: string; python: string };
export type DependencyAudit = { issues: Array<{ requirement: string; installed: string | null }>; unsupported: string[] };
// Metadata only: no core/plugin imports and no execution of arbitrary bundle update scripts.
const auditScript = `import sys,json,importlib.metadata as md
from pathlib import Path
try:
 from packaging.requirements import Requirement
except ImportError:
 from pip._vendor.packaging.requirements import Requirement
root=Path(sys.argv[1]).resolve(); issues=[]; unsupported=[]; seen=set()
def read(file):
 file=file.resolve()
 if file in seen: return
 seen.add(file)
 if not file.is_relative_to(root) or len(seen)>20: unsupported.append(str(file)); return
 for line in file.read_text(encoding='utf-8-sig').splitlines():
  text=line.split(' #',1)[0].strip()
  if not text or text.startswith('#'): continue
  if text.startswith('-r '):
   read(file.parent/text[3:].strip()); continue
  try:
   req=Requirement(text)
   if req.url: raise ValueError('direct URL')
   if req.marker and not req.marker.evaluate(): continue
   try: installed=md.version(req.name)
   except md.PackageNotFoundError: installed=None
   if installed is None or (req.specifier and not req.specifier.contains(installed,prereleases=True)):
    issues.append({'requirement':str(req),'installed':installed})
  except Exception: unsupported.append(text)
read(root/'requirements.txt')
print(json.dumps({'issues':issues,'unsupported':unsupported}))`;

export async function auditRuntimeDependencies(copy: RuntimeLocation, root: string, signal: AbortSignal): Promise<DependencyAudit> {
  if (!fs.existsSync(path.join(copy.directory, 'requirements.txt'))) return { issues: [], unsupported: [] };
  const { stdout } = await promisify(execFile)(copy.python, ['-I', '-B', '-c', auditScript, copy.directory], { cwd: root, env: runtimeEnvironment(root, copy.python), windowsHide: true, timeout: 30_000, signal, maxBuffer: 1024 ** 2 });
  return JSON.parse(stdout.trim());
}
export async function ensureRuntimeDependencies(runtime: RuntimeLocation, root: string, signal: AbortSignal): Promise<void> {
  const audit = await auditRuntimeDependencies(runtime, root, signal), report = path.join(root, 'dependencies.json');
  fs.writeFileSync(report, JSON.stringify(audit, null, 2));
  if (audit.issues.length) throw new Error('配套依赖不满足核心版本要求：\n' + audit.issues.map(item => `${item.requirement}（现有 ${item.installed || '未安装'}）`).join('\n') + '\n请使用此整合包的更新/修复功能后重试，或直接连接它已启动的服务。Dopi 未修改依赖。检查报告：' + report);
}
