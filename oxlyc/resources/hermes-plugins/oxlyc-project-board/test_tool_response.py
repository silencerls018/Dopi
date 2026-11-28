"""Broken save wrappers, real truncation and isolation; no network."""
import copy
import json
from types import SimpleNamespace
import unittest
from unittest.mock import patch
import test_workflow as fixtures

workflow = fixtures.workflow
codec = workflow.tool_response


def envelope(args, tail='}]}', reverse=False):
    members = {'arguments': args, 'name': 'kanban_save_draft'} if reverse else {'name': 'kanban_save_draft', 'arguments': args}
    correct = json.dumps({'calls': [members]}, ensure_ascii=False)
    return correct[:-3] + tail


def response(raw, reason='length'):
    return {'id': 'original-response', 'choices': [{'finish_reason': reason, 'message': {'content': None,
        'tool_calls': [{'id': 'original-call', 'type': 'function', 'function': {'name': 'tool_call', 'arguments': raw}}]}}]}


class EnvelopeTests(unittest.TestCase):
    def setUp(self):
        self.args = {'draft_version': '', 'changes': [{'path': '/result/brief', 'value': {
            'story_intent': '完整对白："别走。"，保留 [] {} \\ 与换行\n。' * 200, 'total_duration': 125}}]}

    def test_only_outer_closers_change_in_both_incident_shapes_and_member_orders(self):
        for tail in (']}', '}}}'):
            for reverse in (False, True):
                raw = envelope(self.args, tail, reverse)
                with self.assertRaises(ValueError):
                    json.loads(raw)
                fixed = codec.repair_save_envelope(raw)
                self.assertIsNotNone(fixed)
                self.assertEqual(json.loads(fixed)['calls'][0]['arguments'], self.args)
                self.assertTrue(fixed.startswith(raw[:-len(tail)]), 'Inner argument bytes changed')

    def test_never_guess_missing_content_values_or_other_tool_envelopes(self):
        raw = envelope(self.args, ']}')
        for bad in (raw.replace('kanban_save_draft', 'kanban_complete'),
                    raw.replace('kanban_save_draft', 'terminal'), raw + ',{}', raw + ' prose',
                    raw.replace('"draft_version": ""', '"draft_version": "", "draft_version": "other"'),
                    raw.replace('125', 'NaN'), raw.replace('125', ''), raw[:-30],
                    raw.replace('"total_duration":', '"total_duration";'),
                    envelope({**self.args, 'board': 'other'}, ']}'),
                    '{"calls":[{"name":"kanban_save_draft","arguments":{"changes":[',
                    envelope(self.args)[:-2] + ',{"name":"kanban_save_draft","arguments":{}}]}'):
            self.assertIsNone(codec.repair_save_envelope(bad))

    def test_repairs_a_copy_only_when_enabled_and_preserves_identity_and_usage(self):
        raw = response(envelope(self.args, '}}}'))
        raw['usage'] = {'prompt_tokens': 300, 'completion_tokens': 8000}
        original = copy.deepcopy(raw)
        self.assertIs(codec.normalize(raw)[0], raw)
        fixed, diag = codec.normalize(raw, True)
        self.assertEqual(raw, original)
        self.assertEqual(fixed['usage'], original['usage'])
        self.assertEqual(fixed['id'], original['id'])
        self.assertEqual(fixed['choices'][0]['finish_reason'], 'tool_calls')
        self.assertEqual(fixed['choices'][0]['message']['tool_calls'][0]['id'], 'original-call')
        self.assertEqual(diag['tool_arguments_status'], 'save_envelope_repaired')
        for other in (response(envelope(self.args, ']}'), 'content_filter'), {'output': []},
                      {**raw, '_overflow_terminal': True},
                      {**raw, 'choices': raw['choices'] * 2}):
            self.assertIs(codec.normalize(other, True)[0], other)

    def test_single_other_tool_in_the_same_response_prevents_partial_batch_repair(self):
        raw = response(envelope(self.args, ']}'))
        raw['choices'][0]['message']['tool_calls'].append({'function': {'name': 'kanban_complete', 'arguments': '{}'}})
        normalized, diagnostic = codec.normalize(raw, True)
        self.assertIs(normalized, raw)
        self.assertEqual(diagnostic['tool_arguments_status'], 'invalid_or_incomplete')

    def test_flat_prompt_save_keeps_inner_bytes_and_never_repairs_internal_json(self):
        args = {'draft_version': '', 'variant': '15s', 'shot_ids': ['CUT_1'], 'prompt': '完整正文 " \\ [] {}\n'}
        raw = envelope(args, ']}').replace('kanban_save_draft', 'kanban_save_prompt_unit')
        fixed = codec.repair_save_envelope(raw)
        self.assertEqual(json.loads(fixed)['calls'][0]['arguments'], args)
        self.assertTrue(fixed.startswith(raw[:-2]))
        for bad in [raw.replace('"variant":', '"variant";'), raw.replace('"shot_ids":', '"shot_ids":[], "shot_ids":'),
                    raw.replace('"prompt":', '"metadata":{}, "prompt":'), raw[:-10],
                    raw.replace('kanban_save_prompt_unit', 'kanban_complete')]:
            self.assertIsNone(codec.repair_save_envelope(bad))
        # The latest failure was INSIDE the changes array, not an outer closer.
        internal = '{"calls":[{"name":"kanban_save_draft","arguments":{"draft_version":"","changes":[{"path":"/result/generation_plan","value":{"schema":"performance-unit-plan/v1","variants":{}}}}, {"path":"/result/variants","value":{"15s":[],"30s":[]}}]}}]}'
        self.assertIsNone(codec.repair_save_envelope(internal))


    def test_repairs_shot_ids_string_and_missing_name_incidents(self):
        args = {'draft_version': '', 'variant': '15s', 'shot_ids': 'CUT_1', 'prompt': '正文 " \\ [] {}\n'}
        raw = json.dumps({'calls': [{'name': 'kanban_save_prompt_unit', 'arguments': args}]}, ensure_ascii=False)
        fixed = codec.repair_save_envelope(raw)
        self.assertEqual(json.loads(fixed)['calls'][0]['arguments']['shot_ids'], ['CUT_1'])
        self.assertEqual(json.loads(fixed)['calls'][0]['arguments']['prompt'], args['prompt'])
        # Name after a premature call closer (real Unrepairable shape).
        args_list = {'draft_version': '', 'variant': '15s', 'shot_ids': ['CUT_1'], 'prompt': '完整正文'}
        args_raw = json.dumps(args_list, ensure_ascii=False)
        broken = '{"calls": [{"arguments": ' + args_raw + '}, "name": "kanban_save_prompt_unit"}'
        fixed = codec.repair_save_envelope(broken)
        self.assertIsNotNone(fixed)
        self.assertEqual(json.loads(fixed)['calls'][0]['name'], 'kanban_save_prompt_unit')
        self.assertEqual(json.loads(fixed)['calls'][0]['arguments']['prompt'], '完整正文')
        # The call list may also close before the misplaced name.
        outside_list = '{"calls": [{"arguments": ' + args_raw + '}], "name": "kanban_save_prompt_unit"}'
        fixed = codec.repair_save_envelope(outside_list)
        self.assertIsNotNone(fixed)
        self.assertEqual(json.loads(fixed)['calls'][0]['arguments']['prompt'], '完整正文')
        # Missing name inferred from prompt-unit shape.
        missing = '{"calls":[{"arguments":' + args_raw + '}]}'
        fixed = codec.repair_save_envelope(missing)
        self.assertEqual(json.loads(fixed)['calls'][0]['name'], 'kanban_save_prompt_unit')
        # Long envelopes beyond the old 26k limit still repair closers only.
        long_prompt = '镜位压强 ' * 12000
        long_args = {'draft_version': '', 'variant': '30s', 'shot_ids': ['CUT_1', 'CUT_2'], 'prompt': long_prompt}
        long_raw = envelope(long_args, '}}}').replace('kanban_save_draft', 'kanban_save_prompt_unit')
        self.assertGreater(len(long_raw), 26000)
        fixed = codec.repair_save_envelope(long_raw)
        self.assertEqual(json.loads(fixed)['calls'][0]['arguments']['prompt'], long_prompt)


