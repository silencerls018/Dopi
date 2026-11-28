"""Role-authored columns for the agreed video prompt template. No creative defaults."""
import re
import importlib.util
import sys
from pathlib import Path

if 'oxlyc_crew_quality' not in sys.modules:
    _quality_spec = importlib.util.spec_from_file_location('oxlyc_crew_quality', Path(__file__).with_name('crew_quality.py'))
    sys.modules['oxlyc_crew_quality'] = importlib.util.module_from_spec(_quality_spec)
    _quality_spec.loader.exec_module(sys.modules['oxlyc_crew_quality'])
quality = sys.modules['oxlyc_crew_quality']

SCHEMA = 'video-prompt-template/v2'
HEADINGS = (
    '剧情概述 / Scene Summary',
    '当前有效参考素材 / ACTIVE REFERENCES',
    '环境氛围与空间层次 / Atmosphere & Spatial Layers',
    '声音 / AUDIO',
    '全场空间基准 / Master Spatial Blocking',
)
# Read compatibility for saved prompts only. Actual camera mode belongs to movement.
HANDHELD = '手持拍摄，晃动强度随剧情变化。'
LEGACY_HANDHELD = '手持拍摄，画面保持轻微的呼吸感晃动。'
LEGACY_NO_MUSIC = '不要出现音乐，不要配乐'
# Keep in sync with electron/shared/crewSoundPolicy.ts (checked by crewSoundPolicy.test.ts).
NO_MUSIC = '不使用背景音乐或连续配乐；保留对白、呼吸、环境声与动作拟音。允许围绕具体动作、揭示或情绪转折使用短暂的非旋律性紧张铺陈音效，以及短促、孤立的戏剧重音（如单次鼓击、低频冲击、金属撞击）。铺陈随该事件收束，重音在明确触发点出现后迅速衰减；不形成旋律、和声进行、连续节拍或贯穿全段的音乐铺底，不循环，不遮盖对白与关键动作音。按剧情需要使用，非每镜必加。'
FIRST_FRAME = '画面起幅首帧参考@首帧图片'


def enabled(brief):
    return isinstance(brief.get('prompt_template'), dict) and brief['prompt_template'].get('schema') == SCHEMA


def text(row, key):
    value = row.get(key) if isinstance(row, dict) else None
    if not isinstance(value, str) or not value.strip():
        raise ValueError('模板创作栏目缺项：' + key)
    return value.strip()


def prose(value, label):
    # Dialogue is separately preserved verbatim, never subjected to this check.
    unquoted = re.sub(r'“[^”]*”|‘[^’]*’|「[^」]*」|『[^』]*』|"[^"\n]*"', '', value)
    if re.search(r'摄影指导|表演指导|美术指导|(?:根据|遵循|在)导演(?:的)?(?:基准|要求|设计)|承接(?:上|前)|上一镜|之前的表演', unquoted):
        quality.creative_difference(label + '含岗位关系或依赖上一镜的说明，保留本次内容并提醒', 'creative_style')
    return value


def validate_director(brief):
    template = brief.get('prompt_template')
    if not isinstance(template, dict) or template.get('schema') != SCHEMA:
        raise ValueError('导演须提供 ' + SCHEMA + ' 栏目创作交接')
    contexts = template.get('contexts')
    if not isinstance(contexts, list) or not contexts:
        raise ValueError('导演须按剧情语境提供非空 contexts')
    seen = set()
    covered = []
    for context in contexts:
        cid = text(context, 'context_id')
        if cid in seen:
            raise ValueError('导演 context_id 重复')
        seen.add(cid)
        ids = context.get('cut_ids')
        if not isinstance(ids, list) or not ids or any(not isinstance(sid, str) or not sid for sid in ids):
            raise ValueError('导演语境须明确所属 cut_ids')
        covered.extend(ids)
        prose(text(context, 'scene_summary'), '剧情概述')
        for parent, keys in (
                ('environment', ('air_weather', 'scene_elements', 'foreground_layers')),
                ('spatial', ('positions', 'axis', 'eyelines')),
                ('sound', ('continuous_ambience',))):
            for key in keys:
                prose(text(context.get(parent), key), parent + '.' + key)
        refs = context.get('references')
        if not isinstance(refs, list) or not refs:
            raise ValueError('参考清单须包含实际场景；人物和道具按需增减')
        tags = set()
        scene = False
        for reference in refs:
            category = text(reference, 'category')
            tag = reference.get('tag', '')
            if not isinstance(tag, str):
                raise ValueError('素材引用名须为字符串；未绑定素材时使用空字符串')
            prose(text(reference, 'description'), '参考素材说明')
            if tag and (not quality.asset_reference_tag(tag) or tag in tags or tag == '@首帧图片'):
                raise ValueError('引用须为唯一真实资产名，首帧占位不属于资产清单')
            if tag and any(tag in str(missing) for missing in brief.get('missing_assets', [])):
                raise ValueError('待制作素材不能列作有效引用：' + tag)
            if tag:
                tags.add(tag)
            scene = scene or category.lower() in ('scene', 'environment', '场景', '环境') or '场景' in category
        if not scene:
            raise ValueError('每个独立剧情语境的参考清单必须包含场景')
    if covered != [cut['cut_id'] for cut in brief['cut_plan']]:
        raise ValueError('导演 contexts 须按原顺序覆盖每个 cut_id 一次')
    return contexts


