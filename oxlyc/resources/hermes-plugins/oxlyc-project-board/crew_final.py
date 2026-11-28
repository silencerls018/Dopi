"""Typed final-unit storage. Directors author prose and boundaries, not patches.

No model calls, new board, automatic creative choices or completion bypass.
The original completion gate remains the authority for the complete package.
"""
import copy
import hashlib
import json
import math
import re
import unicodedata
import importlib.util
from pathlib import Path
_spec = importlib.util.spec_from_file_location('oxlyc_prompt_assembly', Path(__file__).with_name('crew_prompt_assembly.py'))
program_assembly = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(program_assembly)
quality = program_assembly.dp_timing.crew_template.quality


def retain_delivery_warnings(metadata, warnings):
    """Persist advisory findings without replacing a prior accepted warning."""
    existing = metadata.get('delivery_warnings', [])
    if not isinstance(existing, list):
        raise ValueError('delivery_warnings 须为数组')
    combined = list(existing)
    for warning in warnings:
        if warning not in combined:
            combined.append(copy.deepcopy(warning))
    if combined:
        metadata['delivery_warnings'] = combined


class SourceUnavailable(ValueError):
    """Immutable upstream state cannot be repaired by rewriting a prompt."""
    code = 'prompt_source_unavailable'

    def __init__(self, detail, ctx, task):
        super().__init__('最终提示词来源检查失败：' + detail +
            '。这是任务归属或正式交接状态问题，不是提示词正文问题。'
            '请修复来源状态后恢复本卡；不要重写剧本、重派已完成部门或反复试存。已有草稿不变。')
        self.ctx, self.task = ctx, task


def source_record(task, project):
    # worker_context has verified the isolated board's project hash. Hermes'
    # optional project link refers to its own registry, not OXLYC's registry.
    # NULL therefore inherits board ownership; an explicit foreign ID never does.
    if task['project_id'] and task['project_id'] != project:
        raise ValueError('任务 ' + task['id'] + ' 明确属于其他项目，已拒绝跨项目读取')
    if task['status'] != 'done':
        raise ValueError('依赖任务 ' + task['id'] + ' 尚未完成，当前状态：' + task['status'])
    try:
        result = json.loads(task['result'])
        if not isinstance(result, dict):
            raise ValueError()
    except (ValueError, TypeError):
        raise ValueError('任务 ' + task['id'] + ' 的正式结果不是有效 JSON 对象') from None
    if 'assignee' in task.keys() and task['assignee'] == 'film-director':
        result = program_assembly.normalize_director_plan(result)
    return result


def seconds(value):
    """Deterministic duration spellings accepted by the existing contract."""
    if isinstance(value, bool):
        raise ValueError('CUT 时长不是有效数值')
    if isinstance(value, (int, float)):
        if math.isfinite(value) and value > 0:
            return value
        raise ValueError('CUT 时长必须大于零')
    s = unicodedata.normalize('NFKC', str(value)).strip().lower()
    scalar = re.fullmatch(r'(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?|秒|秒钟)?', s)
    if scalar:
        return seconds(float(scalar[1]))
    interval = re.fullmatch(r'(\d+(?:\.\d+)?)\s*[-–—~至]\s*(\d+(?:\.\d+)?)\s*(?:秒|s|seconds?)(?:\s*\((\d+(?:\.\d+)?)\s*(?:秒|s|seconds?)\))?', s)
    if interval:
        n = float(interval[2]) - float(interval[1])
        if interval[3] and abs(float(interval[3]) - n) > 0.000001:
            raise ValueError('CUT 时段与标注时长不一致')
        return seconds(n)
    clock = re.fullmatch(r'(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)', s)
    if clock and float(clock[2]) < 60 and float(clock[3]) < 60:
        return seconds(int(clock[1] or 0) * 3600 + int(clock[2]) * 60 + float(clock[3]))
    annotated = re.fullmatch(r'([^()]+)\(([^()]+)\)', s)
    if annotated:
        terms = annotated[2].split('+')
        matches = [re.fullmatch(r'\s*cut[_-][\w-]+\s+(\d+(?:\.\d+)?\s*(?:秒|s|seconds?))\s*', term) for term in terms]
        if len(terms) > 1 and all(matches):
            total = seconds(annotated[1])
            if abs(sum(seconds(m[1]) for m in matches) - total) < 0.000001:
                return total
    raise ValueError('无法无歧义读取正式 CUT 时长，未改写时长')


