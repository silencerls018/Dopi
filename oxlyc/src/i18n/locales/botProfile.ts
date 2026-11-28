export const zhBotProfile = {
  avatarTabIcon: '图标',
  avatarTabGenerate: '生成',
  avatarTabUpload: '上传',
  avatarTabPets: '宠物',
  petsLoading: '正在读取 Hermes Pet 图鉴…',
  petsSearch: '搜索 {{count}} 个 Hermes Pet',
  petsMore: '继续向下滚动（已显示 {{visible}} / {{total}}）',
  petsEmpty: 'Hermes Pet 图鉴为空',
  petUnavailable: '素材不可用',
  petUnavailableReason: '该宠物缺少头像素材，暂时无法选择。',
  petLoadFailed: 'Hermes Pet 素材读取失败 ({{status}})',
  deleteConfirm: '确定永久删除“{{name}}”及其 Hermes Profile？',
} as const

export const enBotProfile = {
  avatarTabIcon: 'Icon',
  avatarTabGenerate: 'Generate',
  avatarTabUpload: 'Upload',
  avatarTabPets: 'Pets',
  petsLoading: 'Loading the Hermes Pet gallery…',
  petsSearch: 'Search {{count}} Hermes Pets',
  petsMore: 'Scroll for more (showing {{visible}} / {{total}})',
  petsEmpty: 'The Hermes Pet gallery is empty',
  petUnavailable: 'Unavailable',
  petUnavailableReason: 'This pet has no avatar asset and cannot be selected yet.',
  petLoadFailed: 'Failed to load the Hermes Pet asset ({{status}})',
  deleteConfirm: 'Permanently delete “{{name}}” and its Hermes Profile?',
} satisfies Record<keyof typeof zhBotProfile, string>