def context_for_unit(brief, unit):
    contexts = validate_director(brief)
    matches = [c for c in contexts if c['context_id'] == unit.get('context_id')]
    if len(matches) != 1:
        raise ValueError('摄影须引用本轮真实导演 context_id')
    context = matches[0]
    if not unit.get('shot_ids') or any(sid not in context['cut_ids'] for sid in unit['shot_ids']):
        raise ValueError('摄影生成分组不能跨越导演独立剧情语境')
    if set(unit) - {'shot_ids', 'format_mode', 'context_id', 'split_reason'}:
        quality.creative_difference('生成分组含额外栏目；全局栏目由导演负责，组装仍使用导演交付', 'creative_style')
    return context


def validate_camera(cut):
    for key in ('optics', 'end_framing'):
        prose(text(cut.get('camera'), key), 'camera.' + key)
    prose(text(cut, 'lighting_effects'), '光影状态与变化')
    for key in ('lighting', 'sound'):
        prose(text(cut, key), key)
    for key in ('framing', 'angle', 'focus', 'movement'):
        prose(text(cut.get('camera'), key), 'camera.' + key)

    layers = cut.get('layers')
    if not isinstance(layers, dict):
        raise ValueError('摄影须分别填写前景、中景、后景')
    for key in ('foreground', 'midground', 'background'):
        prose(text(layers, key), 'layers.' + key)


def validate_performance(cut):
    value = prose(text(cut, 'performance'), '人物动作与表演')
    from collections import Counter
    events = cut.get('events')
    if not isinstance(events, list) or any(not isinstance(e, dict) for e in events):
        raise ValueError('表演交接须提供 events 数组')
    expected = Counter(e['dialogue'] for e in events if e.get('dialogue'))
    quoted = Counter(next(group for group in match if group) for match in re.findall(r'“([^”]*)”|‘([^’]*)’|「([^」]*)」|『([^』]*)』|"([^"\n]*)"', value) if any(match))
    if any(quoted[line] != count for line, count in expected.items()):
        quality.creative_difference('表演正文与事件台词原文或次数不同；保留最新表演正文')
    return value