def nonempty(value, label):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(label + '不能为空')
    return value


def reference_assets_from_manifest(manifest):
    """Normalize brief/metadata asset_reference_manifest into a real allowlist.

    Returns None when no usable assets exist so callers omit the key instead of
    inventing an empty allowlist that rejects every @tag.
    """
    if isinstance(manifest, list):
        assets = [item for item in manifest if isinstance(item, dict)]
        return assets or None
    if isinstance(manifest, dict) and manifest.get('schema') == 'asset-reference-manifest/v1':
        raw = manifest.get('assets')
        if isinstance(raw, list):
            assets = [item for item in raw if isinstance(item, dict)]
            return assets or None
    return None


def _root_reference_assets(conn, root_id, project):
    """Load the root brief's asset allowlist for current unit preflight.

    Same source path as sws_required_dialogues: read the sealed director-plan
    result. Also accept a canonical manifest persisted on the latest task_run
    metadata when present (Electron completion evidence).
    """
    root = conn.execute('SELECT * FROM tasks WHERE id=?', (root_id,)).fetchone()
    if root is None:
        return None
    try:
        run = conn.execute(
            'SELECT metadata FROM task_runs WHERE task_id=? ORDER BY id DESC LIMIT 1',
            (root_id,),
        ).fetchone()
    except Exception:
        run = None
    if run is not None:
        raw = run['metadata'] if hasattr(run, 'keys') else (run[0] if run else None)
        try:
            metadata = json.loads(raw) if isinstance(raw, str) and raw else (raw if isinstance(raw, dict) else {})
        except (ValueError, TypeError):
            metadata = {}
        if isinstance(metadata, dict):
            from_meta = reference_assets_from_manifest(metadata.get('asset_reference_manifest'))
            if from_meta is not None:
                return from_meta
    plan = source_record(root, project)
    brief = plan.get('brief') if isinstance(plan, dict) else None
    if not isinstance(brief, dict):
        # Some roots store the manifest at the plan top level.
        if isinstance(plan, dict):
            return reference_assets_from_manifest(plan.get('asset_reference_manifest'))
        return None
    return reference_assets_from_manifest(brief.get('asset_reference_manifest'))


def root_reference_assets(conn, root_id, project, shot_ids=None, metadata=None):
    """Extend an existing root allowlist with exact, verified art source bindings.

    No root allowlist still means no allowlist. Three-argument ready checks use
    all root shots, with each art identity retaining its precise active shots.
    """
    original = _root_reference_assets(conn, root_id, project)
    if original is None:
        return None
    root = conn.execute('SELECT * FROM tasks WHERE id=?', (root_id,)).fetchone()
    brief = source_record(root, project).get('brief')
    if not isinstance(brief, dict) or not (brief.get('prompt_template') or {}).get('contexts'):
        return original
    ids = shot_ids if shot_ids is not None else [cut['cut_id'] for cut in brief.get('cut_plan', [])]
    if not ids:
        return original
    notes = metadata if metadata is not None else {
        'root_task_id': root_id,
        'art_task_ids': program_assembly.same_root_art_task_ids(conn, root_id, project, source_record),
    }
    if notes.get('root_task_id') != root_id:
        raise ValueError('资产预检的根任务身份不符')
    deliveries = program_assembly.art_deliveries(conn, notes, project, source_record)
    additions = program_assembly.mapped_reference_assets(brief, deliveries, ids)
    merged = copy.deepcopy(original)
    identity = ('asset_id', 'name', 'reference_tag', 'asset_type')
    for asset in additions:
        collisions = [item for item in merged if item.get('asset_id') == asset['asset_id']
                      or item.get('reference_tag') == asset['reference_tag']]
        if collisions:
            if any(any(item.get(key) != asset[key] for key in identity) for item in collisions):
                quality.creative_difference('美术资产与原根清单的身份或引用名冲突，未扩大允许名单：' + asset['reference_tag'],
                                            'asset_reference_binding_conflict')
                continue
            # Keep malformed legacy structure visible to the hard TS check.
            if len(collisions) != 1 or not isinstance(collisions[0].get('shot_ids'), list):
                continue
            existing = collisions[0]['shot_ids']
            existing.extend(sid for sid in asset['shot_ids'] if sid not in existing)
        else:
            merged.append(asset)
    return merged


