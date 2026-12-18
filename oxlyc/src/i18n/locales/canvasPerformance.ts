export const zhCanvasPerformance = {
  title: '画布性能与预览缓存', enter: '进入性能模式', exit: '退出性能模式', active: '性能模式',
  hint: '适合低配电脑和大型画布。开启后使用缩略图和视频封面，缩小时简化节点，选中后恢复完整控件；双击查看原文件。预览在空闲时逐个生成，原文件和生成质量不受影响。',
  progress: '已复用 {{cached}}，新生成 {{completed}}，共 {{total}}，失败 {{failed}}', readCache: '读取缓存…', generating: '生成预览 {{done}}/{{total}}', failed: '预览缓存操作失败，请重试。',
  video: '视频预览，双击播放', pending: '正在准备封面', coverFailed: '封面暂不可用，双击播放原视频',
  sourceUnavailable: '原文件不可用', imageFailed: '图片预览失败',
  recoverImage: '找回原图', searching: '正在项目中查找…', noMatch: '未找到相同原图，请重新选择', recoverFailed: '无法找回，请检查项目文件',
  usage: '当前项目缓存：{{size}} MB · {{count}} 张预览图', choose: '选择缓存文件夹', defaultPath: '恢复项目内默认路径',
  clear: '退出性能模式并清理预览缓存', retain: '关闭性能模式后保留缓存', noProject: '请在桌面版中打开项目后管理缓存。', loading: '正在读取缓存信息…',
  pathHint: '默认存放在项目的 .oxlyc/cache/previews。自定义位置会创建按项目隔离的子文件夹。切换位置不会搬移旧缓存，请先清理不需要的旧缓存。清理后，下次开启性能模式会重新生成。',
}
export const enCanvasPerformance = {
  title: 'Canvas performance and preview cache', enter: 'Enter performance mode', exit: 'Exit performance mode', active: 'Performance mode',
  hint: 'For lower-spec computers and large canvases. Use thumbnails and video covers, with simpler cards when zoomed out and full controls when selected. Double-click to view originals. Previews generate one at a time while idle; original files and generation quality stay unchanged.',
  progress: 'Reused {{cached}}, generated {{completed}}, total {{total}}, failed {{failed}}', readCache: 'Reading cache…', generating: 'Generating {{done}}/{{total}}', failed: 'Preview cache operation failed. Please retry.',
  video: 'Video preview, double-click to play', pending: 'Preparing cover', coverFailed: 'Cover unavailable. Double-click to play the original.',
  sourceUnavailable: 'Original unavailable', imageFailed: 'Image preview unavailable',
  recoverImage: 'Find original', searching: 'Searching this project…', noMatch: 'No exact match found. Choose another image.', recoverFailed: 'Check the project files and try again.',
  usage: 'Current project cache: {{size}} MB · {{count}} previews', choose: 'Choose cache folder', defaultPath: 'Use project default',
  clear: 'Exit performance mode and clear previews', retain: 'Keep cache when performance mode is off', noProject: 'Open a project in the desktop app to manage previews.', loading: 'Reading cache…',
  pathHint: 'Defaults to .oxlyc/cache/previews inside the project. Custom locations use separate project folders. Changing location does not move old caches; clear unwanted caches first. Previews regenerate when performance mode is next enabled.',
}