def render(brief, acting, dp, shot_ids):
    units = [u for u in dp['prompt_plan']['units'] if u['shot_ids'] == shot_ids]
    if len(units) != 1:
        raise ValueError('本单元不是摄影交付的最终分组')
    context = context_for_unit(brief, units[0])
    actors = {c['cut_id']: c for c in acting['cuts']}
    cameras = {c['cut_id']: c for c in dp['cuts']}
    visual = []
    continuous_audio = []
    for sid in shot_ids:
        actor, camera = actors[sid], cameras[sid]
        first = len(visual) + 1
        if 'visual_shots' in camera:
            visual.extend((shot, text(shot, 'performance')) for shot in camera['visual_shots'])
        else:
            visual.append((camera, validate_performance(actor)))
        syncs = {s['event_id']: s for s in camera['performance_sync']}
        events = {e['event_id']: e for e in actor['events']}
        # A visual edit must not silently drop an existing narration paragraph.
        narration_ids = [e['event_id'] for e in actor['events']
                         if isinstance(e.get('voiceover_text'), str) and e['voiceover_text'].strip()]
        audio_ids = list(dict.fromkeys([
            *(narration_ids if 'visual_shots' in camera else []),
            *camera.get('continuous_audio_event_ids', []),
        ]))
        for eid in audio_ids:
            event, sync = events[eid], syncs[eid]
            voiceover = event.get('voiceover_text')
            is_voiceover = isinstance(voiceover, str) and bool(voiceover.strip())
            line = voiceover if is_voiceover else event['dialogue']
            speaker = event.get('speaker')
            if not isinstance(speaker, str) or not speaker.strip():
                speaker = event['subject']
            kind = '画外音' if is_voiceover else '画外对白'
            delivery = event.get('delivery') or ''
            local_cursor = 0
            audible_shots = []
            for number, (shot, performance) in enumerate(visual[first - 1:], first):
                end = local_cursor + shot['duration']
                if end > sync['start_seconds'] and local_cursor < sync['end_seconds']:
                    audible_shots.append(number)
                local_cursor = end
                if line in performance or line in shot['sound']:
                    with quality.soft_validation():
                        quality.creative_difference(
                            '贯穿语音原文在视觉片段或声响描述中再次出现，请确认不会重复朗读；保留交付并提醒')
            span = (f"镜头{audible_shots[0]:02d}" if len(audible_shots) == 1 else
                    f"镜头{audible_shots[0]:02d}–{audible_shots[-1]:02d}")
            placement = f'在{span}期间' if len(audible_shots) == 1 else f'在{span}之间'
            continuous_audio.append(
                f"  - {speaker}（{kind}），{placement}保持声音连续，仅说一次：“{line}”。{delivery}")
    out = []

    def section(heading, lines):
        if out:
            out.append('')
        out.extend([heading, '', *lines])

    section(HEADINGS[0], [context['scene_summary']])
    section(HEADINGS[1], [f"- {r.get('tag') or r['category'] + '（文字设定）'}：{r['description']}" for r in context['references']])
    environment = context['environment']
    section(HEADINGS[2], [
        '- 空气与天气效果：' + environment['air_weather'],
        '- 场景元素与环境活动：' + environment['scene_elements'],
        '- 前景安排与空间层次：' + environment['foreground_layers'],
    ])
    sound = ['- 固定要求：' + NO_MUSIC,
             '- 跨镜头贯穿声 / Continuous Ambience：' + context['sound']['continuous_ambience']]
    if continuous_audio:
        sound.extend(['- 跨镜头连续语音 / Continuous Speech：', *continuous_audio])
    sound.append('- 镜头专属声音 / Shot-specific Sound：')
    sound.extend(f"  - 镜头{i:02d}：{camera['sound']}" for i, (camera, _) in enumerate(visual, 1))
    section(HEADINGS[3], sound)
    spatial = context['spatial']
    section(HEADINGS[4], [
        '- 人物站位与空间关系 / Positions & Spatial Relationships：' + spatial['positions'],
        '- 轴线基准 / 180-Degree Rule：' + spatial['axis'],
        '- 视线基准 / Master Eye-lines：' + spatial['eyelines'],
    ])
    cursor = 0
    for index, (camera, performance) in enumerate(visual, 1):
        validate_camera(camera)
        c = camera['camera']
        end = cursor + camera['duration']
        layers = camera['layers']
        lines = [f"- {cursor}s–{end}s（{camera['duration']}秒）",
                 '- 镜头与景深 / Lens & Depth of Field：' + c['optics'] + '；' + c['focus'],
                 '- 镜头构图与运动 / Framing & Camera Movement：',
                 '  - 景别与构图：' + '；'.join((c['framing'], c['angle'], '前景：' + layers['foreground'], '中景：' + layers['midground'], '后景：' + layers['background'])),
                 '  - 镜头运动：' + c['movement']]
        if index == 1:
            lines.append('  - 起幅参考：' + FIRST_FRAME)
        lines.extend([
            '  - 落幅构图：' + c['end_framing'],
            '- 人物动作与表演 / Character Action & Performance：' + performance,
            '- 照明设计 / Lighting Design：',
            '  - 基础布光：' + camera['lighting'],
            '  - 光影状态与变化：' + camera['lighting_effects'],
        ])
        section(f'镜头{index:02d} / Shot {index:02d}', lines)
        cursor = end
    result = '\n'.join(out)
    validate_output(result, [e['dialogue'] for sid in shot_ids for e in actors[sid]['events'] if e.get('dialogue')])
    return result