def run_shared_prompt_unit_gate(prompt, duration_seconds, shot_ids, audible_speakers=(), reference_assets=None, task_id='save-unit', structured_timing=False):
    """Reuse the TypeScript current sealed-unit + reference rules via crew-gate.cjs."""
    import os, json, subprocess
    from pathlib import Path
    config_path = Path(__file__).with_name('crew-gate-runtime.json')
    gate = Path(__file__).with_name('crew-gate.cjs')
    if not config_path.is_file() or not gate.is_file():
        raise ValueError('单元预检组件不可用：缺少 crew-gate 运行时')
    try:
        config = json.loads(config_path.read_text(encoding='utf-8'))
        executable = config.get('nodeExecutable', '')
        if not Path(executable).is_absolute() or not Path(executable).is_file():
            raise ValueError('node runtime missing')
        payload = {
            'mode': 'validate_prompt_unit',
            'schema': 'final-video-prompts/v3',
            'prompt': prompt,
            'durationSeconds': duration_seconds,
            'shotIds': list(shot_ids),
            'audibleSpeakers': list(audible_speakers or ()),
            'taskId': task_id,
            'structuredTiming': structured_timing,
        }
        # Never coerce None -> []: an empty array is truthy in JS and becomes an
        # empty allowlist that rejects every @tag. Omit the key unless we have
        # a real non-empty asset list from the root brief.
        if isinstance(reference_assets, list) and reference_assets:
            payload['referenceAssets'] = reference_assets
        environment = dict(os.environ, ELECTRON_RUN_AS_NODE='1')
        completed = subprocess.run(
            [executable, str(gate)],
            input=json.dumps(payload, ensure_ascii=False),
            text=True, encoding='utf-8', errors='strict',
            stdout=subprocess.PIPE, stderr=subprocess.PIPE, timeout=20, shell=False, env=environment,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0),
        )
        if completed.returncode and not completed.stdout:
            raise ValueError('gate process unavailable')
        checked = json.loads(completed.stdout)
        if not isinstance(checked, dict) or not isinstance(checked.get('ok'), bool) or not isinstance(checked.get('issues'), list):
            raise ValueError('gate response unavailable')
        # Program-owned prose has already been assembled from accepted handoffs.
        # Preserve editorial warnings; transport/identity/shape errors remain hard.
        advisory = {'video_unit_context_leak', 'video_prompt_context_required',
                    'video_unit_reference_description', 'video_unit_reference_line_format',
                    'video_unit_scene_reference_missing', 'video_unit_asset_reference_missing'}
        notices = checked.get('warnings', [])
        if not isinstance(notices, list):
            raise ValueError('gate warnings unavailable')
        notices = [item for item in notices if isinstance(item, dict)] + [
            item for item in checked['issues'] if isinstance(item, dict)
            and (item.get('code') in advisory or item.get('severity') == 'warning')]
        with quality.soft_validation() as warnings:
            for item in notices:
                message = item.get('message') or '创作内容差异，保留当前交付'
                if item.get('path'):
                    message += '（位置：' + str(item['path']) + '）'
                quality.creative_difference(message, item.get('code') or 'creative_difference')
            if checked['ok']:
                return copy.deepcopy(warnings)
        issues = [item for item in checked['issues'] if isinstance(item, dict)
                  and item.get('code') not in advisory and item.get('severity') != 'warning']
        if not issues:
            return copy.deepcopy(warnings)
        lines = []
        for item in issues[:8]:
            code = item.get('code') or 'video_unit_prompt_layout'
            path = item.get('path') or 'unit.prompt'
            message = item.get('message') or '单元未通过 当前模板 预检'
            lines.append(f"- {message}（位置：{path}；编号：{code}）")
        raise ValueError('当前模板 单元保存预检未通过，请只重写本 unit_id，不要整包重交：\n' + '\n'.join(lines))
    except (OSError, ValueError, TypeError, json.JSONDecodeError, subprocess.TimeoutExpired) as exc:
        if isinstance(exc, ValueError) and str(exc).startswith('当前模板'):
            raise
        raise ValueError('单元预检组件不可用：' + str(exc)) from exc


