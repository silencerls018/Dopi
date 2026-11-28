"""Exercise the documented conflict protocol using real Hermes tools and SQLite.

Run with the configured Hermes interpreter; no model/API calls are made.
"""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


def exercise_question_flow(tmp_path, role):
    os.environ["HERMES_HOME"] = str(tmp_path / "home")
    os.environ["HERMES_PROFILE"] = role
    for name in ("HERMES_KANBAN_TASK", "HERMES_KANBAN_RUN_ID", "HERMES_KANBAN_BOARD", "HERMES_SESSION_ID"):
        os.environ.pop(name, None)
    from hermes_cli import kanban_db as kb
    from hermes_cli.kanban_db_connect import connect
    from tools import kanban_tools as kt

    kb._INITIALIZED_PATHS.clear()
    kb.init_db()
    workdir = tmp_path / "project"
    workdir.mkdir()
    conn = connect()
    try:
        source = kb.create_task(conn, title="source", assignee=role,
                                workspace_kind="dir", workspace_path=str(workdir),
                                session_id="project-session")
        sibling = kb.create_task(conn, title="other department", assignee="peer")
        old_final = kb.create_task(conn, title="old final", assignee="film-director", parents=[source, sibling])
        kb.claim_task(conn, source)
    finally:
        conn.close()
    os.environ["HERMES_KANBAN_TASK"] = source

    args = dict(title="导演核对空间要求", assignee="film-director", parents=[],
                workspace_kind="dir", workspace_path=str(workdir),
                idempotency_key=f"{source}:director-question",
                body=f"stage: director_revision\nplan_gate: director-plan/v1\nsource_department_task_id: {source}\nrevision_round: 1\nconflict_question: 两条空间约束不能同时成立")
    question = json.loads(kt._handle_create(args))
    assert question.get("ok"), question
    assert question["status"] == "ready"
    assert json.loads(kt._handle_create(args))["task_id"] == question["task_id"]
    blocked = json.loads(kt._handle_block({"reason": f"等待导演明确空间事实，修订卡 {question['task_id']}"}))
    assert blocked.get("ok"), blocked
    conn = connect()
    try:
        assert kb.get_task(conn, source).status == "blocked"
        assert kb.get_task(conn, old_final).status == "todo"
        revision = kb.get_task(conn, question["task_id"])
        assert revision.session_id == "project-session"
        assert revision.workspace_path == str(workdir)
        assert kb.parent_ids(conn, revision.id) == []
        kb.claim_task(conn, revision.id)
    finally:
        conn.close()

    # The question card itself is the revised root, not an extra root task.
    # Final payload/brief validation is exercised by the TypeScript export tests.
    os.environ["HERMES_KANBAN_TASK"] = revision.id
    os.environ["HERMES_PROFILE"] = "film-director"
    def create(assignee, parents, body):
        response = json.loads(kt._handle_create(dict(title=assignee, assignee=assignee, parents=parents, body=body)))
        assert response.get("ok"), response
        return response["task_id"]

    camera = create("cinematographer", [revision.id], "department_projection: cinematographer/v1\nemotional_pressure: 等待\naudience_effect: 悬念\nvisible_beat_change: 光影移动\ncamera_design_request: design_movement_from_emotion")
    light = create("gaffer", [revision.id], "department_projection: gaffer/v1\n【戏眼光变询问】\nlighting_beat_id: L1\ntime_range: 0-8s\ndramatic_event: 光影移动\ndramatic_purpose: 等待\n是否适合发生有动机的可见光线变化")
    art = create("production-designer", [revision.id], "已确认场景事实")
    final = create("film-director", [camera, light], "stage: final_synthesis\ntask_kind: video_prompt")
    cards = [camera, light, art, final]
    brief = dict(schema="crew-brief/v3", brief_id=revision.id, brief_hash=f"brief-v1:{revision.id}",
                 task_kind="video_prompt", format_mode="single_continuous_take", total_duration=8,
                 performance_required=False, required_departments=["cinematographer", "gaffer", "production-designer"],
                 performance_blocks=[],
                 coverage_plan=[dict(coverage_id="C", start_seconds=0, end_seconds=8, visual_subjects=["环境"], audible_speaker="", must_see=[], must_hear=[])],
                 director_shot_plan=[dict(shot_id="S", start_seconds=0, end_seconds=8, coverage_ids=["C"], emotional_pressure="等待", audience_effect="悬念", visible_beat_change="光影移动", camera_design_request="design_movement_from_emotion")],
                 cut_plan=[dict(cut_id="CUT", duration=8, audible_speaker="", director_shot_id="S", segment_index=1, segment_count=1)])
    accepted = json.loads(kt._handle_complete(dict(summary="空间事实已明确，已重新派工", result=dict(schema="director-plan/v1", brief=brief),
                                                  metadata=dict(department_task_map=dict(cinematographer=camera, gaffer=light, **{"production-designer": art})), created_cards=cards)))
    assert accepted.get("ok"), accepted
    conn = connect()
    try:
        assert kb.get_task(conn, revision.id).status == "done"
        for task_id in (camera, light, art):
            assert kb.get_task(conn, task_id).status == "ready"
            assert kb.parent_ids(conn, task_id) == [revision.id]
        assert set(kb.parent_ids(conn, final)) == {camera, light}
        assert kb.get_task(conn, final).status == "todo"
        assert kb.get_task(conn, old_final).status == "todo"
        assert kb.get_task(conn, source).status == "blocked"
    finally:
        conn.close()


class CrewConflictFlowTest(unittest.TestCase):
    def test_roles_route_questions_and_revised_graphs_without_model_calls(self):
        for role in ("cinematographer", "gaffer", "production-designer", "screenwriter", "custom-role"):
            with self.subTest(role=role), tempfile.TemporaryDirectory() as directory, patch.dict(os.environ):
                exercise_question_flow(Path(directory), role)


if __name__ == "__main__":
    unittest.main()
