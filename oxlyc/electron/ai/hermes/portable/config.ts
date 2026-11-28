import { assertVerifiedRelease, fail, type ReleasePolicy, type VerifiedRelease } from './manifest';
import type { PortableRuntimeSource } from '../../../shared/portableRuntime';
import type { DownloadConfiguration } from './store';

export const PORTABLE_BASELINE_RELEASE = 'hermes-0.23.1-dopi.1-win-x64';
const releases = 'https://github.com/silencerls018/hermes-portable/releases';
export const PORTABLE_BOOTSTRAP_URL = `${releases}/download/${PORTABLE_BASELINE_RELEASE}/release.json`;
export const PORTABLE_UPDATE_URL = `${releases}/latest/download/release.json`;
export const PORTABLE_CNB_ASSETS = 'https://cnb.cool/oclyc/oxlyc/-/commit-assets/download/34966c3f6716a66926c9facb14585f3cd1f54a26';
export const PORTABLE_DOWNLOAD_ORIGINS: ReadonlySet<string> = new Set([
  'https://github.com', 'https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com',
]);
const cnbOrigins: ReadonlySet<string> = new Set(['https://cnb.cool', 'https://asset.cnb.cool']);

export function parsePortableRuntimeSource(value: unknown): PortableRuntimeSource {
  if (value !== 'github' && value !== 'cnb') throw Error('INVALID_RUNTIME_DOWNLOAD_SOURCE');
  return value;
}

/** A mirror changes transport only. Never rewrite the signed payload or admit
 * a renderer-provided URL, repository, release tag, or archive filename. */
export function portableArchiveUrl(source: PortableRuntimeSource, release: VerifiedRelease): string {
  assertVerifiedRelease(release);
  if (source === 'github') return release.archive.url;
  parsePortableRuntimeSource(source);
  const original = new URL(release.archive.url);
  const prefix = `/silencerls018/hermes-portable/releases/download/${release.releaseId}/`;
  const filename = original.pathname.slice(prefix.length);
  const expectedFilename = `Hermes-${release.releaseId.slice('hermes-'.length)}.tar.gz`;
  if (original.origin !== 'https://github.com' || original.username || original.password || original.search || original.hash
    || !original.pathname.startsWith(prefix) || !release.releaseId.startsWith('hermes-') || filename !== expectedFilename)
    fail('UNSUPPORTED_RUNTIME_MIRROR_ARCHIVE');
  return `${PORTABLE_CNB_ASSETS}/${filename}`;
}

export function portableDownloadConfiguration(source: PortableRuntimeSource): DownloadConfiguration {
  parsePortableRuntimeSource(source);
  return {
    bootstrapUrl: source === 'github' ? PORTABLE_BOOTSTRAP_URL : `${PORTABLE_CNB_ASSETS}/${PORTABLE_BASELINE_RELEASE}-release.json`,
    // A dedicated runtime stable attachment cannot follow desktop installer releases.
    updateUrl: source === 'github' ? PORTABLE_UPDATE_URL : `${PORTABLE_CNB_ASSETS}/release.json`,
    network: { allowedOrigins: source === 'github' ? PORTABLE_DOWNLOAD_ORIGINS : cnbOrigins,
      resolveArchiveUrl: release => portableArchiveUrl(source, release) },
  };
}
const publicKeyPem = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEADpLsX2VirD6C0gHFHY9hHMEY2Gn21+tNDWEESZHVN5M=\n-----END PUBLIC KEY-----\n';

export function portableReleasePolicy(appVersion: string): ReleasePolicy {
  return { publicKeyPem, appVersion, platform: process.platform, arch: process.arch,
    allowedOrigins: PORTABLE_DOWNLOAD_ORIGINS, minimumSequence: 1 };
}

