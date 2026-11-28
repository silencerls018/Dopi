"""Asset contracts and bounded source selectors; no model or live database writes."""
import ast
from copy import deepcopy
import importlib.util
import json
import os
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('crew_assets_test', Path(__file__).with_name('crew_assets.py'))
assets = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assets)


def sample():
    names = ['东京湾干裂海床｜全景', '武装市民（车队护送）', '难民·棱柱贴额']
    return {'schema': 'production-design-canvas/v1', 'asset_groups': [{
        'name': '人物与场景', 'groupKey': 'art:scene:tokyo', 'assetType': 'scene',
        'parentGroup': {'key': 'art:scene', 'name': '场次｜东京湾'},
        'nodes': [{'assetId': 'asset-' + str(index), 'referenceTag': '@' + name, 'title': name, 'prompt': '完整创作正文：' + name}
                  for index, name in enumerate(names)],
    }]}


class AssetTest(unittest.TestCase):
    def test_real_names_preserved_in_payload_task_and_draft_envelopes(self):
        original = sample()
        before = deepcopy(original)
        for raw in (original, json.dumps(original), {'id': 't_art', 'result': json.dumps(original)}, {'result': original, 'metadata': {}}):
            self.assertEqual(assets.validate_asset_delivery(raw), original)
        self.assertEqual(original, before)

    def test_missing_prompt_and_non_object_node_identify_exact_field(self):
        value = sample(); value['asset_groups'][0]['nodes'][1]['prompt'] = ''
        with self.assertRaisesRegex(ValueError, r'asset_groups\[0\]\.nodes\[1\]\.prompt'):
            assets.validate_asset_delivery(value)
        value['asset_groups'][0]['nodes'][1] = '不是节点'
        with self.assertRaisesRegex(ValueError, r'asset_groups\[0\]\.nodes\[1\]'):
            assets.validate_asset_delivery(value)

    def test_reference_identity_and_duplicates_do_not_silently_drop_nodes(self):
        for field, bad in (('referenceTag', '@另一资产'), ('referenceTag', '@资产 空白'), ('assetId', 'asset-0')):
            value = sample(); value['asset_groups'][0]['nodes'][1][field] = bad
            with self.assertRaisesRegex(ValueError, r'nodes\[1\]\.' + field):
                assets.validate_asset_delivery(value)

    def test_invalid_group_type_empty_group_and_schema_are_blocking(self):
        for path, mutate in (
            (r'asset_groups\[0\]\.assetType', lambda value: value['asset_groups'][0].update(assetType='video')),
            (r'asset_groups\[0\]\.nodes', lambda value: value['asset_groups'][0].update(nodes=[])),
            (r'schema', lambda value: value.update(schema='unsupported')),
        ):
            value = sample(); mutate(value)
            with self.assertRaisesRegex(ValueError, path):
                assets.validate_asset_delivery(value)

    def test_legacy_group_parent_inference_and_v2_completion(self):
        value = sample(); del value['asset_groups'][0]['parentGroup']
        self.assertEqual(assets.validate_asset_delivery(value)['asset_groups'][0]['parentGroup'], {'key': 'art', 'name': '场次 art'})
        value.update(schema='production-design-handoff/v2', status='pending')
        with self.assertRaisesRegex(ValueError, 'status'):
            assets.validate_asset_delivery(value)
        value['status'] = 'complete'
        self.assertEqual(len(assets.validate_asset_delivery(value)['asset_groups'][0]['nodes']), 3)

    def test_original_44_node_audit_fixture_is_valid_without_any_rename(self):
        fixture = os.environ.get('OXLYC_ASSET_AUDIT_FIXTURE')
        if not fixture:
            self.skipTest('optional local audit fixture')
        original = json.loads(Path(fixture).read_text(encoding='utf-8'))
        result = assets.validate_asset_delivery(original)
        self.assertEqual(len(result['asset_groups']), 20)
        self.assertEqual(sum(len(group['nodes']) for group in result['asset_groups']), 44)
        original_names = [(node['title'], node['referenceTag']) for group in original['asset_groups'] for node in group['nodes']]
        result_names = [(node['title'], node['referenceTag']) for group in result['asset_groups'] for node in group['nodes']]
        self.assertEqual(result_names, original_names)


class SourceSectionTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Import just the pure selector to avoid loading/registering Hermes tools.
        tree = ast.parse(Path(__file__).with_name('__init__.py').read_text(encoding='utf-8'))
        function = next(node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == '_delivery_sections')
        namespace = {}
        exec(compile(ast.Module(body=[function], type_ignores=[]), '<delivery-sections>', 'exec'), namespace)
        cls.sections = staticmethod(namespace['_delivery_sections'])

    def test_context_reference_and_cut_are_actual_selectors_with_draft_prefix(self):
        reference = {'tag': '@东京湾｜全景', 'description': '完整海床设定'}
        context = {'context_id': 'day03', 'references': [reference], 'environment': {'air_weather': '干燥强光'}}
        value = {'schema': 'director-plan/v1', 'brief': {'prompt_template': {'contexts': [context]}, 'cut_plan': [{'cut_id': 'CUT-01', 'action': '原动作'}]}}
        sections = self.sections(value)
        self.assertEqual(sections['/brief'], value['brief'])
        self.assertEqual(sections['/brief/prompt_template/contexts/0'], context)
        self.assertEqual(sections['/brief/prompt_template/contexts/0/references/0'], reference)
        self.assertEqual(sections['/brief/prompt_template/contexts/0/references/0/description'], reference['description'])
        self.assertEqual(sections['/brief/cut_plan/0'], value['brief']['cut_plan'][0])
        draft_sections = self.sections({'result': value, 'metadata': {'keep': True}})
        self.assertEqual(draft_sections['/result/brief/prompt_template/contexts/0'], context)
        self.assertEqual(draft_sections['/metadata'], {'keep': True})

    def test_asset_node_selector_and_json_pointer_escaping(self):
        value = sample()
        value['asset_groups'][0]['nodes'][0]['params'] = {'key/with~separator': '保留值'}
        sections = self.sections(value)
        self.assertEqual(sections['/asset_groups/0/nodes/0/params/key~1with~0separator'], '保留值')
        self.assertEqual(sections['/asset_groups/0/nodes/1/prompt'], value['asset_groups'][0]['nodes'][1]['prompt'])


if __name__ == '__main__':
    unittest.main()
