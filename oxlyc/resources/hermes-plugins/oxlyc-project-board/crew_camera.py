"""Small typed camera saves; identity/timing are source facts, not model output.

Every write is provisional, CAS-protected and confined to the current board.
The existing complete gate still checks the whole handoff. No creative defaults.
"""
import copy
import re


class SourceUnavailable(ValueError):
    code = 'camera_source_unavailable'

    def __init__(self, detail, ctx, task):
        super().__init__('摄影正式来源检查失败：' + detail + '。保留草稿并暂停本卡；修复来源后恢复，不重派已完成部门。')
        self.ctx, self.task = ctx, task


COMMON = ('shot_intent', 'diagonal_fov', 'camera_distance', 'visible_outcome', 'anti_drift',
          'position', 'height_angle_side', 'framing', 'movement', 'focus_depth')
COVERAGE = ('requirement_id', 'coverage_status', 'time_range', 'view_angle_and_subject_orientation',
            'framing_and_scale', 'occlusion', 'focus_and_depth', 'coverage_method')
LISTS = ('continuity_locks', 'risks', 'assumptions', 'director_decisions_needed')


def source_package(workflow, conn, ctx, task):
    if not workflow.checkpoint.typed_camera(task):
        raise ValueError('摄影分段保存只用于摄影视频交接；受限修订继续使用原授权补丁入口')
    try:
        linked = [dict(r) for r in conn.execute(
            'SELECT p.* FROM tasks p JOIN task_links l ON p.id=l.parent_id WHERE l.child_id=?', (ctx['task_id'],))]
        # Auto-decomposition / revision cards may also appear as parents. Prefer the
        # unique root_orchestration director; ignore revision and non-director edges.
        directors = [p for p in linked if p.get('assignee') == 'film-director']
        roots = [p for p in directors if re.search(
            r'^stage:\s*root_orchestration\s*$', p.get('body') or '', re.M)]
        if len(roots) == 1:
            source = roots[0]
        elif len(directors) == 1:
            source = directors[0]
        else:
            raise ValueError('本卡必须有唯一的导演根任务依赖')
        plan = workflow.final_units.source_record(source, ctx['project'])
        brief = plan.get('brief')
        if plan.get('schema') != 'director-plan/v1' or not isinstance(brief, dict) or brief.get('task_kind') != 'video_prompt':
            raise ValueError('父任务不是正式视频根方案')
        if brief.get('project_id') and brief['project_id'] != ctx['project']:
            raise ValueError('根方案明确引用其他项目')
        if brief.get('brief_id') != source['id'] or not brief.get('brief_hash') or not brief.get('format_mode'):
            raise ValueError('根方案身份或拍摄模式不完整')
        cuts = brief.get('cut_plan')
        if not isinstance(cuts, list) or not cuts or any(not isinstance(c, dict) or not isinstance(c.get('cut_id'), str) or not c['cut_id'] for c in cuts):
            raise ValueError('根方案缺少有效 CUT')
        if len({c['cut_id'] for c in cuts}) != len(cuts):
            raise ValueError('根方案 CUT 重复')
        for cut in cuts:
            workflow.final_units.seconds(cut.get('duration'))
        workflow.final_units.seconds(brief.get('total_duration'))
        return brief
    except (ValueError, TypeError, KeyError) as exc:
        raise SourceUnavailable(str(exc), ctx, task) from exc