def validate_sws_prompt_layout(prompt, audible_speaker='', required_dialogues=()):
    return program_assembly.dp_timing.crew_template.validate_output(prompt, required_dialogues)


def sws_required_dialogues(conn, root_id, project, start, end, speaker):
    """Use the director's optional timed dialogue ledger when it is present."""
    root = conn.execute('SELECT * FROM tasks WHERE id=?', (root_id,)).fetchone()
    plan = source_record(root, project)
    lines = plan.get('brief', {}).get('dialogue_audio') or []
    required = []
    for entry in lines:
        if not isinstance(entry, dict) or entry.get('speaker') != speaker:
            continue
        timing = re.fullmatch(r'\s*(\d+(?:\.\d+)?)\s*[-–—]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)?\s*', str(entry.get('time_range', '')))
        dialogue = entry.get('text')
        if timing and start <= float(timing[1]) < end and isinstance(dialogue, str) and dialogue.strip():
            required.append(dialogue.strip())
    return required


def source_package(workflow, conn, ctx, task):
    facts = workflow.checkpoint.task_facts(task)
    allowed = ('oxlyc-program-assembly',)
    if (task.get('assignee') not in allowed or facts['stage'] != 'final_synthesis'
            or facts['task_kind'] != 'video_prompt' or 'crew-repair-scope/v1 ' in (task.get('body') or '')):
        raise ValueError('完整提示词保存仅用于本项目导演最终视频合成；受限修订继续使用原授权补丁入口')
    try:
        return _source_package(conn, ctx, task)
    except (ValueError, TypeError, KeyError) as exc:
        raise SourceUnavailable(str(exc), ctx, task) from exc


