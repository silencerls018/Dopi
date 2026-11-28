"""No providers or production boards: exercise bounded local recovery."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('test_delivery_gate', Path(__file__).with_name('crew_gate.py'))
gate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(gate)


class DeliveryRepairTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.board = 'oxlyc-test'
        self.current = dict(id='t_test', current_run_id=1, started_at=100, status='running', body='stage: root_orchestration')
        environment = patch.dict(os.environ, HERMES_KANBAN_TASK='t_test', HERMES_KANBAN_RUN_ID='1')
        environment.start()
        self.addCleanup(environment.stop)
        parked = patch.object(gate, 'park_delivery_run', return_value=True)
        self.park = parked.start()
        self.addCleanup(parked.stop)
        gate.save_submission_draft(self.root, self.board, 't_test', {'brief': '保留剧情'}, {})

    def submit(self, *names):
        return gate.limit_delivery_repair(self.root, self.board, self.current,
            [dict(code='actor_blocking', path='brief.blocking_plan.' + name, message='缺少 ' + name) for name in names])

    def report(self):
        return json.loads((self.root / 'kanban' / 'boards' / self.board / 'delivery-diagnostics' / 't_test.json').read_text(encoding='utf-8'))

    def test_progress_gets_three_corrections_then_stops(self):
        for name in ('schema', 'actors', 'moves'):
            self.assertFalse(self.submit(name))
        self.assertTrue(self.submit('gaze'))
        self.park.assert_called_once()
        report = self.report()
        self.assertEqual(report['attempts'], 4)
        self.assertTrue(report['stopped'])
        self.assertTrue(report['draftSaved'])
        self.assertIn('gaze', report['summary'])
        self.assertIn('后续依赖任务', report['summary'])

    def test_same_problem_stops_even_if_order_changes(self):
        self.assertFalse(self.submit('甲', '乙'))
        self.assertTrue(self.submit('乙', '甲'))
        self.assertIn('同一交付问题', self.report()['summary'])

    def test_resolving_some_issues_is_progress_but_cycles_stop(self):
        self.assertFalse(self.submit('甲', '乙'))
        self.assertFalse(self.submit('乙'))
        self.assertTrue(self.submit('甲', '乙'))

    def test_new_run_does_not_reuse_old_allowance(self):
        self.assertFalse(self.submit('甲'))
        self.assertTrue(self.submit('甲'))
        self.current['current_run_id'] = 2
        with patch.dict(os.environ, HERMES_KANBAN_RUN_ID='2'):
            self.assertFalse(self.submit('甲'))
        self.assertEqual(self.report()['runId'], 2)

    def test_adding_errors_without_resolving_any_is_not_progress(self):
        self.assertFalse(self.submit('甲'))
        self.assertTrue(self.submit('甲', '乙'))
        self.assertIn('无进展', self.report()['summary'])

    def test_cannot_park_or_budget_another_task(self):
        with patch.dict(os.environ, HERMES_KANBAN_TASK='t_other'):
            self.assertFalse(self.submit('甲'))
        self.park.assert_not_called()

    def test_diagnostic_focuses_repeated_kind_errors_before_derived_coverage(self):
        issues = [dict(code='coverage_block', path='brief.coverage_plan[0]', message='引用了不存在的表演块 PB-01')]
        issues += [dict(code='performance_kind', path=f'brief.performance_blocks[{i}].kind',
                        message='kind="action" 无效；只能是 dialogue、acting、listener_reaction、movement、hold')
                   for i in range(5)]
        focused = gate.focus_delivery_issues(issues)
        self.assertEqual([item['code'] for item in focused], ['performance_kind', 'coverage_block'])
        self.assertEqual(focused[0]['count'], 5)
        self.assertIn('同类 5 处', gate.format_delivery_issues(issues))


    def test_empty_delivery_issues_get_synthetic_diagnostic(self):
        filled = gate.ensure_delivery_issues([])
        self.assertEqual(filled[0]['code'], 'delivery_issues_unavailable')
        self.assertEqual(filled[0]['category'], 'delivery')
        self.assertIn('delivery-diagnostics', filled[0]['message'])
        kept = gate.ensure_delivery_issues([dict(code='video_unit_prompt', path='x', message='旧十五段')])
        self.assertEqual(kept[0]['code'], 'video_unit_prompt')

    def test_complete_failure_message_puts_readable_issues_before_receipt(self):
        issues = [dict(code='video_unit_context_leak', path='unit.prompt', message='不得引用上一单元')]
        readable = gate.format_delivery_issues(issues)
        compact = gate.compact_delivery_issue_codes(issues)
        # Simulate the worker-facing ordering: readable first, receipt later.
        message = 'OXLYC 交付检查\n' + readable + '\n完整明细见本卡 delivery-diagnostics。\n' + gate.draft_receipt('t_test', 'abc') + str(compact)
        self.assertLess(message.index('不得引用上一单元'), message.index('crew-draft-receipt/v1'))
        self.assertLess(message.index('video_unit_context_leak'), message.index('crew-draft-receipt/v1'))
        self.assertNotIn('[]', message.split('crew-draft-receipt', 1)[0])
        self.assertEqual(compact[0]['code'], 'video_unit_context_leak')

if __name__ == '__main__':
    unittest.main()