def assemble(workflow, args, draft, ctx, task, conn):
    brief = source_package(workflow, conn, ctx, task)
    identity = dict(schema='cinematography-handoff/v2', role='cinematographer', task_id=task['id'],
        root_task_id=brief['brief_id'], brief_id=brief['brief_id'], brief_hash=brief['brief_hash'],
        task_kind='video_prompt', format_mode=brief['format_mode'], total_duration=brief['total_duration'])
    metadata = {k: v for k, v in identity.items() if k not in ('total_duration', 'format_mode')}
    if not draft.get('result'):
        notes = draft.get('metadata') or {}
        if not isinstance(notes, dict) or any(k in notes and notes[k] != v for k, v in metadata.items()):
            raise ValueError('草稿来源身份不同，未覆盖')
        draft = {'result': {**identity, 'cuts': [], 'still_composition': {}, 'not_applicable_reason': '',
                           **{k: [] for k in LISTS}}, 'metadata': {**notes, **metadata}}
    result = draft['result']
    if not isinstance(result, dict) or any(result.get(k) != v for k, v in identity.items()):
        raise ValueError('已有草稿与正式根方案身份/时长不一致，未覆盖')
    if any(k in draft.get('metadata', {}) and draft['metadata'][k] != v for k, v in metadata.items()):
        raise ValueError('已有草稿元数据来源不一致，未覆盖')
    overview_decisions = draft['metadata'].setdefault('camera_overview_decisions', copy.deepcopy(result.get('director_decisions_needed', [])))
    fields = {k: args[k] for k in ('shot_intent', 'focus_depth')}
    fields['optics'] = {k: args[k] for k in ('diagonal_fov', 'camera_distance', 'visible_outcome', 'anti_drift')}
    fields['camera'] = {k: args[k] for k in ('position', 'height_angle_side', 'framing', 'movement')}
    for key in LISTS:
        if key in args:
            fields[key] = copy.deepcopy(args[key])
    if args['section'] == 'overview':
        result.update(fields)
        if 'director_decisions_needed' in args:
            overview_decisions = copy.deepcopy(args['director_decisions_needed'])
            draft['metadata']['camera_overview_decisions'] = overview_decisions
    else:
        all_ids = [c['cut_id'] for c in brief['cut_plan']]
        if args['cut_id'] not in all_ids:
            raise ValueError('cut_id 不属于本轮正式方案')
        index = all_ids.index(args['cut_id'])
        wanted = brief['cut_plan'][index]
        required = wanted.get('must_see_requirement_ids') or []
        if required:
            answered = [c['requirement_id'] for c in args['visibility_coverage']]
            if len(set(answered)) != len(answered):
                raise ValueError('visibility_coverage 的 requirement_id 不可重复')
            if set(answered) != set(required):
                raise ValueError('本 CUT 必见要求必须恰好逐项回答：' + '、'.join(required))
            coverage = copy.deepcopy(args['visibility_coverage'])
        else:
            # No structured must_see ids: keep creative prose in other fields, but do
            # not persist model-invented coverage bookkeeping ids (empty-set handoff).
            coverage = []
        cuts = result.get('cuts')
        if not isinstance(cuts, list) or [c.get('cut_id') for c in cuts] != all_ids[:len(cuts)]:
            raise ValueError('已有 CUT 顺序异常，未覆盖')
        if index > len(cuts):
            raise ValueError('先保存前面的 CUT；不跨过尚未保存的镜头')
        cut = copy.deepcopy(cuts[index]) if index < len(cuts) else {k: [] for k in LISTS}
        cut.update(fields, cut_id=wanted['cut_id'], duration=wanted['duration'],
            emotion_source_shot_id=wanted.get('director_shot_id', ''),
            movement_rationale=args['movement_rationale'], first_frame_subjects=copy.deepcopy(args['first_frame_subjects']),
            visibility_coverage=coverage)
        if index == len(cuts):
            cuts.append(cut)
        else:
            cuts[index] = cut
    # Drop orphan coverage bookkeeping when a CUT has no structured must_see ids.
    for i, cut in enumerate(result.get('cuts') or []):
        if not isinstance(cut, dict) or i >= len(brief['cut_plan']):
            continue
        req = brief['cut_plan'][i].get('must_see_requirement_ids') or []
        if not req:
            cut['visibility_coverage'] = []
        else:
            allowed = set(req)
            cut['visibility_coverage'] = [
                v for v in (cut.get('visibility_coverage') or [])
                if isinstance(v, dict) and v.get('requirement_id') in allowed
            ]
    # Explicit judgments remain model-authored. Never turn partial into covered.
    decisions = list(dict.fromkeys(overview_decisions + [d for c in result['cuts'] for d in c.get('director_decisions_needed', [])]))
    result['director_decisions_needed'] = decisions
    partial = any(v['coverage_status'] != 'covered' for c in result['cuts'] for v in c.get('visibility_coverage', []))
    result['status'] = 'needs_director_decision' if decisions or partial else 'complete'
    draft['metadata'].update(metadata, status=result['status'])
    return draft


