import { assertVerifiedRelease, fail, type ReleasePolicy, type VerifiedRelease } from './manifest';
import { PORTABLE_RUNTIME_VERSIONS, type PortableRuntimeSource, type PortableSourceFailure } from '../../../shared/portableRuntime';
import type { DownloadConfiguration } from './store';
import { uiText } from '../../../i18n/uiText';

export const PORTABLE_BASELINE_RELEASE = `hermes-${PORTABLE_RUNTIME_VERSIONS.cnb}-dopi.1-win-x64`;
const githubBaseline = `hermes-${PORTABLE_RUNTIME_VERSIONS.github}-dopi.1-win-x64`;
const firstCnbSequence = 5;
export const PORTABLE_BUNDLE_POLICY = Object.freeze({ fixedReleaseId: PORTABLE_BASELINE_RELEASE, minimumSequence: firstCnbSequence });
const releases = 'https://github.com/silencerls018/hermes-portable/releases';
export const PORTABLE_BOOTSTRAP_URL = `${releases}/download/${githubBaseline}/release.json`;
export const PORTABLE_UPDATE_URL = `${releases}/latest/download/release.json`;
// Keep this public asset commit stable across releases, independent of the desktop repository.
export const PORTABLE_CNB_ASSETS = 'https://cnb.cool/oclyc/hermes-portable/-/commit-assets/download/6dd2dc633c4d0dce4af73676d16ed11cd160f508';
export const PORTABLE_DOWNLOAD_ORIGINS: ReadonlySet<string> = new Set([
  'https://github.com', 'https://release-assets.githubusercontent.com', 'https://objects.githubusercontent.com',
]);
const cnbOrigins: ReadonlySet<string> = new Set(['https://cnb.cool', 'https://asset.cnb.cool']);

export function parsePortableRuntimeSource(value: unknown): PortableRuntimeSource {
  if (value !== 'github' && value !== 'cnb') throw Error('INVALID_RUNTIME_DOWNLOAD_SOURCE');
  return value;
}

/** Only legacy releases are mirrored. New CNB releases are signed with the
 * actual repository path. Do not send them to an unrelated download source. */
export function portableArchiveUrl(source: PortableRuntimeSource, release: VerifiedRelease): string {
  assertVerifiedRelease(release);
  parsePortableRuntimeSource(source);
  const expectedFilename = `Hermes-${release.releaseId.slice('hermes-'.length)}.tar.gz`;
  if (release.sequence >= firstCnbSequence) {
    if (source !== 'cnb') fail('RUNTIME_CNB_REQUIRED');
    if (!release.releaseId.startsWith('hermes-') || release.archive.url !== `${PORTABLE_CNB_ASSETS}/${expectedFilename}`)
      fail('UNSUPPORTED_RUNTIME_MIRROR_ARCHIVE');
    return release.archive.url;
  }
  if (source === 'github') return release.archive.url;
  const original = new URL(release.archive.url);
  const prefix = `/silencerls018/hermes-portable/releases/download/${release.releaseId}/`;
  const filename = original.pathname.slice(prefix.length);
  if (original.origin !== 'https://github.com' || original.username || original.password || original.search || original.hash
    || !original.pathname.startsWith(prefix) || !release.releaseId.startsWith('hermes-') || filename !== expectedFilename)
    fail('UNSUPPORTED_RUNTIME_MIRROR_ARCHIVE');
  return `${PORTABLE_CNB_ASSETS}/${filename}`;
}

export function portableDownloadConfiguration(source: PortableRuntimeSource): DownloadConfiguration {
  parsePortableRuntimeSource(source);
  return {
    bootstrapReleaseId: source === 'github' ? githubBaseline : PORTABLE_BASELINE_RELEASE,
    bootstrapUrl: source === 'github' ? PORTABLE_BOOTSTRAP_URL : `${PORTABLE_CNB_ASSETS}/${PORTABLE_BASELINE_RELEASE}-release.json`,
    // Keep release.json available for clients that only trust the original key.
    updateUrl: source === 'github' ? PORTABLE_UPDATE_URL : `${PORTABLE_CNB_ASSETS}/release-v2.json`,
    network: { allowedOrigins: source === 'github' ? PORTABLE_DOWNLOAD_ORIGINS : cnbOrigins,
      validateRemoteRelease: release => {
        if (source === 'cnb' && release.sequence < firstCnbSequence) fail('RELEASE_ROLLBACK_REJECTED');
        portableArchiveUrl(source, release);
      },
      resolveArchiveUrl: release => portableArchiveUrl(source, release) },
  };
}
const publicKeyPem = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEADpLsX2VirD6C0gHFHY9hHMEY2Gn21+tNDWEESZHVN5M=\n-----END PUBLIC KEY-----\n';

