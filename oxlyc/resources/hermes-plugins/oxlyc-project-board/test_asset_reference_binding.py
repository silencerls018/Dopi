"""Explicit same-root art references; isolated DB, no model or runtime task."""
import copy
import importlib.util
import json
from pathlib import Path
import sqlite3
import subprocess
from types import SimpleNamespace
import unittest
from unittest.mock import patch

HERE = Path(__file__).parent


def sibling(name):
    spec = importlib.util.spec_from_file_location('asset_binding_' + name, HERE / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


final = sibling('crew_final')
assembly = final.program_assembly
assets = assembly.assets
quality = final.quality
checkpoint = sibling('crew_checkpoint')


def art_delivery(**bindings):
    return {'schema': 'production-design-canvas/v1', 'asset_groups': [{
        'name': '场景｜门口', 'groupKey': 'test:scene:door', 'assetType': 'scene',
        'parentGroup': {'key': 'test:door', 'name': '门口'},
        'nodes': [{'assetId': 'door_scene', 'title': '门口场景', 'referenceTag': '@门口场景',
                   'prompt': '傍晚屋内门边，门外道路。', 'params': {'aspect_ratio': '16:9'}}],
        **bindings,
    }]}


def source_fixture():
    value = json.loads((HERE / 'test_dp_timing_fixture.json').read_text(encoding='utf-8'))
    value['brief'].update(brief_id='t_root', brief_hash='brief-v1:t_root')
    value['brief']['prompt_template']['contexts'][0]['references'][0]['tag'] = ''
    for key, tid in [('acting', 't_actor'), ('dp', 't_camera')]:
        value[key].update(task_id=tid, root_task_id='t_root', brief_id='t_root', brief_hash='brief-v1:t_root')
    value['dp']['performance_source_task_id'] = 't_actor'
    return value


class AssetReferenceBindingTest(unittest.TestCase):
    def setUp(self):
        self.value = source_fixture()
        self.brief = self.value['brief']
        self.cid = self.brief['prompt_template']['contexts'][0]['context_id']
        self.cut = self.brief['cut_plan'][0]['cut_id']
        self.conn = sqlite3.connect(':memory:')
        self.addCleanup(self.conn.close)
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript('''
            CREATE TABLE tasks(id TEXT PRIMARY KEY, status TEXT, current_run_id INTEGER,
                               project_id TEXT, result TEXT, assignee TEXT, body TEXT);
            CREATE TABLE task_links(parent_id TEXT, child_id TEXT);
        ''')
        marker = '\ncreative_workflow: director-acting-dp/v1\ntiming_owner: dp-final-timing/v1\ntask_kind: video_prompt'
        rows = [
            ('t_root', 'done', {'schema': 'director-plan/v1', 'brief': self.brief}, 'film-director', 'stage: root_orchestration'),
            ('t_actor', 'done', self.value['acting'], 'gaffer', 'stage: department_handoff'),
            ('t_camera', 'done', self.value['dp'], 'cinematographer', 'stage: department_handoff'),
            ('t_final', 'running', {}, 'oxlyc-program-assembly', 'stage: final_synthesis'),
        ]
        for tid, status, result, role, body in rows:
            self.conn.execute('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)',
                              (tid, status, 1, 'project-test', json.dumps(result, ensure_ascii=False), role, body + marker))
        self.conn.executemany('INSERT INTO task_links VALUES(?,?)', [
            ('t_root', 't_actor'), ('t_root', 't_camera'), ('t_actor', 't_camera'),
            ('t_actor', 't_final'), ('t_camera', 't_final')])
        self.ctx = {'task_id': 't_final', 'project': 'project-test'}
        self.task = dict(self.conn.execute("SELECT * FROM tasks WHERE id='t_final'").fetchone())

    def add_art(self, payload, tid='t_art', status='done', root='t_root', project='project-test'):
        self.conn.execute('INSERT INTO tasks VALUES(?,?,?,?,?,?,?)',
                          (tid, status, 1, project, json.dumps(payload, ensure_ascii=False), 'production-designer', 'stage: department_handoff'))
        self.conn.execute('INSERT INTO task_links VALUES(?,?)', (root, tid))

    def store_brief(self):
        self.conn.execute("UPDATE tasks SET result=? WHERE id='t_root'",
                          (json.dumps({'schema': 'director-plan/v1', 'brief': self.brief}, ensure_ascii=False),))

    def add_old_allowlist(self, **fields):
        self.brief['asset_reference_manifest'] = {'schema': 'asset-reference-manifest/v1', 'assets': [{
            'asset_id': 'old_scene', 'name': '旧场景', 'reference_tag': '@旧场景',
            'asset_type': 'scene', 'shot_ids': [self.cut], **fields,
        }]}
        self.store_brief()

    def add_actor_allowlist(self, shot_ids=None):
        self.brief['asset_reference_manifest']['assets'].append({
            'asset_id': 'existing_actor', 'name': '男子', 'reference_tag': '@男子',
            'asset_type': 'character', 'shot_ids': shot_ids or [self.cut],
        })
        self.store_brief()

    def require_local_gate(self):
        config = HERE / 'crew-gate-runtime.json'
        if not config.is_file() or not (HERE / 'crew-gate.cjs').is_file():
            self.skipTest('local built gate unavailable')
        executable = json.loads(config.read_text(encoding='utf-8')).get('nodeExecutable')
        if not isinstance(executable, str) or not Path(executable).is_file():
            self.skipTest('configured local node unavailable')

    def test_normalization_retains_group_and_node_bindings_and_rejects_bad_shapes(self):
        payload = art_delivery(source_context_ids=[self.cid], source_cut_ids=[self.cut])
        payload['asset_groups'][0]['nodes'][0]['source_cut_ids'] = []
        original = copy.deepcopy(payload)
        normalized = assets.validate_asset_delivery(payload)['asset_groups'][0]
        self.assertEqual(normalized['source_context_ids'], [self.cid])
        self.assertEqual(normalized['source_cut_ids'], [self.cut])
        self.assertEqual(normalized['nodes'][0]['source_cut_ids'], [])
        self.assertEqual(payload, original)
        for value in ('cut_01', [''], [' cut_01'], [self.cut, self.cut], [1], [{}]):
            invalid = art_delivery(source_cut_ids=value)
            with self.subTest(value=value), self.assertRaisesRegex(ValueError, 'source_cut_ids'):
                assets.validate_asset_delivery(invalid)

    def test_explicit_mapping_fills_only_empty_tag_and_keeps_director_prose(self):
        original = copy.deepcopy(self.brief)
        with quality.soft_validation() as warnings:
            bound = assembly.bind_asset_references(self.brief, [('t_art', art_delivery(source_context_ids=[self.cid]))], [self.cut])
        before = original['prompt_template']['contexts'][0]
        after = bound['prompt_template']['contexts'][0]
        expected = copy.deepcopy(before)
        expected['references'][0]['tag'] = '@门口场景'
        self.assertEqual(after, expected)
        self.assertEqual(self.brief, original)
        self.assertEqual(warnings, [])

    def test_node_cut_binding_overrides_group_cut_without_broadening_to_all_context_cuts(self):
        brief = copy.deepcopy(self.brief)
        brief['prompt_template']['contexts'][0]['cut_ids'].append('cut_02')
        payload = art_delivery(source_context_ids=[self.cid], source_cut_ids=[self.cut])
        payload['asset_groups'][0]['nodes'][0]['source_cut_ids'] = ['cut_02']
        with quality.soft_validation():
            first = assembly.bind_asset_references(brief, [('t_art', payload)], [self.cut])
            second = assembly.bind_asset_references(brief, [('t_art', payload)], ['cut_02'])
        self.assertEqual(first['prompt_template']['contexts'][0]['references'][0]['tag'], '')
        self.assertEqual(second['prompt_template']['contexts'][0]['references'][0]['tag'], '@门口场景')

    def test_no_mapping_unknown_ids_and_conflicting_ids_warn_without_guessing_or_mutation(self):
        original = copy.deepcopy(self.brief)
        unbound = art_delivery()
        unbound['asset_groups'][0]['groupKey'] = 'day3:scene:Tokyo'
        unknown = art_delivery(source_context_ids=['unknown-context'])
        conflict = art_delivery(source_context_ids=[self.cid])
        conflict['asset_groups'][0]['nodes'][0].update(assetId='different-id')
        valid = art_delivery(source_context_ids=[self.cid])
        with quality.soft_validation() as warnings:
            bound = assembly.bind_asset_references(self.brief, [
                ('unbound', unbound), ('unknown', unknown), ('valid', valid), ('conflict', conflict)], [self.cut])
        self.assertEqual(bound, original)
        self.assertEqual(self.brief, original)
        self.assertEqual({item['code'] for item in warnings}, {
            'asset_reference_unbound', 'asset_reference_unknown_source', 'asset_reference_binding_conflict'})

    def test_context_cut_conflict_warns_and_existing_director_reference_stays_untouched(self):
        brief = copy.deepcopy(self.brief)
        other = copy.deepcopy(brief['prompt_template']['contexts'][0])
        other.update(context_id='other-context', cut_ids=['other-cut'])
        brief['prompt_template']['contexts'].append(other)
        payload = art_delivery(source_context_ids=[self.cid], source_cut_ids=['other-cut'])
        with quality.soft_validation() as warnings:
            bound = assembly.bind_asset_references(brief, [('t_art', payload)], [self.cut])
        self.assertEqual(bound, brief)
        self.assertEqual(warnings[0]['code'], 'asset_reference_binding_conflict')
        brief['prompt_template']['contexts'][0]['references'][0]['tag'] = '@导演已有场景'
        with quality.soft_validation():
            bound = assembly.bind_asset_references(brief, [('t_art', art_delivery(source_cut_ids=[self.cut]))], [self.cut])
        self.assertEqual(bound['prompt_template']['contexts'][0]['references'][0], brief['prompt_template']['contexts'][0]['references'][0])
        self.assertIn('@门口场景', [item['tag'] for item in bound['prompt_template']['contexts'][0]['references']])

    def test_done_same_root_art_is_extra_source_and_rendered_without_changing_root_or_role_parents(self):
        self.add_art(art_delivery(source_context_ids=[self.cid]))
        self.add_art(art_delivery(source_context_ids=[self.cid]), tid='pending-art', status='todo')
        self.add_art(art_delivery(source_context_ids=[self.cid]), tid='foreign-art', project='other-project')
        before = self.conn.execute("SELECT result FROM tasks WHERE id='t_root'").fetchone()[0]
        with quality.soft_validation():
            base, metadata = final.source_package(SimpleNamespace(checkpoint=checkpoint), self.conn, self.ctx, self.task)
            prompt = assembly.from_sources(self.conn, metadata, 'project-test', final.source_record, final.seconds, [self.cut])
        self.assertEqual(metadata['parent_task_ids'], ['t_actor', 't_camera'])
        self.assertEqual(metadata['art_task_ids'], ['t_art'])
        self.assertIn('@门口场景', prompt)
        self.assertIn(self.brief['prompt_template']['contexts'][0]['references'][0]['description'], prompt)
        self.assertEqual(self.conn.execute("SELECT result FROM tasks WHERE id='t_root'").fetchone()[0], before)
        self.assertEqual(base['shots'][0]['shot_id'], self.cut)

    def test_old_final_draft_accepts_new_optional_art_source_without_identity_failure(self):
        self.add_art(art_delivery(source_cut_ids=[self.cut]))
        workflow = SimpleNamespace(checkpoint=checkpoint)
        with quality.soft_validation():
            base, metadata = final.source_package(workflow, self.conn, self.ctx, self.task)
        metadata.pop('art_task_ids')
        draft = {'result': base, 'metadata': metadata}
        args = {'variant': final.quality.variant_key(base), 'shot_ids': [self.cut], 'assemble_from_handoffs': True}
        with patch.object(final, 'run_shared_prompt_unit_gate', return_value=[]):
            result = final.assemble(workflow, args, draft, self.ctx, self.task, self.conn)
        self.assertEqual(result['metadata']['art_task_ids'], ['t_art'])
        self.assertEqual(result['metadata']['parent_task_ids'], ['t_actor', 't_camera'])
        self.assertIn('@门口场景', result['result']['variants'][args['variant']][0]['prompt'])

    def test_unfinished_foreign_project_and_other_root_sources_are_still_hard_errors(self):
        payload = art_delivery(source_context_ids=[self.cid])
        self.add_art(payload, tid='pending-art', status='todo')
        self.add_art(payload, tid='foreign-art', project='other-project')
        self.add_art(payload, tid='other-root-art', root='another-root')
        for tid in ('pending-art', 'foreign-art', 'other-root-art'):
            with self.subTest(tid=tid), quality.soft_validation(), self.assertRaises(ValueError):
                assembly.art_deliveries(self.conn, {'root_task_id': 't_root', 'art_task_ids': [tid]},
                                        'project-test', final.source_record)

    def test_no_root_allowlist_stays_none_even_with_valid_mapped_art(self):
        self.add_art(art_delivery(source_cut_ids=[self.cut]))
        self.assertIsNone(final.root_reference_assets(self.conn, 't_root', 'project-test', [self.cut]))

    def test_allowlist_only_adds_explicit_unit_bindings_and_keeps_existing_root_identity(self):
        self.add_old_allowlist()
        self.brief['prompt_template']['contexts'][0]['cut_ids'].append('cut_02')
        second_cut = copy.deepcopy(self.brief['cut_plan'][0])
        second_cut['cut_id'] = 'cut_02'
        self.brief['cut_plan'].append(second_cut)
        self.store_brief()
        payload = art_delivery(source_cut_ids=[self.cut])
        later = copy.deepcopy(payload['asset_groups'][0]['nodes'][0])
        later.update(assetId='later_scene', title='后镜场景', referenceTag='@后镜场景', source_cut_ids=['cut_02'])
        payload['asset_groups'][0]['nodes'].append(later)
        self.add_art(payload)
        self.add_art(art_delivery(), tid='unbound-art')
        self.add_art(art_delivery(source_cut_ids=['unknown-cut']), tid='unknown-art')
        self.add_art(art_delivery(source_cut_ids=[self.cut]), tid='pending-art', status='todo')
        self.add_art(art_delivery(source_cut_ids=[self.cut]), tid='foreign-art', project='other-project')
        with quality.soft_validation() as warnings:
            scoped = final.root_reference_assets(self.conn, 't_root', 'project-test', [self.cut])
            complete = final.root_reference_assets(self.conn, 't_root', 'project-test')
        self.assertEqual(scoped, [self.brief['asset_reference_manifest']['assets'][0], {
            'asset_id': 'door_scene', 'name': '门口场景', 'reference_tag': '@门口场景',
            'asset_type': 'scene', 'shot_ids': [self.cut]}])
        self.assertEqual({a['reference_tag']: a['shot_ids'] for a in complete}, {
            '@旧场景': [self.cut], '@门口场景': [self.cut], '@后镜场景': ['cut_02']})
        self.assertEqual({w['code'] for w in warnings}, {'asset_reference_unbound', 'asset_reference_unknown_source'})
        self.assertEqual(self.brief['asset_reference_manifest']['assets'][0]['shot_ids'], [self.cut])

    def test_root_allowlist_conflicting_identity_is_not_expanded_or_rewritten(self):
        self.add_art(art_delivery(source_cut_ids=[self.cut]))
        for fields in ({'asset_id': 'door_scene'},
                       {'reference_tag': '@门口场景', 'name': '门口场景'},
                       {'asset_id': 'door_scene', 'reference_tag': '@门口场景', 'name': '门口场景', 'asset_type': 'prop'}):
            with self.subTest(fields=fields):
                self.add_old_allowlist(**fields)
                original = copy.deepcopy(self.brief['asset_reference_manifest']['assets'])
                with quality.soft_validation() as warnings:
                    combined = final.root_reference_assets(self.conn, 't_root', 'project-test', [self.cut])
                self.assertEqual(combined, original)
                self.assertEqual({w['code'] for w in warnings}, {'asset_reference_binding_conflict'})

    def test_local_gate_accepts_new_mapped_art_with_old_root_without_unknown_tag(self):
        self.require_local_gate()
        self.add_old_allowlist()
        self.add_actor_allowlist()
        self.add_art(art_delivery(source_context_ids=[self.cid]))
        workflow = SimpleNamespace(checkpoint=checkpoint)
        real_run = subprocess.run
        checked = []
        def capture(*args, **kwargs):
            result = real_run(*args, **kwargs)
            checked.append((json.loads(kwargs['input']), json.loads(result.stdout)))
            return result
        with patch('subprocess.run', side_effect=capture):
            draft = final.assemble(workflow, {'variant': '30s', 'shot_ids': [self.cut], 'assemble_from_handoffs': True},
                                   {'result': {}, 'metadata': {}}, self.ctx, self.task, self.conn)
        payload, response = checked[0]
        self.assertEqual({a['reference_tag'] for a in payload['referenceAssets']}, {'@旧场景', '@男子', '@门口场景'})
        self.assertNotIn('video_unit_reference_unknown', {i['code'] for i in response['issues']})
        warnings = draft['metadata']['delivery_warnings']
        self.assertEqual({w['code'] for w in warnings}, {
            'video_unit_asset_reference_missing', 'duration_target_difference', 'creative_style'})
        self.assertTrue(any('一镜或多镜' in w['message'] for w in warnings if w['code'] == 'creative_style'))
        self.assertTrue(all(w.get('autoRework') is not True for w in warnings))
        self.assertIn('@门口场景', draft['result']['variants']['30s'][0]['prompt'])
        with quality.soft_validation():
            self.assertTrue(final.draft_ready_for_empty_complete(draft,
                final.root_reference_assets(self.conn, 't_root', 'project-test')))

    def test_local_gate_keeps_unknown_inactive_and_invalid_manifest_hard(self):
        self.require_local_gate()
        self.add_old_allowlist()
        self.add_actor_allowlist()
        self.add_art(art_delivery(source_cut_ids=[self.cut]))
        with quality.soft_validation():
            base, metadata = final.source_package(SimpleNamespace(checkpoint=checkpoint), self.conn, self.ctx, self.task)
            prompt = assembly.from_sources(self.conn, metadata, 'project-test', final.source_record, final.seconds, [self.cut])
            allowed = final.root_reference_assets(self.conn, 't_root', 'project-test')
        duration = base['shots'][0]['duration_seconds']
        unknown = prompt.replace('@门口场景', '@未授权素材')
        with self.assertRaisesRegex(ValueError, 'video_unit_reference_unknown'):
            final.run_shared_prompt_unit_gate(unknown, duration, [self.cut], [], allowed, structured_timing=True)
        inactive = copy.deepcopy(allowed)
        inactive[-1]['shot_ids'] = ['different-shot']
        with self.assertRaisesRegex(ValueError, 'video_unit_reference_inactive'):
            final.run_shared_prompt_unit_gate(prompt, duration, [self.cut], [], inactive, structured_timing=True)
        invalid = copy.deepcopy(allowed)
        invalid[0].pop('shot_ids')
        with self.assertRaisesRegex(ValueError, 'video_reference_manifest'):
            final.run_shared_prompt_unit_gate(prompt, duration, [self.cut], [], invalid, structured_timing=True)

    def test_local_gate_missing_scene_and_asset_coverage_are_advisory(self):
        self.require_local_gate()
        self.add_old_allowlist()
        self.add_actor_allowlist()
        with quality.soft_validation():
            base, metadata = final.source_package(SimpleNamespace(checkpoint=checkpoint), self.conn, self.ctx, self.task)
            prompt = assembly.from_sources(self.conn, metadata, 'project-test', final.source_record, final.seconds, [self.cut])
        warnings = final.run_shared_prompt_unit_gate(prompt, base['shots'][0]['duration_seconds'], [self.cut], [],
            self.brief['asset_reference_manifest']['assets'], structured_timing=True)
        self.assertEqual({w['code'] for w in warnings}, {
            'video_unit_scene_reference_missing', 'video_unit_asset_reference_missing'})

    def test_local_gate_complete_allowlist_does_not_require_other_unit_art(self):
        self.require_local_gate()
        self.add_old_allowlist()
        self.add_actor_allowlist([self.cut, 'cut_02'])
        self.add_art(art_delivery(source_cut_ids=[self.cut]))
        with quality.soft_validation():
            base, metadata = final.source_package(SimpleNamespace(checkpoint=checkpoint), self.conn, self.ctx, self.task)
            first = assembly.from_sources(self.conn, metadata, 'project-test', final.source_record, final.seconds, [self.cut])
        self.brief['prompt_template']['contexts'][0]['cut_ids'].append('cut_02')
        second_cut = copy.deepcopy(self.brief['cut_plan'][0])
        second_cut['cut_id'] = 'cut_02'
        self.brief['cut_plan'].append(second_cut)
        self.store_brief()
        later = art_delivery(source_cut_ids=['cut_02'])
        later['asset_groups'][0]['nodes'][0].update(assetId='later_scene', title='后镜场景', referenceTag='@后镜场景')
        self.add_art(later, tid='later-art')
        duration = base['shots'][0]['duration_seconds']
        with quality.soft_validation():
            allowed = final.root_reference_assets(self.conn, 't_root', 'project-test')
        second = first.replace('@门口场景', '@后镜场景')
        draft = {'result': {'schema': 'final-video-prompts/v3', 'target_duration_seconds': 30,
            'shots': [{'shot_id': self.cut, 'duration_seconds': duration}, {'shot_id': 'cut_02', 'duration_seconds': duration}],
            'variants': {'30s': [
                {'shot_ids': [self.cut], 'duration_seconds': duration, 'prompt': first, 'audible_speakers': ['男子']},
                {'shot_ids': ['cut_02'], 'duration_seconds': duration, 'prompt': second, 'audible_speakers': ['男子']},
            ]}}, 'metadata': {'handoff_schemas': ['performance-handoff/v2']}}
        self.assertTrue(final.draft_ready_for_empty_complete(draft, allowed))
        with self.assertRaisesRegex(ValueError, 'video_unit_reference_inactive'):
            final.run_shared_prompt_unit_gate(second, duration, [self.cut], ['男子'], allowed, structured_timing=True)


if __name__ == '__main__':
    unittest.main()
