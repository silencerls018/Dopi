/**
 * 剧组角色「自定义 API」的大厂预设（一键填充协议 + 地址 + 推荐模型）。
 *
 * 背景（Issue #7）：用户配置角色对话 API 时不想手记各家官方端点与模型名。
 * 这里把常用大厂预设成按钮，点击即自动填好 customApiType / customApiBaseUrl /
 * customApiModel，用户只需补一个 API Key 并「测试连接」。
 *
 * baseUrl / 接口类型取各家官方 OpenAI-compatible 文档（host 均经 DNS+端点实测，
 * 与 providerPresets.ts 保持一致）；anthropic 用托管默认即可留空地址（沿用系统约定）。
 * 字段类型与 RoleManagementSection 的 RoleFiles.customApi* 对齐。
 */

export type RoleApiPreset = {
  id: string
  labelKey: `settings.roles.apiPresets.${string}`
  apiType: 'openai-compatible' | 'anthropic'
  baseUrl: string
  /** 一键填充的推荐模型（官方默认文本模型）。 */
  model: string
  /** 去拿 API Key 的官方控制台链接。 */
  keyUrl: string
}

export const ROLE_API_PRESETS: readonly RoleApiPreset[] = [
  {
    id: 'deepseek',
    labelKey: 'settings.roles.apiPresets.deepseek',
    apiType: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyUrl: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'dashscope',
    labelKey: 'settings.roles.apiPresets.dashscope',
    apiType: 'openai-compatible',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    keyUrl: 'https://bailian.console.aliyun.com',
  },
  {
    id: 'openai',
    labelKey: 'settings.roles.apiPresets.openai',
    apiType: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyUrl: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'kimi',
    labelKey: 'settings.roles.apiPresets.kimi',
    apiType: 'openai-compatible',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    keyUrl: 'https://platform.moonshot.cn/console/api-keys',
  },
  {
    id: 'zhipu',
    labelKey: 'settings.roles.apiPresets.zhipu',
    apiType: 'openai-compatible',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    keyUrl: 'https://open.bigmodel.cn/usercenter/apikeys',
  },
  {
    id: 'doubao',
    labelKey: 'settings.roles.apiPresets.doubao',
    apiType: 'openai-compatible',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    model: 'doubao-1-5-pro-32k-250115',
    keyUrl: 'https://console.volcengine.com/ark',
  },
  {
    id: 'claude',
    labelKey: 'settings.roles.apiPresets.claude',
    apiType: 'anthropic',
    baseUrl: '',
    model: 'claude-sonnet-4-5',
    keyUrl: 'https://console.anthropic.com/settings/keys',
  },
] as const