def is_output(prompt):
    return isinstance(prompt, str) and re.sub(r'^#{1,3}\s*', '', prompt.splitlines()[0] if prompt.splitlines() else '').strip() == HEADINGS[0]


def validate_output(prompt, dialogues=()):
    source = prompt.replace('\r\n', '\n')
    lines = source.splitlines()
    marks = []
    for index, line in enumerate(lines):
        heading = re.sub(r'^#{1,3}\s*', '', line).strip()
        if heading in HEADINGS or re.fullmatch(r'镜头\d+ / Shot \d+', heading):
            marks.append((index, heading))
    titles = [h for _, h in marks]
    shots = titles[len(HEADINGS):]
    if titles[:len(HEADINGS)] != list(HEADINGS) or not shots or shots != [f'镜头{i:02d} / Shot {i:02d}' for i in range(1, len(shots) + 1)]:
        raise ValueError('新提示词须按约定目录及连续镜头编号输出')
    blocks = []
    for i, (start, _) in enumerate(marks):
        body = '\n'.join(lines[start + 1:marks[i + 1][0] if i + 1 < len(marks) else len(lines)]).strip()
        if not body:
            raise ValueError('提示词栏目不能留空：' + titles[i])
        blocks.append(body)
    for label in ('空气与天气效果', '场景元素与环境活动', '前景安排与空间层次'):
        if not re.search(r'^- ' + label + r'：\S.*', blocks[2], re.M):
            raise ValueError('环境设计缺项：' + label)
    for label in ('人物站位与空间关系', '轴线基准', '视线基准'):
        if not re.search(r'^- ' + label + r'[^\n]*：\S', blocks[4], re.M):
            raise ValueError('全场空间基准缺项：' + label)
    if NO_MUSIC not in blocks[3] and LEGACY_NO_MUSIC not in blocks[3]:
        raise ValueError('声音栏缺少固定无配乐要求')
    for dialogue in dialogues:
        if dialogue not in '\n'.join([blocks[3], *blocks[5:]]):
            quality.creative_difference('最新表演正文与事件台词不同：' + dialogue)
    if source.count(FIRST_FRAME) != 1 or source.count('@首帧图片') != 1 or '@首帧图片' not in blocks[5]:
        raise ValueError('首帧起幅占位必须且只能出现在本条首镜')
    cursor = 0
    for i, block in enumerate(blocks[5:]):
        labels = ('镜头与景深', '镜头构图与运动', '景别与构图', '镜头运动', '落幅构图', '人物动作与表演', '照明设计', '基础布光', '光影状态与变化')
        if any(label not in block for label in labels) or i > 0 and re.search(r'^\s*-\s*起幅参考\s*[：:]', block, re.M):
            raise ValueError('镜头栏目或首镜起幅范围不符合模板')
        if not re.search(r'^[ \t]*-[ \t]*镜头运动[：:][ \t]*\S[^\n]*$', block, re.M):
            raise ValueError('镜头运动栏目不能为空')
        if '表演提示与镜头配合 /' in block or '- 人物动作 /' in block:
            quality.creative_difference('正文含历史人物动作栏目名称', 'creative_style')
        if any(label not in block for label in ('前景：', '中景：', '后景：')):
            raise ValueError('每镜须明确前景、中景、后景')
        interval = re.fullmatch(r'- (\d+)s[–-](\d+)s（(\d+)秒）(.*)', block.splitlines()[0])
        if not interval or interval.group(4).strip() not in ('', HANDHELD, LEGACY_HANDHELD):
            raise ValueError('镜头缺少真实整数时间范围与时长')
        start, end, duration = map(int, interval.groups()[:3])
        if start != cursor or end - start != duration or duration <= 0:
            raise ValueError('镜头时间范围须从0秒连续累计，与标注时长一致')
        cursor = end
    if cursor <= 0:
        raise ValueError('独立生成提示词总时长须为正整数秒')
    clean = source
    for dialogue in dialogues:
        clean = clean.replace(dialogue, '')
    prose(clean, '提示词正文')
