/** Messages are safe for logs, work details and model context; raw config is never included. */
export class ProfileSyncError extends Error {
  constructor(profile: string, phase: string, cause: unknown) {
    const code = cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code?: unknown }).code) : '';
    const message = cause instanceof Error ? cause.message : '';
    const safeDetail = message
      .replace(/Bearer\s+\S+/gi, 'Bearer ***')
      .replace(/(api[_-]?key|token|secret|password)\s*[:=]\s*\S+/gi, '$1=***')
      .replace(/[A-Za-z0-9_+\/-]{32,}/g, '***')
      .slice(0, 180)
      .trim();
    const reason = message.startsWith('角色模型配置') ? '模型配置格式错误（不含密钥等隐私）'
      : /^(EACCES|EPERM|EBUSY|ENOSPC|ENOENT)$/.test(code) ? `文件操作失败：${code}`
      : message === 'text-api-unavailable' ? '首选文本 API 不可用，请检查默认或角色 API 设置'
      : safeDetail ? `同步失败：${safeDetail}`
      : '同步失败，请检查配置与文件访问权限';
    super(`${profile}：${phase}，${reason}`, { cause });
    this.name = 'ProfileSyncError';
  }
}
