/**
 * 视频声音互斥：画布缩略、放大预览、原生全屏可能同时挂在 DOM 中，但任一时刻只允许主动层播放。
 * 下层一律 pause + muted；主动层明确解除静音。
 * 这个函数只由放大/全屏预览调用，画布缩略预览仍由节点组件保持静音。
 */
export function claimExclusiveVideoPlayback(
  activeVideo: HTMLVideoElement,
  root: Pick<Document, 'querySelectorAll'> = document,
): void {
  activeVideo.defaultMuted = false
  activeVideo.muted = false
  for (const video of root.querySelectorAll('video')) {
    if (video === activeVideo) continue
    video.pause()
    video.muted = true
  }
}

export function pauseVideo(video: HTMLVideoElement | null): void {
  if (!video) return
  video.pause()
}