def validate(args):
    if set(args) - (set(SCHEMA['parameters']['properties']) | {'board', 'task_id'}):
        raise ValueError('不提交 schema、metadata、changes、时长或内部路径；这些由程序读取正式来源')
    if args.get('section') not in ('overview', 'cut') or not isinstance(args.get('draft_version'), str):
        raise ValueError('需要 section=overview/cut 和 draft_version')
    for key in COMMON:
        if not isinstance(args.get(key), str) or not args[key].strip():
            raise ValueError(key + '必须填写摄影创作正文')
    for key in LISTS:
        if key in args and (not isinstance(args[key], list) or any(not isinstance(v, str) or not v.strip() for v in args[key])):
            raise ValueError(key + '必须是非空文字条目的数组；没有则 []')
    cut_keys = ('cut_id', 'movement_rationale', 'first_frame_subjects', 'visibility_coverage')
    if args['section'] == 'overview':
        if any(k in args for k in cut_keys):
            raise ValueError('overview 只提交全场摄影原则，不混入单镜头字段')
        return
    for key in cut_keys[:2]:
        if not isinstance(args.get(key), str) or not args[key].strip():
            raise ValueError(key + '不能为空')
    subjects = args.get('first_frame_subjects')
    if not isinstance(subjects, list) or any(not isinstance(v, str) or not v.strip() for v in subjects):
        raise ValueError('first_frame_subjects 必须是首帧主体及站位说明的文字数组')
    coverage = args.get('visibility_coverage')
    if not isinstance(coverage, list):
        raise ValueError('visibility_coverage 必须是数组')
    for item in coverage:
        if not isinstance(item, dict) or set(item) != set(COVERAGE) or any(not isinstance(item[k], str) or not item[k].strip() for k in COVERAGE):
            raise ValueError('每项可见性回答需要工具定义中的全部八个文字字段')
        if item['coverage_status'] not in ('covered', 'partial', 'not_covered'):
            raise ValueError('coverage_status 只能是 covered/partial/not_covered；据实判断')


def save(workflow, root, args):
    validate(args)
    saved = workflow.mutate_progress(root, args,
        lambda draft, ctx, task, conn: assemble(workflow, args, draft, ctx, task, conn), identical_ok=True)
    saved.update(saved_section={k: args[k] for k in ('section', 'cut_id') if k in args},
        instruction='本段已原样存为未验收草稿。用 version 保存下一 CUT；相同 CUT 更新原段，不重复追加。全场原则和全部 CUT 完成后，将 complete_result 放入 kanban_complete.result，省略 metadata，执行原有完整验收。不得用修改时长或虚报 covered 绕过创作冲突。')
    return saved


SCHEMA = {'name': 'kanban_save_camera_section',
    'description': '摄影视频交接：一次保存全场摄影原则(section=overview)，或一个 CUT(section=cut)。程序从本项目正式导演依赖建立标准 cinematography-handoff/v2、身份、CUT时长及顺序。只写创作字段，不拼 changes/metadata/交付外壳。先 overview，再按原顺序逐 CUT；首存 draft_version=""，随后用回执 version。中文正文，专业词中文/English。保存不代表验收，最后仍 kanban_complete。',
    'parameters': {'type': 'object', 'additionalProperties': False, 'properties': {
        'draft_version': {'type': 'string'}, 'section': {'type': 'string', 'enum': ['overview', 'cut']},
        **{k: {'type': 'string'} for k in COMMON},
        'cut_id': {'type': 'string', 'description': 'section=cut 时，填写正式 CUT id。'},
        'movement_rationale': {'type': 'string', 'description': 'section=cut 时，运镜如何服务本镜表演、节奏与潜台词。'},
        'first_frame_subjects': {'type': 'array', 'items': {'type': 'string'}, 'description': 'section=cut 时，实际入画主体、画左/中/右及前中后景、朝向与视线。没有人物不虚构人物。'},
        'visibility_coverage': {'type': 'array', 'description': 'section=cut 时，只回答此 CUT 的 must_see_requirement_ids，未覆盖据实写 partial/not_covered。',
            'items': {'type': 'object', 'additionalProperties': False, 'properties': {k: {'type': 'string'} for k in COVERAGE}, 'required': list(COVERAGE)}},
        **{k: {'type': 'array', 'items': {'type': 'string'}} for k in LISTS},
    }, 'required': ['draft_version', 'section', *COMMON]}}
