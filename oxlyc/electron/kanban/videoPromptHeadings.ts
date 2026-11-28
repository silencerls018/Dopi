/** CINEDANCE source titles: keep English names, relative order, and section duties unchanged. */
export const ORIGINAL_CINEDANCE_VIDEO_PROMPT_HEADINGS = [
  '场景语境 / SCENE CONTEXT',
  '当前有效参考素材 / ACTIVE REFERENCES',
  '场景空间关系图 / LOCATION MAP',
  '首帧与场面调度 / FIRST FRAME AND SPATIAL BLOCKING',
  '镜头形式 / FORMAT MODE',
  '镜头光学 / OPTICS',
  '摄影机设计 / CAMERA',
  '动作时序 / ACTION TIMING',
  '物理表现 / PHYSICS',
  '灯光设计 / LIGHTING',
  '声音 / AUDIO',
  '正向控制条件 / POSITIVE CONSTRAINTS',
] as const

/** Oxlyc enhancements retained in addition to, rather than instead of, the source 12. */
export const VIDEO_PROMPT_ENHANCEMENT_HEADINGS = [
  '表演指导 / PERFORMANCE DIRECTION',
  '风格 / STYLE',
  '质量 / QUALITY',
] as const

export const VIDEO_PROMPT_SECTION_HEADINGS = [
  ...ORIGINAL_CINEDANCE_VIDEO_PROMPT_HEADINGS.slice(0, 8),
  VIDEO_PROMPT_ENHANCEMENT_HEADINGS[0],
  ...ORIGINAL_CINEDANCE_VIDEO_PROMPT_HEADINGS.slice(8, 11),
  VIDEO_PROMPT_ENHANCEMENT_HEADINGS[1],
  VIDEO_PROMPT_ENHANCEMENT_HEADINGS[2],
  ORIGINAL_CINEDANCE_VIDEO_PROMPT_HEADINGS[11],
] as const