class ResponseBoundaryTests(unittest.TestCase):
    setUp = fixtures.WorkflowTest.setUp

    def test_unknown_request_shape_is_not_repaired_or_retried(self):
        args = {'draft_version': '', 'changes': [{'path': '/result/note', 'value': 'complete'}]}
        raw = response(envelope(args, ']}'))
        for request in ({'tools': None}, {'tools': ()}, SimpleNamespace(tools=None)):
            with patch.object(workflow.checkpoint, 'prepare', side_effect=lambda req, *a, **kw: req), \
                 patch.object(workflow.checkpoint, 'budget_request', side_effect=lambda req, *a, **kw: req), \
                 patch.object(workflow, 'observe_model_progress'), \
                 patch.object(workflow.checkpoint, 'record_call'):
                calls = []
                def next_call(req):
                    calls.append(req)
                    return raw
                self.assertIs(workflow.execute_model(self.root, request, next_call, api_mode='chat_completions'), raw)
                self.assertEqual(len(calls), 1)
                self.assertIs(calls[0], request)

    def test_alternating_format_and_length_failures_cannot_evade_stop(self):
        with patch.object(workflow, 'park_worker') as parked:
            workflow.observe_model_progress(self.root, finish_reason='length')
            parked.assert_not_called()
            workflow.observe_model_progress(self.root, finish_reason='length', tool_arguments_status='invalid_or_incomplete')
            parked.assert_called_once()
            self.assertEqual(parked.call_args.kwargs['code'], 'delivery_runtime')
            self.assertIn('输出长度限制', parked.call_args.args[3])

    def test_unbound_response_is_untouched_and_truncated_arguments_report_length(self):
        raw = response('{"calls":[')
        with patch.dict('os.environ', {}, clear=True):
            self.assertIs(workflow.execute_model(self.root, {}, lambda _: raw), raw)
        with patch.object(workflow, 'park_worker') as parked:
            for _ in range(2):
                self.assertIs(workflow.execute_model(self.root, {}, lambda _: raw), raw)
            parked.assert_called_once()
            self.assertEqual(parked.call_args.kwargs['code'], 'delivery_runtime')
            self.assertIn('输出长度限制', parked.call_args.args[3])
        state = json.loads((self.directory / 'submission-attempts/t_worker-7.model-progress.json').read_text())
        self.assertEqual((state['format_failures'], state['length_failures']), (2, 2))

    def test_repaired_call_is_not_a_saved_draft_until_native_dispatch_and_logs_no_content(self):
        args = {'draft_version': '', 'changes': [{'path': '/result/note', 'value': 'private-creative-content'}]}
        raw = response(envelope(args, ']}'))
        request = {'tools': [{'function': {'name': n}} for n in ('kanban_show', 'kanban_complete', 'tool_call')]}
        catalog = ([{'function': {'name': n}} for n in ('kanban_save_draft', 'kanban_read_result')], {'kanban_save_draft', 'kanban_read_result'})
        with patch.object(workflow.checkpoint, 'kanban_catalog', return_value=catalog):
            fixed = workflow.execute_model(self.root, request, lambda _: raw, api_mode='chat_completions')
        self.assertEqual(fixed['choices'][0]['finish_reason'], 'tool_calls')
        self.assertFalse((self.directory / 'drafts').exists())
        state = json.loads((self.directory / 'submission-attempts/t_worker-7.model-progress.json').read_text())
        self.assertEqual(state['content_versions'], [])
        logs = (self.directory / 'logs/t_worker.model-calls.jsonl').read_text()
        self.assertNotIn('private-creative-content', logs)
        record = json.loads(logs)
        self.assertEqual((record['observed_finish_reason'], record['finish_reason']), ('length', 'tool_calls'))
        self.assertEqual(record['tool_arguments_status'], 'save_envelope_repaired')
