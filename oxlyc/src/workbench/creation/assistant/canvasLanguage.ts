import i18n from '../../../i18n'

export function canvasText(zh: string, en: string) {
  return (i18n.resolvedLanguage || i18n.language)?.startsWith('en') ? en : zh
}

export function canvasNodeLabel(kind: 'text' | 'image' | 'video') {
  return { text: canvasText('文本节点', 'text node'), image: canvasText('图片节点', 'image node'),
    video: canvasText('视频节点', 'video node') }[kind]
}
