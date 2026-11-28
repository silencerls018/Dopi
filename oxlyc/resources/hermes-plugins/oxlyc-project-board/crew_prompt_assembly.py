"""Single current authored-template assembly; no legacy renderer or creative defaults."""
import re
from copy import deepcopy
import importlib.util
from pathlib import Path
_spec = importlib.util.spec_from_file_location('oxlyc_dp_timing', Path(__file__).with_name('crew_dp_timing.py'))
dp_timing = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(dp_timing)
_assets_spec = importlib.util.spec_from_file_location('oxlyc_assembly_assets', Path(__file__).with_name('crew_assets.py'))
assets = importlib.util.module_from_spec(_assets_spec)
_assets_spec.loader.exec_module(assets)
quality = dp_timing.crew_template.quality
WORKFLOW = 'director-acting-dp/v1'
MARKER = re.compile(r'^\s*creative_workflow:\s*director-acting-dp/v1\s*$', re.M)

def marked(body):
    return bool(MARKER.search(body or ''))

def normalize_director_plan(result):
    # Current transport envelope only. Creative content is never inferred.
    return result

def validate_plan(brief, seconds=None):
    return dp_timing.validate_director(brief)

def validate_handoff(brief, handoff, role, seconds=None, acting=None):
    return dp_timing.validate_handoff(brief, handoff, role, acting)

def validate_dialogue(brief, acting):
    return dp_timing.validate_handoff(brief, acting, 'gaffer')

def render(brief, acting, dp, shot_ids, seconds=None):
    return dp_timing.render(brief, acting, dp, shot_ids)


def eligible_asset_references(brief, deliveries, shot_ids):
    """One explicit-source projection for rendered references and preflight."""
    contexts = (brief.get('prompt_template') or {}).get('contexts') or []
    context_by_id = {context['context_id']: context for context in contexts if isinstance(context, dict)
                     and isinstance(context.get('context_id'), str)}
    cut_context = {cut_id: cid for cid, context in context_by_id.items() for cut_id in context.get('cut_ids', [])}
    requested = set(shot_ids)
    records = []
    for task_id, delivery in deliveries:
        for group in assets.validate_asset_delivery(delivery)['asset_groups']:
            for node in group['nodes']:
                context_ids = node.get('source_context_ids', group.get('source_context_ids', []))
                cut_ids = node.get('source_cut_ids', group.get('source_cut_ids', []))
                label = task_id + ' / ' + node['title']
                if not context_ids and not cut_ids:
                    quality.creative_difference('资产未声明来源语境或镜头，保留文字设定：' + label,
                                                'asset_reference_unbound')
                    continue
                unknown = [cid for cid in context_ids if cid not in context_by_id] + [sid for sid in cut_ids if sid not in cut_context]
                if unknown:
                    quality.creative_difference('资产绑定含未知来源 ID，未猜测引用：' + label + ' / ' + '、'.join(unknown),
                                                'asset_reference_unknown_source')
                    continue
                if context_ids and cut_ids and any(cut_context[sid] not in context_ids for sid in cut_ids):
                    quality.creative_difference('资产的语境与镜头绑定冲突，保留文字设定：' + label,
                                                'asset_reference_binding_conflict')
                    continue
                records.append((group['assetType'], node, set(context_ids), set(cut_ids), label))
    id_tags, tag_ids, tag_types = {}, {}, {}
    for category, node, _, _, _ in records:
        id_tags.setdefault(node['assetId'], set()).add(node['referenceTag'])
        tag_ids.setdefault(node['referenceTag'], set()).add(node['assetId'])
        tag_types.setdefault(node['referenceTag'], set()).add(category)
    by_context = {}
    for cid, context in context_by_id.items():
        relevant_cuts = requested.intersection(context.get('cut_ids', []))
        if not relevant_cuts:
            continue
        eligible = {}
        for category, node, context_ids, cut_ids, label in records:
            if ((context_ids and cid not in context_ids) or (cut_ids and not relevant_cuts.intersection(cut_ids))):
                continue
            active_cuts = relevant_cuts.intersection(cut_ids) if cut_ids else relevant_cuts
            tag = node['referenceTag']
            if len(id_tags[node['assetId']]) != 1 or len(tag_ids[tag]) != 1 or len(tag_types[tag]) != 1:
                quality.creative_difference('资产标识、引用名或类别存在冲突，保留导演引用：' + label,
                                            'asset_reference_binding_conflict')
                continue
            references = context.get('references')
            existing = [reference for reference in references if isinstance(reference, dict) and reference.get('tag') == tag] if isinstance(references, list) else []
            if any(reference.get('category') != category for reference in existing):
                quality.creative_difference('美术引用类别与导演已绑定引用不同，保留导演原文：' + tag,
                                            'asset_reference_binding_conflict')
                continue
            if tag in eligible:
                eligible[tag][2].update(active_cuts)
            else:
                eligible[tag] = (category, node, set(active_cuts))
        by_context[cid] = eligible
    return by_context


