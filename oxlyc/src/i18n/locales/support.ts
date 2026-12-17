export const zhSupport = {
  contact: {
    title: '联系作者',
    invite: { canvas: '定制背景', general: '定制外观', about: '联系作者' },
    contactShort: '联系作者',
    wechat: { name: '微信', id: '微信号', scan: '扫码加好友', qr: '作者的微信二维码', copy: '复制微信号' },
    douyin: { name: '抖音', id: '抖音号', scan: '扫码看作品', qr: '作者的抖音二维码', copy: '复制抖音号' },
    copy: '复制', manual: '请手动复制', pause: '暂停动效', play: '播放动效', close: '关闭作者名片',
  },
  authorWechat: '作者微信：{{wechat}}',
  copyWechat: '复制微信号',
  copied: '已复制',
  copyFailed: '复制失败，请手动复制微信号。',
  errorHint: '重试后仍有问题，可联系作者协助修复。',
  connectionHint: '安装或连接仍失败时，可联系作者协助排查。',
}

export const enSupport: typeof zhSupport = {
  contact: {
    title: 'Contact the author',
    invite: { canvas: 'Custom background', general: 'Custom appearance', about: 'Contact the author' },
    contactShort: 'Contact',
    wechat: { name: 'WeChat', id: 'WeChat ID', scan: 'Scan to add', qr: 'Author’s WeChat QR code', copy: 'Copy WeChat ID' },
    douyin: { name: 'Douyin', id: 'Douyin ID', scan: 'Scan to view', qr: 'Author’s Douyin code', copy: 'Copy Douyin ID' },
    copy: 'Copy', manual: 'Copy manually', pause: 'Pause animation', play: 'Play animation', close: 'Close contact card',
  },
  authorWechat: 'Author’s WeChat: {{wechat}}',
  copyWechat: 'Copy WeChat ID',
  copied: 'Copied',
  copyFailed: 'Could not copy. Select and copy the WeChat ID.',
  errorHint: 'If retrying does not help, contact the author for help fixing the problem.',
  connectionHint: 'If installation or connection still fails, contact the author for help.',
}
