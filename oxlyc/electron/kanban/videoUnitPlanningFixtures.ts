import { VIDEO_PROMPT_SECTION_HEADINGS } from './videoPromptHeadings';
import type { FinalVideoPromptPackage, VideoPromptShot, VideoPromptUnit } from './videoPromptPackage';

/** Public-delivery fixture: 31 seconds of unchanged source performance. */
export function plannedVideoFixture(durations = [8, 7, 10, 6], groups15 = [[0, 1], [2], [3]], groups30 = [[0, 1, 2], [3]]): FinalVideoPromptPackage {
  const shots: VideoPromptShot[] = durations.map((duration, i) => ({ shot_id: `CUT-${i + 1}`, duration_seconds: duration,
    audible_speaker: ['阿强', '阿珍', '', '劫匪'][i] || '' }));
  const state = (id: string) => `机位：左前方平视中景固定；人物：阿强跪在右侧，阿珍站在左侧；道具：手枪握在右手；光线：右后方壁灯保持暖光；表演：${id} 的动作停在交接瞬间，呼吸继续；声音：环境声连续，不重播台词。`;
  const units = (variant: string, groups: number[][]): VideoPromptUnit[] => groups.map((indices, i) => {
    const selected = indices.map(index => shots[index]), end = selected.at(-1)!.shot_id;
    const start = i ? shots[groups[i - 1].at(-1)!].shot_id : selected[0].shot_id;
    const speakers = [...new Set(selected.map(s => s.audible_speaker).filter(Boolean))];
    const duration = selected.reduce((sum, s) => sum + s.duration_seconds, 0);
    let time = 0;
    const timing = selected.map(shot => {
      const start = time; time += shot.duration_seconds;
      return `${start}—${time}秒：人物按原顺序完成此段动作和对白，技术段标记不自动切镜。`;
    }).join('\n');
    return { unit_id: `${variant}-${i + 1}`, shot_ids: selected.map(s => s.shot_id), duration_seconds: duration,
      audible_speakers: speakers, start_frame: { shot_id: start, state: state(start) }, end_frame: { shot_id: end, state: state(end) },
      end_reason: '此处完整动作结束，保留下一节拍的倾听和反应。',
      prompt: VIDEO_PROMPT_SECTION_HEADINGS.map((heading, section) => `${heading}\n${section === 1
        ? '@暗巷场景：锁定暗巷空间、地标与材质，不覆盖本镜头机位和构图。'
        : section === 3 ? state(start) : section === 14 ? state(end)
        : section === 7 ? timing
        : section === 11 ? (speakers.map(s => `${s}音色参考：@${s}`).join('\n') + '\n人物按各自时段说出台词，其他人物倾听。')
        : '保留具体动作、空间位置与自然表演，不增加新剧情。'}`).join('\n\n') };
  });
  return { schema: 'final-video-prompts/v2', script_title: '暗巷', first_actor: '', shots, staging_assets: [],
    variants: { '15s': units('15s', groups15), '30s': units('30s', groups30) },
    generation_plan: { schema: 'performance-unit-plan/v1', variants: {
      '15s': { selection_reason: '两段对白共同建立关系，其后分别保留完整动作和结尾反应。' },
      '30s': { selection_reason: '通看剩余表演后，把前段对白和连续动作整体放入一条，保留完整结尾。' },
    } } };
}