def _source_package(conn, ctx, task):
    linked = [dict(r) for r in conn.execute(
        'SELECT p.* FROM tasks p JOIN task_links l ON p.id=l.parent_id WHERE l.child_id=?', (ctx['task_id'],))]
    creative = program_assembly.marked(task.get('body'))
    if not creative:
        raise ValueError('只接受当前导演→表演→摄影→程序组装工作流')
    schemas = {'cinematographer': 'cinematography-handoff/v2', 'gaffer': 'performance-handoff/v2'}
    # Auto-decomposition may add completed internal prerequisite cards to the same
    # task_links set. They are execution gates, not creative truth sources.
    parents = [p for p in linked if p.get('assignee') in schemas]
    if len(parents) != 2 or {p['assignee'] for p in parents} != set(schemas):
        raise ValueError('最终视频任务须绑定唯一摄影和表演正式依赖')
    root_ids = None
    handoffs = []
    for p in parents:
        handoff = source_record(p, ctx['project'])
        if (not isinstance(handoff, dict) or handoff.get('schema') != schemas[p['assignee']] or handoff.get('role') != p['assignee']
                or handoff.get('task_id') != p['id'] or handoff.get('status') not in ('complete', 'not_applicable')):
            raise ValueError('部门 ' + p['id'] + ' 结果身份或状态不合格；未伪造交接')
        ids = {r['parent_id'] for r in conn.execute('SELECT parent_id FROM task_links WHERE child_id=?', (p['id'],))}
        root_ids = ids if root_ids is None else root_ids & ids
        handoffs.append(handoff)
    if len(root_ids or ()) != 1:
        raise ValueError('部门没有唯一共同根任务，不能猜测源计划')
    source = conn.execute('SELECT * FROM tasks WHERE id=?', (next(iter(root_ids)),)).fetchone()
    if not source or source['assignee'] != 'film-director':
        raise ValueError('共同根任务不存在或不是导演，不能猜测源计划')
    plan = source_record(source, ctx['project'])
    brief = plan.get('brief') if isinstance(plan, dict) else None
    if not isinstance(brief, dict) or plan.get('schema') != 'director-plan/v1' or brief.get('task_kind') != 'video_prompt':
        raise ValueError('根任务缺少正式视频计划')
    if brief.get('project_id') and brief['project_id'] != ctx['project']:
        raise ValueError('导演根方案 ' + source['id'] + ' 明确引用其他项目')
    if creative != (brief.get('creative_workflow') == program_assembly.WORKFLOW):
        raise ValueError('最终卡与导演根方案工作流不一致')
    if creative:
        by_role = {p['assignee']: p for p in parents}
        for role, p in by_role.items():
            actual = {r['parent_id'] for r in conn.execute('SELECT parent_id FROM task_links WHERE child_id=?', (p['id'],))}
            expected = {source['id'], by_role['gaffer']['id']} if role == 'cinematographer' else {source['id']}
            if actual != expected:
                raise ValueError('新流程摄影必须等待同轮表演结果，表演只依赖导演')
    identity = {'root_task_id': source['id'], 'brief_id': brief.get('brief_id'), 'brief_hash': brief.get('brief_hash')}
    if brief.get('brief_id') != source['id'] or not brief.get('brief_hash'):
        raise ValueError('根计划身份不完整')
    if any(any(h.get(k) != v for k, v in identity.items()) for h in handoffs):
        raise ValueError('部门不是同一版根方案，不混合版本')
    if program_assembly.dp_timing.owns_timing(brief):
        by_handoff = {h['role']: h for h in handoffs}
        brief = program_assembly.dp_timing.resolve(brief, by_handoff['gaffer'], by_handoff['cinematographer'])
    cuts = brief.get('cut_plan')
    if not isinstance(cuts, list) or not cuts or any(not isinstance(c, dict) for c in cuts):
        raise ValueError('根计划缺少 CUT；不能由存储工具补写剧情')
    shots = [{'shot_id': nonempty(c.get('cut_id'), 'CUT id'), 'duration_seconds': seconds(c.get('duration')),
              'audible_speaker': c.get('audible_speaker', ''),
              **({'audible_speakers': c.get('audible_speakers', [c['audible_speaker']] if c.get('audible_speaker') else [])} if creative else {})} for c in cuts]
    if len({s['shot_id'] for s in shots}) != len(shots) or any(not isinstance(s['audible_speaker'], str) for s in shots):
        raise ValueError('根计划的 CUT id 或说话者字段无效')
    if any(not float(shot['duration_seconds']).is_integer() for shot in shots):
        raise ValueError('最终 CUT 时长须为正整数秒')
    for shot in shots:
        shot['duration_seconds'] = int(shot['duration_seconds'])
    target = quality.target_seconds(brief)
    variant = str(target) + 's'
    # Existing contract explicitly allows unknown title/first actor as "".
    # Never invent these, or reject an otherwise valid root that omits them.
    result = {'schema': 'final-video-prompts/v3',
              'script_title': brief.get('script_title') or '', 'first_actor': brief.get('first_actor') or '',
              'target_duration_seconds': target,
              'shots': shots, 'staging_assets': [], 'variants': {variant: []}}
    art_ids = program_assembly.same_root_art_task_ids(conn, source['id'], ctx['project'], source_record)
    metadata = {**identity, 'task_kind': 'video_prompt', 'language': 'zh-CN',
                'parent_task_ids': sorted(p['id'] for p in parents), 'art_task_ids': art_ids,
                'handoff_schemas': sorted(schemas.values()), 'resolutions': {}}
    return result, metadata


