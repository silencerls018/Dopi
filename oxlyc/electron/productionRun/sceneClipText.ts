import { getUiTextLocale } from '../i18n/uiText'

const copy = {
  'zh-CN': {
    suffix: '-视频片段.zip',
    wrongProject: '只能导出当前窗口项目的场次。',
    invalidUrl: (title: string) => title + ' 的视频地址不属于这个项目。',
    downloadFailed: (title: string) => title + ' 视频下载未完成。',
    sceneMissing: '找不到已保存的场次。',
    takeChanged: '所选视频版本已变化，请重新选择。',
    tooLarge: '所选片段超过 ZIP 格式的 4 GB 容量，请分批导出。',
    invalidVideo: (title: string) => title + ' 没有可识别的视频文件。',
    shot: '镜头',
    videoShot: '视频镜头',
  },
  en: {
    suffix: '-video-clips.zip',
    wrongProject: 'Only scenes from the project in this window can be exported.',
    invalidUrl: (title: string) => `The video URL for “${title}” does not belong to this project.`,
    downloadFailed: (title: string) => `The video download for “${title}” did not finish.`,
    sceneMissing: 'Couldn’t find the saved scene.',
    takeChanged: 'The selected take changed. Select it again.',
    tooLarge: 'The clips exceed the 4 GB ZIP limit. Export them in smaller batches.',
    invalidVideo: (title: string) => `No recognizable video file for “${title}”.`,
    shot: 'Shot',
    videoShot: 'Video shot',
  },
}

export function sceneClipText() {
  return copy[getUiTextLocale()]
}