const explanations: Record<string, string> = {
  RUNTIME_DOWNLOAD_REQUIRED: '尚未下载 Agent。需要使用时，请点击“下载 Agent”。',
  HERMES_RUNTIME_LOCATION_NOT_WRITABLE: '无法在程序安装位置写入 Agent 运行环境。请将 Dopi 安装到当前账户可写的目录后重试；不会改存到 C 盘用户目录。',
  HERMES_RUNTIME_STORAGE_UNOWNED: '安装位置旁已有无法确认归属的运行环境目录，请选择其他安装位置；现有文件未被改动。',
  HERMES_RUNTIME_STORAGE_INVALID: '运行环境目录不安全或归属记录不匹配，请检查安装位置；现有数据未被删除。',
  HERMES_RUNTIME_OFFICIAL_REBUILD_REQUIRED: '安装位置已更换，原官方源码版需要重新构建。请在 Agent 更新中选择“官方最新版”重新安装，或明确切换到稳定版；聊天、角色和项目数据保留。',
  HERMES_RUNTIME_MIGRATION_FAILED: 'Agent 运行环境迁移未完成，请检查磁盘空间与目录权限后重试；聊天、角色和项目数据不受影响。',
  OFFICIAL_BUILD_TEMP_PATH_TOO_LONG: '程序安装路径过长，无法完成官方源码构建。请使用较短的安装目录，例如 D:\\Apps\\Dopi。',
  INSUFFICIENT_RUNTIME_DISK_SPACE: '磁盘空间不足，请清理空间后重试。',
  DOWNLOAD_TIMEOUT: '下载超时，请检查网络或代理后重试。',
  DOWNLOAD_IDLE_TIMEOUT: '下载连接中断，请检查网络或代理后重试。',
  DOWNLOAD_HTTP_ERROR: '暂时无法下载运行环境，请检查网络或代理后重试。',
  DOWNLOAD_HASH_MISMATCH: '下载文件不完整，已停止安装，请重试。',
  PAYLOAD_FILE_HASH_MISMATCH: '运行环境文件已改变，请使用“修复运行环境”。',
  PAYLOAD_FILE_SIZE_MISMATCH: '运行环境文件已改变，请使用“修复运行环境”。',
  UNKNOWN_PAYLOAD_MEMBER: '运行环境文件已改变，请使用“修复运行环境”。',
  MISSING_PAYLOAD_MEMBER: '运行环境文件缺失，请使用“修复运行环境”。',
  RUNTIME_DOWNGRADE_REJECTED: '暂时没有可用的新版本。',
  RUNTIME_REPAIR_REQUIRES_RESTART: '运行环境文件已改变，请关闭 Dopi 后重新打开，再修复运行环境。',
  OFFICIAL_RUNTIME_TOOLCHAIN_MISSING: '官方环境的构建工具缓存已缺失。请先在稳定版通道下载并切换到绿色版，再更新官方最新版；当前环境保持不变。',
  OFFICIAL_RELEASE_IDENTITY_CHANGED: '官方版本标记已改变，不能按原版本安全修复。请切换到稳定绿色版，或检查官方最新版。',
  INVITATION_REQUIRED: '输入邀请码后即可使用更新服务。',
  LICENSE_ONLINE_VALIDATION_REQUIRED: '请先登录账号。',
  RUNTIME_OPERATION_CANCELLED: '本次准备已取消，登录后可继续。',
  RUNTIME_OPERATION_IN_PROGRESS: 'Agent 正在准备或检查更新，请完成后再切换下载源。',
  INVALID_RUNTIME_DOWNLOAD_SOURCE: '请选择 GitHub 或 CNB 下载源。',
};

export function explainPortableRuntimeError(error: unknown): string {
  const value = error as { code?: string; message?: string; cause?: { code?: string } };
  const code = value?.code || value?.message?.split(':')[0] || '';
  if (explanations[code]) return explanations[code];
  if (code.startsWith('HERMES_RUNTIME_MIGRATION_')) return explanations.HERMES_RUNTIME_MIGRATION_FAILED;
  if (/ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR|fetch failed/i.test(`${code} ${value?.cause?.code || ''}`))
    return '无法连接下载服务，请检查网络或代理后重试。';
  if (/ENOENT|EPERM|EACCES/.test(code)) return '无法读取运行环境文件，请检查磁盘权限或使用“修复运行环境”。';
  return '运行环境准备失败，请重试或使用“修复运行环境”。';
}