def assemble(workflow, args, draft, ctx, task, conn):
    with quality.soft_validation() as warnings:
        value = _assemble(workflow, args, draft, ctx, task, conn)
        retain_delivery_warnings(value['metadata'], warnings)
        return value


def _assemble(workflow, args, draft, ctx, task, conn):
    base, metadata = source_package(workflow, conn, ctx, task)
    variant = quality.variant_key(base)
    if args.get('assemble_from_handoffs') is not True or args.get('variant') != variant:
        raise ValueError('当前模板由程序组装，只保存目标版本 ' + variant + '，assemble_from_handoffs=true')
    if any(key in args for key in ('prompt', 'reuse_prompt_from', 'start_state', 'end_state', 'end_reason', 'grouping_reason', 'extra_unit_reason')):
        raise ValueError('当前组装只使用角色正式交接，不接受旧正文或跨版字段')
    ids = args['shot_ids']
    prompt = program_assembly.from_sources(conn, metadata, ctx['project'], source_record, seconds, ids)
    if not draft.get('result'):
        notes = draft.get('metadata') or {}
        if not isinstance(notes, dict) or any(k in notes and notes[k] != v for k, v in metadata.items() if k != 'art_task_ids'):
            raise ValueError('已有草稿元数据的源身份不同，不能覆盖')
        draft = {'result': base, 'metadata': {**notes, **metadata}}
    result = draft['result']
    if 'target_duration_seconds' not in result and quality.variant_key(result) == variant:
        # Archived single-variant drafts already carry the target in their key.
        result['target_duration_seconds'] = base['target_duration_seconds']
    for key in ('schema', 'script_title', 'first_actor', 'shots', 'target_duration_seconds'):
        if key in ('script_title', 'first_actor') and not base[key] and isinstance(result.get(key), str):
            continue
        if result.get(key) != base.get(key):
            raise ValueError('已有草稿与正式根方案不一致：' + key)
    for key, value in metadata.items():
        actual = draft.get('metadata', {}).get(key)
        if key in ('parent_task_ids', 'handoff_schemas') and isinstance(actual, list):
            actual = sorted(actual)
        if key not in ('resolutions', 'art_task_ids') and actual != value:
            raise ValueError('已有草稿源身份不同：' + key)
    # Optional art may arrive after the original final draft. The root/role
    # identity remains sealed; this supplemental source list can be refreshed.
    draft['metadata']['art_task_ids'] = list(metadata['art_task_ids'])
    if set(result.get('variants', {})) != {variant}:
        raise ValueError('只接受当前目标 ' + variant + ' 单版草稿')
    all_ids = [shot['shot_id'] for shot in result['shots']]
    if not isinstance(ids, list) or not ids or ids[0] not in all_ids:
        raise ValueError('镜头须属于本轮计划')
    start = all_ids.index(ids[0])
    if all_ids[start:start + len(ids)] != ids:
        raise ValueError('单元须包含连续、顺序不变的镜头')
    shots = result['shots'][start:start + len(ids)]
    duration = sum(shot['duration_seconds'] for shot in shots)
    if type(duration) is not int or duration <= 0:
        raise ValueError('生成单元实际时长须为正整数秒')
    units = result['variants'][variant]
    matches = [index for index, unit in enumerate(units) if unit['shot_ids'] == ids]
    if len(matches) > 1:
        raise ValueError('已有单元重复')
    if not matches and [sid for unit in units for sid in unit['shot_ids']] != all_ids[:start]:
        raise ValueError('先保存前面的单元；不追加重叠镜头')
    speakers = list(dict.fromkeys(name for shot in shots for name in shot.get('audible_speakers', [shot['audible_speaker']] if shot['audible_speaker'] else [])))
    run_shared_prompt_unit_gate(prompt, duration, ids, speakers,
        root_reference_assets(conn, metadata['root_task_id'], ctx['project'], ids, metadata),
        task.get('id') or 'save-unit', structured_timing=True)
    unit = {'unit_id': units[matches[0]]['unit_id'] if matches else unit_id(variant, ids),
            'shot_ids': ids, 'duration_seconds': duration, 'audible_speakers': speakers, 'prompt': prompt}
    if matches:
        units[matches[0]] = unit
    else:
        units.append(unit)
    return draft