const cnbPublicKeyPem = '-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAMJdQDbIa1v6Ti2XA0M6w1dVAFG2w7q/FLUetlKn5Yos=\n-----END PUBLIC KEY-----\n';

export function portableReleasePolicy(appVersion: string): ReleasePolicy {
  return { publicKeyPem, appVersion, platform: process.platform, arch: process.arch,
    successor: { publicKeyPem: cnbPublicKeyPem, firstSequence: firstCnbSequence, allowedOrigins: new Set(['https://cnb.cool']) },
    allowedOrigins: PORTABLE_DOWNLOAD_ORIGINS, minimumSequence: 1 };
}

const explanations: Record<string, string> = {
  RUNTIME_DOWNLOAD_REQUIRED: 'Hermes 运行组件尚未安装。请打开「设置 → AI 运行环境」，选择「稳定」，依次点击「检查更新」和「下载绿色版」。安装完成后请重试。',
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
  RUNTIME_CNB_REQUIRED: '此版本由 CNB 提供，请切换到 CNB 后重试。',
  RUNTIME_DOWNGRADE_REJECTED: '所选来源提供的版本较旧，已保留当前版本。可选择 CNB 检查更新。',
  RUNTIME_REPAIR_REQUIRES_RESTART: '运行环境文件已改变，请关闭 Dopi 后重新打开，再修复运行环境。',
  OFFICIAL_RUNTIME_TOOLCHAIN_MISSING: '官方环境的构建工具缓存已缺失。请先在稳定版通道下载并切换到绿色版，再更新官方最新版；当前环境保持不变。',
  OFFICIAL_RELEASE_IDENTITY_CHANGED: '官方版本标记已改变，不能按原版本安全修复。请切换到稳定绿色版，或检查官方最新版。',
  INVITATION_REQUIRED: '输入邀请码后即可使用更新服务。',
  LICENSE_ONLINE_VALIDATION_REQUIRED: '请先登录账号。',
  RUNTIME_OPERATION_CANCELLED: '本次准备已取消，登录后可继续。',
  RUNTIME_OPERATION_IN_PROGRESS: 'Agent 正在准备或检查更新，请完成后再切换下载源。',
  INVALID_RUNTIME_DOWNLOAD_SOURCE: '请选择 GitHub 或 CNB 下载源。',
};

/** Chat and probe also carry model and network errors. Only intercept a missing runtime. */
export function missingRuntimeHint(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null)?.code ?? (error instanceof Error ? error.message : error);
  return code === 'RUNTIME_DOWNLOAD_REQUIRED' ? explanations.RUNTIME_DOWNLOAD_REQUIRED : undefined;
}

export function portableSourceFailure(error: unknown): PortableSourceFailure | undefined {
  const value = error as { code?: string; sourceOrigin?: string; httpStatus?: number; resource?: string };
  if (value?.code !== 'DOWNLOAD_HTTP_ERROR') return;
  const { sourceOrigin, httpStatus, resource } = value;
  if (!sourceOrigin || (httpStatus !== 403 && httpStatus !== 404 && httpStatus !== 410)
    || (resource !== 'manifest' && resource !== 'archive')) return;
  const source = cnbOrigins.has(sourceOrigin) ? 'cnb' : PORTABLE_DOWNLOAD_ORIGINS.has(sourceOrigin) ? 'github' : undefined;
  if (source) return { source, resource, httpStatus };
}

export function explainPortableRuntimeError(error: unknown, failure = portableSourceFailure(error)): string {
  if (failure) {
    const [from, to] = failure.source === 'cnb' ? ['CNB', 'GitHub'] : ['GitHub', 'CNB'];
    return uiText(failure.resource === 'manifest' ? 'portableManifestUnavailable' : 'portableArchiveUnavailable',
      { from, to, status: failure.httpStatus });
  }
  const value = error as { code?: string; message?: string; cause?: { code?: string } };
  const code = value?.code || value?.message?.split(':')[0] || '';
  if (explanations[code]) return explanations[code];
  if (code.startsWith('HERMES_RUNTIME_MIGRATION_')) return explanations.HERMES_RUNTIME_MIGRATION_FAILED;
  if (/ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|UND_ERR|fetch failed/i.test(`${code} ${value?.cause?.code || ''}`))
    return '无法连接下载服务，请检查网络或代理后重试。';
  if (/ENOENT|EPERM|EACCES/.test(code)) return '无法读取运行环境文件，请检查磁盘权限或使用“修复运行环境”。';
  return '运行环境准备失败，请重试或使用“修复运行环境”。';
}
