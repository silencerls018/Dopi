export const zhCanvasDefaults = {
  textMenu: '文本操作', copy: '复制', paste: '粘贴', selectAll: '全选', addAsset: '添加素材',
  refreshAssets: '刷新素材', count: '一次生成', countOption: '{{count}} 份',
  title: '画布生成设定', description: '保存在当前画布，作为新节点的默认值。节点内仍可单独调整。',
  image: '图片设定', video: '视频设定', model: '默认模型', provider: '供应商', variant: '型号', mode: '生成模式',
  noModels: '请先在模型设置中接入对应的模型。', unavailable: '已保存的模型当前不可用，请重新选择。',
  noOmni: '此模型没有全能参考模式，将使用其支持的生成模式。',
  autoDuration: '自动', durationFromTitle: '按节点标题读取时长', untimedDuration: '标题未标时长时沿用节点原值。',
  on: '开启', off: '关闭', close: '关闭', save: '保存为默认', apply: '保存并应用到已有节点（{{count}}）',
  skipped: '已跳过 {{count}} 个锁定或正在生成的节点。',
  favorite: '收藏 {{model}}', unfavorite: '取消收藏 {{model}}',
}
export const enCanvasDefaults: Record<keyof typeof zhCanvasDefaults, string> = {
  textMenu: 'Text actions', copy: 'Copy', paste: 'Paste', selectAll: 'Select all', addAsset: 'Add media',
  refreshAssets: 'Refresh assets', count: 'Generations per click', countOption: '{{count}} results',
  title: 'Canvas generation settings', description: 'Saved with this canvas as defaults for new nodes. Individual nodes remain editable.',
  image: 'Image settings', video: 'Video settings', model: 'Default model', provider: 'Provider', variant: 'Variant', mode: 'Generation mode',
  noModels: 'Connect a suitable model in model settings first.', unavailable: 'The saved model is unavailable. Choose another model.',
  noOmni: 'This model does not support omni reference. Its supported modes remain available.',
  autoDuration: 'Auto', durationFromTitle: 'Read duration from node title', untimedDuration: 'Nodes without a duration in the title keep their current value.',
  on: 'On', off: 'Off', close: 'Close', save: 'Save defaults', apply: 'Save and apply to existing nodes ({{count}})',
  skipped: 'Skipped {{count}} locked or generating nodes.', favorite: 'Favorite {{model}}', unfavorite: 'Unfavorite {{model}}',
}
