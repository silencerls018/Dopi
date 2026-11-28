"""Regression cases from the interrupted dark-alley crew run; no live mutations."""
from contextlib import closing, contextmanager
import json
import os
import sqlite3
import sys
import unittest
from unittest.mock import Mock, patch
from concurrent.futures import ThreadPoolExecutor
import test_binding as fixtures


class RevisionTests(unittest.TestCase):
    setUp = fixtures.BindingTests.setUp
    create_board = fixtures.BindingTests.create_board
    delivery_fixture = fixtures.BindingTests.delivery_fixture

    def fixture(self):
        db = self.delivery_fixture(None)
        with closing(sqlite3.connect(db)) as conn, conn:
            for column in ['body', 'status', 'assignee', 'created_by']:
                conn.execute(f'ALTER TABLE tasks ADD COLUMN {column} TEXT')
            conn.execute("UPDATE tasks SET assignee='film-director', status='running', body='stage: root_orchestration' WHERE id='t_root'")
            conn.execute('CREATE TABLE task_links(parent_id TEXT, child_id TEXT)')
            conn.execute('CREATE TABLE task_comments(id INTEGER PRIMARY KEY,task_id TEXT,author TEXT,body TEXT,created_at INTEGER)')
            conn.execute("INSERT INTO tasks(id,project_id,body,status,assignee) VALUES('t_child','project','stage: lighting_department\ntotal_duration: 22','todo','gaffer')")
            conn.execute("INSERT INTO task_links VALUES('t_root','t_child')")
        os.environ['HERMES_KANBAN_TASK'] = 't_root'
        return db

    def test_omitted_task_id_cannot_bypass_structured_crew_gate(self):
        db = self.fixture()
        outcome = self.plugin.bind_board('kanban_complete', {'result': 'looks finished'})
        self.assertEqual(outcome['action'], 'block')
        self.assertIn('JSON', outcome['message'])
        os.environ['HERMES_KANBAN_TASK'] = 't_child'
        for result in ['looks finished', {}]:
            outcome = self.plugin.bind_board('kanban_complete', {'result': result})
            self.assertEqual(outcome['action'], 'block', outcome)
        with closing(sqlite3.connect(db)) as conn:
            self.assertIsNone(conn.execute("SELECT result FROM tasks WHERE id='t_child'").fetchone()[0])

    def test_new_feedback_blocks_completion_until_the_current_worker_reads_it(self):
        db = self.fixture()
        board_root = db.parent
        revisions = self.plugin.revisions
        task = {'id': 't_root', 'body': 'stage: root_orchestration'}
        with closing(sqlite3.connect(db)) as conn:
            conn.row_factory = sqlite3.Row
            with self.assertRaisesRegex(ValueError, 'kanban_show'):
                revisions.require_review(board_root, conn, task, 'session')
            self.plugin.compact_worker_task('kanban_show', {}, json.dumps({'task': task.copy(), 'comments': []}), session_id='session')
            revisions.require_review(board_root, conn, task, 'session')
            conn.execute("INSERT INTO task_comments(task_id,author,body,created_at) VALUES('t_root','user','必须按新版拍',1)")
            conn.commit()
            with self.assertRaisesRegex(ValueError, 'kanban_show'):
                revisions.require_review(board_root, conn, task, 'session')
            comments = [dict(row) for row in conn.execute('SELECT * FROM task_comments')]
            revisions.record_review(board_root, {'task': task, 'comments': comments}, 'other-session')
            with self.assertRaises(ValueError):
                revisions.require_review(board_root, conn, task, 'session')
            revisions.record_review(board_root, {'task': task, 'comments': comments}, 'session')
            revisions.require_review(board_root, conn, task, 'session')

    def test_short_probe_does_not_destroy_the_long_draft_and_patch_is_lossless(self):
        db = self.fixture()
        revisions = self.plugin.revisions
        original = {'result': {'schema': 'test', 'prompt': '完整对白与表演' * 6000, 'brief_id': 'old'}, 'metadata': {'role': 'gaffer'}}
        version = revisions.save_draft(db.parent, 't_root', original)
        self.assertEqual(revisions.patch_draft(db.parent, 't_root', {'draft_version': version, 'changes': []}), original)
        latest = revisions.save_draft(db.parent, 't_root', {'result': {}, 'metadata': {}})
        catalog = json.loads(self.plugin.read_delivery({'task_id': 't_root', 'draft': True}))
        self.assertIn(version, [item['version'] for item in catalog['draft_history']])
        selected = json.loads(self.plugin.read_delivery({'task_id': 't_root', 'draft': True, 'draft_revision': version}))
        self.assertEqual(selected['version'], version)
        patch = {'schema': 'crew-draft-patch/v1', 'draft_version': version, 'changes': [{'path': '/result/brief_id', 'value': 'new'}]}
        with self.assertRaisesRegex(ValueError, 'draft_version_conflict'):
            revisions.patch_draft(db.parent, 't_root', patch)
        patch.update(draft_version=latest, restore_from_version=version)
        repaired = revisions.patch_draft(db.parent, 't_root', patch)
        self.assertEqual(repaired['result']['prompt'], original['result']['prompt'])
        self.assertEqual(repaired['result']['brief_id'], 'new')
        self.assertEqual(json.loads(revisions.draft_path(db.parent, 't_root', version).read_text(encoding='utf-8')), original)
        os.environ['HERMES_KANBAN_TASK'] = 't_child'
        with self.assertRaises(ValueError):
            revisions.patch_draft(db.parent, 't_root', patch)
        self.assertFalse(json.loads(self.plugin.read_delivery({'task_id': 't_root', 'draft': True, 'draft_revision': version}))['ok'])

    def test_two_repairs_preserve_metadata_and_stale_second_patch_cannot_undo_first(self):
        db = self.fixture()
        rev = self.plugin.revisions
        baseline = rev.save_draft(db.parent, 't_root', {'result': {'brief': {}}, 'metadata': {}})
        first = rev.patch_draft(db.parent, 't_root', {'draft_version': baseline, 'changes': [
            {'path': '/metadata/department_task_map', 'value': {'gaffer': 't_child'}}]})
        latest = rev.save_draft(db.parent, 't_root', first)
        before = rev.draft_path(db.parent, 't_root').read_bytes()
        second = {'draft_version': baseline, 'changes': [{'path': '/result/brief/blocking_plan', 'value': {'schema': 'actor-blocking/v1'}}]}
        with self.assertRaisesRegex(ValueError, latest):
            rev.patch_draft(db.parent, 't_root', second)
        self.assertEqual(rev.draft_path(db.parent, 't_root').read_bytes(), before)
        second['draft_version'] = latest
        repaired = rev.patch_draft(db.parent, 't_root', second)
        self.assertEqual(repaired['metadata'], first['metadata'])
        self.assertEqual(repaired['result']['brief']['blocking_plan']['schema'], 'actor-blocking/v1')

    def test_atomic_completion_save_serializes_with_other_drafts_and_refuses_stopped_run(self):
        db = self.fixture()
        with closing(sqlite3.connect(db)) as conn, conn:
            conn.execute('ALTER TABLE tasks ADD COLUMN current_run_id INTEGER')
            conn.execute("UPDATE tasks SET current_run_id=7 WHERE id='t_root'")
        rev = self.plugin.revisions
        baseline = rev.save_draft(db.parent, 't_root', {'result': {'brief': {}}, 'metadata': {}})
        def save(index):
            try:
                rev.save_checked_draft(db.parent, 't_root', {'result': {'note': str(index)}, 'metadata': {}}, baseline)
                return True
            except ValueError:
                return False
        with patch.dict(os.environ, {'HERMES_KANBAN_RUN_ID': '7'}):
            with ThreadPoolExecutor(max_workers=2) as pool:
                self.assertEqual(sorted(pool.map(save, [1, 2])), [False, True])
            before = rev.draft_path(db.parent, 't_root').read_bytes()
            current = rev.digest(json.loads(before))
            with closing(sqlite3.connect(db)) as conn, conn:
                conn.execute("UPDATE tasks SET status='blocked' WHERE id='t_root'")
            with self.assertRaisesRegex(ValueError, '任务已停止'):
                rev.save_checked_draft(db.parent, 't_root', {'result': {}, 'metadata': {}}, current)
            self.assertEqual(rev.draft_path(db.parent, 't_root').read_bytes(), before)

    def test_own_acknowledgement_does_not_trigger_another_unread_note(self):
        db = self.fixture()
        task = {'id': 't_root', 'body': 'stage: root_orchestration'}
        self.plugin.revisions.record_review(db.parent, {'task': task, 'comments': []}, 'session')
        with closing(sqlite3.connect(db)) as conn:
            conn.row_factory = sqlite3.Row
            cid = conn.execute("INSERT INTO task_comments(task_id,author,body,created_at) VALUES('t_root','film-director','收到',1)").lastrowid
            conn.commit()
            self.plugin.compact_worker_task('kanban_comment', {'task_id': 't_root', 'body': '收到'},
                json.dumps({'ok': True, 'task_id': 't_root', 'comment_id': cid}), session_id='session')
            self.plugin.revisions.require_review(db.parent, conn, task, 'session')
            # A later note from the same author is not the native call's returned ID.
            conn.execute("INSERT INTO task_comments(task_id,author,body,created_at) VALUES('t_root','film-director','新要求',1)")
            conn.commit()
            with self.assertRaises(ValueError):
                self.plugin.revisions.require_review(db.parent, conn, task, 'session')

    def test_own_comment_cannot_acknowledge_concurrent_feedback_or_body_changes(self):
        db = self.fixture()
        task = {'id': 't_root', 'body': 'stage: root_orchestration'}
        for mutation in [
            "INSERT INTO task_comments(task_id,author,body,created_at) VALUES('t_root','user','新要求',1)",
            "UPDATE tasks SET body='stage: root_orchestration\n新版' WHERE id='t_root'",
        ]:
            with closing(sqlite3.connect(db)) as conn:
                conn.row_factory = sqlite3.Row
                conn.execute('DELETE FROM task_comments')
                conn.execute('UPDATE tasks SET body=? WHERE id=?', (task['body'], task['id']))
                self.plugin.revisions.record_review(db.parent, {'task': task, 'comments': []}, 'session')
                cid = conn.execute("INSERT INTO task_comments(task_id,author,body,created_at) VALUES('t_root','film-director','收到',1)").lastrowid
                conn.execute(mutation)
                conn.commit()
                self.plugin.compact_worker_task('kanban_comment', {'task_id': 't_root', 'body': '收到'},
                    json.dumps({'ok': True, 'task_id': 't_root', 'comment_id': cid}), session_id='session')
                current = dict(conn.execute("SELECT id,body FROM tasks WHERE id='t_root'").fetchone())
                with self.assertRaises(ValueError):
                    self.plugin.revisions.require_review(db.parent, conn, current, 'session')

    def test_draft_patch_cannot_inject_worker_evidence_or_overlap_fields(self):
        db = self.fixture()
        revisions = self.plugin.revisions
        version = revisions.save_draft(db.parent, 't_root', {'result': {'brief': {'id': 'x'}}, 'metadata': {}})
        for changes in [
            [{'path': '/metadata/worker_session_id', 'value': 'forged'}],
            [{'path': '/result/brief', 'value': {}}, {'path': '/result/brief/id', 'value': 'x'}],
            [{'path': '/result', 'value': {}}],
        ]:
            with self.assertRaises(ValueError):
                revisions.patch_draft(db.parent, 't_root', {'draft_version': version, 'changes': changes})

    def test_pending_dispatch_update_is_version_checked_audited_and_refuses_started_work(self):
        db = self.fixture()
        native = sys.modules['hermes_cli'].kanban_db
        @contextmanager
        def transaction(conn):
            conn.execute('BEGIN IMMEDIATE')
            with conn:
                yield
        native.write_txn = transaction
        native.parent_ids = lambda conn, tid: [row[0] for row in conn.execute('SELECT parent_id FROM task_links WHERE child_id=?', (tid,))]
        native.add_comment = lambda conn, tid, author, body: conn.execute('INSERT INTO task_comments(task_id,author,body,created_at) VALUES(?,?,?,1)', (tid, author, body))
        native.notify_task_updated = Mock()
        args = {'task_id': 't_child', 'body_version': self.plugin.revisions.digest('stage: lighting_department\ntotal_duration: 22'),
                'body': 'stage: lighting_department\ntotal_duration: 25', 'reason': '用户改稿增加心死收束'}
        self.assertTrue(json.loads(self.plugin.update_dispatch(args))['ok'])
        native.notify_task_updated.assert_called_once()
        stale = json.loads(self.plugin.update_dispatch({**args, 'body': 'old'}))
        self.assertFalse(stale['ok'])
        with closing(sqlite3.connect(db)) as conn, conn:
            self.assertEqual(conn.execute("SELECT body FROM tasks WHERE id='t_child'").fetchone()[0], args['body'])
            self.assertEqual(conn.execute('SELECT COUNT(*) FROM task_comments').fetchone()[0], 1)
            conn.execute("UPDATE tasks SET status='running' WHERE id='t_child'")
        self.assertFalse(json.loads(self.plugin.update_dispatch({**args, 'body_version': self.plugin.revisions.digest(args['body'])}))['ok'])


if __name__ == '__main__':
    unittest.main()