def mapped_reference_assets(brief, deliveries, shot_ids):
    """Return only actual art identities mapped to the requested source shots."""
    mapped = {}
    for eligible in eligible_asset_references(brief, deliveries, shot_ids).values():
        for tag, (category, node, active_cuts) in eligible.items():
            key = (node['assetId'], tag, category)
            if key not in mapped:
                mapped[key] = {'asset_id': node['assetId'], 'name': node['title'],
                               'reference_tag': tag, 'asset_type': category, 'shot_ids': []}
            ids = set(mapped[key]['shot_ids']) | active_cuts
            mapped[key]['shot_ids'] = [sid for sid in shot_ids if sid in ids]
    return list(mapped.values())


def bind_asset_references(brief, deliveries, shot_ids):
    """Supplement a copy using proven art sources, without topic/name guessing."""
    bound = deepcopy(brief)
    eligible_by_context = eligible_asset_references(brief, deliveries, shot_ids)
    for context in (bound.get('prompt_template') or {}).get('contexts') or []:
        if not isinstance(context, dict):
            continue
        eligible = eligible_by_context.get(context.get('context_id'), {})
        references = context.get('references')
        if not isinstance(references, list):
            # The role contract will report this structural error during render.
            continue
        for tag, (category, node, _) in eligible.items():
            existing = [reference for reference in references if isinstance(reference, dict) and reference.get('tag') == tag]
            if existing:
                continue
            empty = [reference for reference in references if isinstance(reference, dict)
                     and reference.get('category') == category and reference.get('tag', '') == '']
            same_category = [value for value in eligible.values() if value[0] == category]
            if len(empty) == 1 and len(same_category) == 1:
                empty[0]['tag'] = tag
            else:
                references.append({'category': category, 'tag': tag, 'description': node['title']})
    return bound


def same_root_art_task_ids(conn, root_id, project, source_record):
    ids = []
    for row in conn.execute('SELECT DISTINCT t.* FROM tasks t JOIN task_links l ON t.id=l.child_id '
                            "WHERE l.parent_id=? AND t.assignee='production-designer' AND t.status='done' ORDER BY t.id",
                            (root_id,)):
        if row['project_id'] not in (None, '', project):
            continue
        parents = {item['parent_id'] for item in conn.execute('SELECT parent_id FROM task_links WHERE child_id=?', (row['id'],))}
        if parents == {root_id}:
            source_record(row, project)
            ids.append(row['id'])
    return ids


def art_deliveries(conn, metadata, project, source_record):
    deliveries = []
    for tid in metadata.get('art_task_ids', []):
        row = conn.execute('SELECT * FROM tasks WHERE id=?', (tid,)).fetchone()
        if row is None or row['assignee'] != 'production-designer':
            raise ValueError('美术引用来源任务不存在或岗位不符：' + tid)
        parents = {item['parent_id'] for item in conn.execute('SELECT parent_id FROM task_links WHERE child_id=?', (tid,))}
        if parents != {metadata['root_task_id']}:
            raise ValueError('美术引用来源不属于当前唯一导演根卡：' + tid)
        delivery = source_record(row, project)
        if delivery.get('root_task_id') not in (None, '', metadata['root_task_id']):
            raise ValueError('美术结果明确引用其他导演根卡：' + tid)
        if delivery.get('task_id') not in (None, '', tid):
            raise ValueError('美术结果任务身份不符：' + tid)
        deliveries.append((tid, delivery))
    return deliveries

def from_sources(conn, metadata, project, source_record, seconds, shot_ids):
    root = conn.execute('SELECT * FROM tasks WHERE id=?', (metadata['root_task_id'],)).fetchone()
    brief = source_record(root, project)['brief']
    handoffs = {}
    for tid in metadata['parent_task_ids']:
        row = conn.execute('SELECT * FROM tasks WHERE id=?', (tid,)).fetchone()
        handoffs[row['assignee']] = source_record(row, project)
    brief = bind_asset_references(brief, art_deliveries(conn, metadata, project, source_record), shot_ids)
    return render(brief, handoffs['gaffer'], handoffs['cinematographer'], shot_ids, seconds)


def timed_from_sources(conn, metadata, project, source_record):
    root = conn.execute('SELECT * FROM tasks WHERE id=?', (metadata['root_task_id'],)).fetchone()
    brief = source_record(root, project)['brief']
    handoffs = {}
    for tid in metadata['parent_task_ids']:
        row = conn.execute('SELECT * FROM tasks WHERE id=?', (tid,)).fetchone()
        handoffs[row['assignee']] = source_record(row, project)
    return dp_timing.resolve(brief, handoffs['gaffer'], handoffs['cinematographer'])
