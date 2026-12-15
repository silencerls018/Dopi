/** Presentation only: authored fields and creative responsibilities stay unchanged. */
export const CREW_FRAME_PARTS = ['第一部分：基础设定与本段起始状态', '第二部分：逐镜描述'] as const
export const CREW_FRAME_GLOBAL_HEADINGS = [
  '分镜顺场 / Shot List Overview',
  '场景与角色设定 / Set & Character Setup (Active References)',
  '现场气氛与环境活动 / Atmosphere & Environmental Activity',
  '场面调度基准与本段起始状态 / Master Blocking & Initial State',
  '声音设计 / Sound Design',
] as const
export const CREW_INITIAL_STATE_FIELD = '本段起始站位与状态 / Initial Positions & State'
export const CREW_INITIAL_STATE_SCOPE = '以上站位与状态仅对应本生成段首镜开始时刻；后续随明确描述的动作更新，未发生变化的内容继续保持，切镜不使状态复位。轴线与视线按各自注明的范围或动作生效点适用，不把未来站位或已过期的视线目标当成全段现状。'
export const CREW_FRAME_SHOT_GROUPS = [
  '起幅画面 / Opening Frame', '运镜与焦点 / Camera Movement & Focus',
  '落幅画面 / Ending Frame', '声音细节 / Sound Details', '灯光设计 / Lighting',
] as const
export const CREW_FRAME_SHOT_FIELDS = [
  '机位与角度', '景别与构图', '前景 / Foreground', '中间层 / Middle Ground', '背景 / Background', '起始状态',
  '动作与表演 / Action & Performance', '镜头类型', '摄影机运动与变焦', '焦点调度', '结束构图与状态',
  '拟音 / 声画关系', '基础布光', '光影变化',
] as const

export const CREW_WORLD_START = '本段起始状态 / Initial World State'
export const CREW_WORLD_SETUP = '第一部分：本段设定'
export const CREW_WORLD_END = '第三部分：本段结束状态'
export const CREW_WORLD_PARTS = [CREW_WORLD_SETUP, CREW_FRAME_PARTS[1], CREW_WORLD_END] as const
export const CREW_WORLD_FIELDS = ['场景', '固定空间参照', '人物站位与状态', '道具位置与状态', '光照', '环境', '现场声', '对白进度'] as const
export const CREW_WORLD_GLOBAL_HEADINGS = [
  CREW_FRAME_GLOBAL_HEADINGS[0], CREW_FRAME_GLOBAL_HEADINGS[1], CREW_WORLD_START, CREW_FRAME_GLOBAL_HEADINGS[4],
] as const
export const CREW_WORLD_SHOT_FIELDS = CREW_FRAME_SHOT_FIELDS.flatMap(field =>
  field === '起始状态' ? [] : field === '结束构图与状态' ? ['结束构图', '状态变化'] : [field])

export const CREW_COMPACT_PARTS = ['开场接戏', '素材与声音规则', '逐镜拍摄', '收尾接戏'] as const
export const CREW_COMPACT_SHOT_GROUPS = ['表演', '画面', '声光'] as const
