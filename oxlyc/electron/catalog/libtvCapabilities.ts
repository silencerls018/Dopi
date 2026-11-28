import { parseLibtvVersion, compareVersions } from './libtvRelease';
import type { LibtvFinished } from './libtvProcess';

export type LibtvRunner = (args: string[]) => Promise<LibtvFinished>;

/** Probe executable contracts, never prose placement in a Skill document. No account or project mutations. */
export async function verifyLibtvCandidate(run: LibtvRunner, expected: string): Promise<void> {
  const version = await run(['--version']);
  if (version.code !== 0 || parseLibtvVersion(version.stdout) !== expected) {
    throw new Error(`LibTV 候选版本不匹配：需要 ${expected}，实际 ${parseLibtvVersion(version.stdout) || 'unknown'}`);
  }
  const checks: [string[], RegExp[]][] = [
    [['login', 'web', '--help'], [/--open/]],
    [['account', 'info', '--help'], [/account\s+info/]],
    [['project', 'list', '--help'], [/--page\b/, /--page-size\b/]],
    [['model', '--help'], [/model/]],
    [['node', '--help'], [/--project\b/, /--run\b/]],
    [['download', '--help'], [/--node\b/, /--out\b/, compareVersions(expected, '1.2.0') >= 0 ? /--watermark\b/ : /--without-ai-watermark\b/]],
  ];
  if (compareVersions(expected, '1.2.0') >= 0) checks.push(
    [['video', 'hd', '--help'], [/--node\b/, /--model\b/]],
    [['video', 'final', '--help'], [/--node\b/, /--project\b/]],
    [['status', '--help'], [/status/]],
  );
  for (const [args, required] of checks) {
    const result = await run(args);
    const help = `${result.stdout}\n${result.stderr}`;
    if (result.code !== 0 || required.some(pattern => !pattern.test(help))) {
      throw new Error(`LibTV 命令兼容性检查失败：${args.join(' ')}`);
    }
  }
}
