export const zhProjectSaveStatus = {
  waiting: '等待保存', pending: '有修改待保存', saving: '正在保存…', error: '保存失败 · 重试',
  justNow: '刚刚已保存', seconds: '{{count}} 秒前已保存', minutes: '{{count}} 分钟前已保存',
  hours: '{{count}} 小时前已保存', days: '{{count}} 天前已保存',
  lastSaved: '上次成功保存：{{time}}', neverSaved: '尚未收到保存成功回执',
  hint: '项目自动保存在本机，点击可立即保存。',
  failureHint: '最新修改尚未确认保存。请保留当前窗口，检查磁盘空间和文件权限后重试。',
  failureNotice: '项目保存失败，请保留当前窗口。可在顶栏保存状态处重试。',
  retry: '重试保存', saveNow: '立即保存项目',
}

export const enProjectSaveStatus = {
  waiting: 'Waiting to save', pending: 'Unsaved changes', saving: 'Saving…', error: 'Save failed · Retry',
  justNow: 'Saved just now', seconds: 'Saved {{count}}s ago', minutes: 'Saved {{count}}m ago',
  hours: 'Saved {{count}}h ago', days: 'Saved {{count}}d ago',
  lastSaved: 'Last saved: {{time}}', neverSaved: 'No successful save confirmed yet',
  hint: 'Projects save automatically on this device. Click to save now.',
  failureHint: 'Latest changes are not confirmed saved. Keep this window open, check disk space and file permissions, then retry.',
  failureNotice: 'Project save failed. Keep this window open and retry from the save status in the top bar.',
  retry: 'Retry saving', saveNow: 'Save project now',
}
