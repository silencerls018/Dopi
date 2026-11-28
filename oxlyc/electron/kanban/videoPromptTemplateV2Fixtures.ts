import { VIDEO_TEMPLATE_V2_HEADINGS, VIDEO_TEMPLATE_V2_PARTS } from './swsPromptLayout'

export function videoTemplateV2Prompt(durations: number[] = [4, 6], score = '无') {
  let start = 0
  return [
    VIDEO_TEMPLATE_V2_PARTS[0],
    `1. ${VIDEO_TEMPLATE_V2_HEADINGS[0]}\n01–02：林夏停住脚步，抬头观察街口。`,
    `2. ${VIDEO_TEMPLATE_V2_HEADINGS[1]}\n- @雨夜街道：雨后的石板街口，路灯在窄巷入口。\n- @林夏：深色雨衣，双手空着，左袖口湿透。`,
    `3. ${VIDEO_TEMPLATE_V2_HEADINGS[2]}\n- 空气与天气效果：无。`,
    `4. ${VIDEO_TEMPLATE_V2_HEADINGS[3]}\n- 人物站位与空间关系 / Positions & Spatial Relationships：林夏在画左中景、路灯左侧，左脚落在积水边，窄巷入口在人物身后。\n- 轴线基准 / 180-Degree Rule：沿窄巷到路灯的行动轴，摄影机在靠树一侧。\n- 视线基准 / Master Eye-lines：林夏看向路灯右侧的巷口。`,
    `5. ${VIDEO_TEMPLATE_V2_HEADINGS[4]}\n- 配乐 / Score：${score}\n- 环境声 / Ambience：远处车轮声，近处屋檐滴水声。`,
    VIDEO_TEMPLATE_V2_PARTS[1],
    ...durations.map((duration, index) => {
      const number = String(index + 1).padStart(2, '0')
      const timing = `- ${start}s–${start + duration}s（${duration}秒）`
      start += duration
      return [
        `镜头${number} / Shot ${number}：${index ? '观察巷口' : '停步'}`, timing,
        '- 焦段与焦点 / Lens & Focus：',
        '  - 焦段与景深：50mm，f/4，人物面部清晰，街道背景柔化。',
        '  - 焦点调度：保持人物面部清晰。',
        '- 机位与运镜 / Camera Position & Movement：',
        '  - 机位与角度：机位高于人物视线，向下俯拍60°，距人物3米。',
        '  - 镜头运动：轻微手持，机位无位移。',
        '- 景别与构图 / Shot Size & Composition：',
        '  - 起幅参考：林夏在画左，路灯在画右后方。',
        '  - 景别与层次：中景；前景：无；中景：画左的林夏；后景：画右路灯和窄巷入口。',
        '  - 落幅构图：林夏仍在画左，目光朝向画右的巷口。',
        `- 动作与表演 / Action & Performance：${index ? '林夏抬眼看向路灯右侧巷口，身体保持不动。' : '林夏左脚落地后停住，手指放松。'}`,
        '- 声音细节 / Sound Details：',
        '  - 拟音/声画关系：衣袖擦过雨衣，人物没有开口。',
        '- 灯光设计 / Lighting：',
        '  - 基础布光：路灯从画右后方照亮肩部，街面反光柔和填充面部。',
        '  - 光影变化：保持。',
      ].join('\n')
    }),
  ].join('\n\n')
}