def unit_id(variant, ids):
    return 'U' + variant[:-1] + '-' + hashlib.sha256(json.dumps(ids, ensure_ascii=False).encode()).hexdigest()[:16]



def draft_ready_for_empty_complete(draft, reference_assets=None):
    """True when every required variant already covers all shots with sealed prompts.

    Used to stop non-creation thrash: once the tip draft is complete-ready, further
    kanban_save_prompt_unit / canvas reads burn compute without moving acceptance.
    """
    result = (draft or {}).get('result') if isinstance(draft, dict) else None
    if not isinstance(result, dict):
        return False
    schema = result.get('schema')
    if schema != 'final-video-prompts/v3':
        return False
    shots = result.get('shots')
    variants = result.get('variants')
    if not isinstance(shots, list) or not shots or not isinstance(variants, dict):
        return False
    ordered = [item.get('shot_id') for item in shots if isinstance(item, dict) and isinstance(item.get('shot_id'), str)]
    if not ordered or len(ordered) != len(shots) or len(set(ordered)) != len(ordered):
        return False
    if any(type(shot.get('duration_seconds')) is not int or shot['duration_seconds'] <= 0 for shot in shots):
        return False
    try:
        required = (quality.variant_key(result),)
    except ValueError:
        return False
    if set(variants) != set(required):
        return False
    durations = {shot['shot_id']: shot['duration_seconds'] for shot in shots}
    for variant in required:
        units = variants.get(variant)
        if not isinstance(units, list) or not units:
            return False
        covered = []
        for unit in units:
            if not isinstance(unit, dict):
                return False
            ids = unit.get('shot_ids')
            prompt = unit.get('prompt')
            if not isinstance(ids, list) or not ids or any(not isinstance(x, str) for x in ids):
                return False
            if not isinstance(prompt, str) or not prompt.strip():
                return False
            if (type(unit.get('duration_seconds')) is not int or unit['duration_seconds'] <= 0
                    or any(sid not in durations for sid in ids)
                    or unit['duration_seconds'] != sum(durations[sid] for sid in ids)):
                return False
            covered.extend(ids)
        if covered != ordered:
            return False
        for unit in units:
            speakers = unit.get('audible_speakers')
            if speakers is None and isinstance(unit.get('audible_speaker'), str) and unit.get('audible_speaker'):
                speakers = [unit['audible_speaker']]
            if isinstance(speakers, str):
                speakers = [speakers]
            if not isinstance(speakers, list):
                speakers = []
            speakers = [s for s in speakers if isinstance(s, str)]
            try:
                run_shared_prompt_unit_gate(
                    unit['prompt'],
                    unit.get('duration_seconds') or 0,
                    unit['shot_ids'],
                    speakers,
                    reference_assets,
                    'ready-for-complete',
                    structured_timing='performance-handoff/v2' in (draft.get('metadata', {}).get('handoff_schemas') or []),
                )
            except ValueError:
                return False
    return True


