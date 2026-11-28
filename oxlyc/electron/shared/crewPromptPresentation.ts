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