def refuse_save_when_ready_for_complete(draft, reference_assets=None):
    if not draft_ready_for_empty_complete(draft, reference_assets):
        return
    import json
    from pathlib import Path
    import importlib.util
    spec = importlib.util.spec_from_file_location(
        'oxlyc_crew_revisions_for_ready', Path(__file__).with_name('crew_revisions.py'))
    revisions = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(revisions)
    version = revisions.digest(draft)
    recipe = json.dumps(
        {'schema': 'crew-draft-patch/v1', 'draft_version': version, 'changes': []},
        ensure_ascii=False,
    )
    raise ValueError(
        '草稿已全场覆盖且单元门禁全部通过，禁止再调用 kanban_save_prompt_unit，'
        '禁止读取美术画布/production-design-canvas。立即调用 kanban_complete，'
        'result 必须原样为 ' + recipe + '，省略 metadata；不要重写任何正文。'
    )


def save(workflow, root, args):
    allowed = set(SCHEMA['parameters']['properties']) | {'board', 'task_id'}
    if set(args) - allowed:
        raise ValueError('完整单元工具不接受 changes、metadata 或内部文件路径')
    for key in SCHEMA['parameters']['required']:
        if key not in args:
            raise ValueError('缺少保存参数：' + key)
    if (not isinstance(args['variant'], str) or not re.fullmatch(r'[1-9]\d*s', args['variant'])
            or args.get('assemble_from_handoffs') is not True):
        raise ValueError('当前单版组装须使用目标秒数版本与assemble_from_handoffs=true')
    receipt = {}
    def transform(draft, ctx, task, conn):
        with quality.soft_validation() as warnings:
            value = transform_unit(draft, ctx, task, conn)
            retain_delivery_warnings(value['metadata'], warnings)
            return value

    def transform_unit(draft, ctx, task, conn):
        assets = None
        notes = draft.get('metadata') if isinstance(draft, dict) else None
        root_id = notes.get('root_task_id') if isinstance(notes, dict) else None
        if root_id and isinstance(ctx, dict) and ctx.get('project'):
            try:
                assets = root_reference_assets(conn, root_id, ctx['project'])
            except (ValueError, TypeError, KeyError):
                assets = None
        refuse_save_when_ready_for_complete(draft, assets)
        value = assemble(workflow, args, draft, ctx, task, conn)
        receipt['unit_id'] = next(u['unit_id'] for u in value['result']['variants'][args['variant']] if u['shot_ids'] == args['shot_ids'])
        return value
    saved = workflow.mutate_progress(root, args, transform, identical_ok=True)
    saved.update(saved_unit={'variant': args['variant'], 'shot_ids': args['shot_ids'], **receipt},
                 instruction='本单元正文已原样保存，仍是未验收草稿。用回执 version 保存下一单元。一旦全场 CUT 已覆盖且门禁通过：禁止再 save_prompt_unit，禁止读美术画布；立即把回执 complete_result（空 changes + 当前 draft_version）原样放入 kanban_complete.result，省略 metadata，执行完整验收。')
    return saved


SCHEMA = {'name': 'kanban_save_prompt_unit',
    'description': '当前唯一视频模板程序组装。读同轮导演、表演、摄影正式结果，按摄影最终分组保存单元。variant 对应 target_duration_seconds（如45s，未指定目标默认30s），assemble_from_handoffs=true，不传正文，不调用额外模型。实际时长按完整内容保留并提醒差异。草稿覆盖全场后使用回执complete_result验收。',
    'parameters': {'type': 'object', 'additionalProperties': False, 'properties': {
        'draft_version': {'type': 'string'},
        'variant': {'type': 'string', 'pattern': '^[1-9][0-9]*s$', 'description': '当前目标版本：用户指定秒数+s；未指定目标默认30s。'},
        'shot_ids': {'type': 'array', 'minItems': 1, 'items': {'type': 'string'}},
        'assemble_from_handoffs': {'type': 'boolean', 'enum': [True]},
    }, 'required': ['draft_version', 'variant', 'shot_ids', 'assemble_from_handoffs']}}
