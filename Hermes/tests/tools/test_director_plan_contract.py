import json

from tools.director_plan_contract import normalize_director_plan, parse_director_plan


def plan(*, simultaneous=True):
    reaction_start = 0 if simultaneous else 3
    total = 3 if simultaneous else 5
    coverage = [{
        "coverage_id": "COV-1", "start_seconds": 0, "end_seconds": 2 if simultaneous else 3,
        "visual_subjects": ["乙" if simultaneous else "甲"], "audible_speaker": "甲",
        "must_see": ["REACTION"] if simultaneous else [], "must_hear": ["LINE"],
    }]
    if simultaneous:
        coverage.append({
            "coverage_id": "COV-2", "start_seconds": 2, "end_seconds": 3,
            "visual_subjects": ["乙"], "audible_speaker": "甲", "must_see": [], "must_hear": ["LINE"],
        })
    if not simultaneous:
        coverage.append({
            "coverage_id": "COV-2", "start_seconds": 3, "end_seconds": 5,
            "visual_subjects": ["乙"], "audible_speaker": "",
            "must_see": ["REACTION"], "must_hear": [],
        })
    brief = {
        "schema": "crew-brief/v3",
        "brief_id": "ROOT-1",
        "brief_hash": "brief-v1:ROOT-1",
        "task_kind": "video_prompt",
        "format_mode": "controlled_multi_shot_sequence",
        "performance_required": True,
        "total_duration": total,
        "required_departments": ["cinematographer", "gaffer", "production-designer"],
        "performance_blocks": [
            {"block_id": "LINE", "kind": "dialogue", "start_seconds": 0, "end_seconds": 3,
             "participants": ["甲"], "audible_speaker": "甲", "text": "你终于来了。",
             "timing_unit": "han_characters", "spoken_units": 5, "units_per_second": 2,
             "performance_padding_seconds": 0},
            {"block_id": "REACTION", "kind": "listener_reaction", "start_seconds": reaction_start,
             "end_seconds": reaction_start + 2, "participants": ["乙"], "audible_speaker": ""},
        ],
        "coverage_plan": coverage,
        "director_shot_plan": [{
            "shot_id": "SHOT-1", "start_seconds": 0, "end_seconds": total,
            "coverage_ids": [item["coverage_id"] for item in coverage],
            "emotional_pressure": "甲压住急切，乙的迟疑在目光停顿中变得可见",
            "audience_effect": "让观众先感到等待造成的悬念，再接住乙的反应",
            "visible_beat_change": "乙听到尾句前先移开目光，随后重新看向甲",
            "camera_design_request": "design_movement_from_emotion",
        }],
        "cut_plan": [{
            "cut_id": "CUT-1", "duration": total, "audible_speaker": "甲" if simultaneous else "",
            "director_shot_id": "SHOT-1", "segment_index": 1, "segment_count": 1,
        }],
    }
    if not simultaneous:
        # A technical unit cannot contain two different audible states under the
        # final package contract, so preserve the director shot but split cuts.
        brief["cut_plan"] = [
            {"cut_id": "CUT-1", "duration": 3, "audible_speaker": "甲", "director_shot_id": "SHOT-1", "segment_index": 1, "segment_count": 2},
            {"cut_id": "CUT-2", "duration": 2, "audible_speaker": "", "director_shot_id": "SHOT-1", "segment_index": 2, "segment_count": 2},
        ]
    return {"schema": "director-plan/v1", "brief": brief}


def test_simultaneous_dialogue_and_listener_reaction_take_three_seconds():
    payload, errors = parse_director_plan(json.dumps(plan(), ensure_ascii=False))
    assert payload is not None
    assert errors == []


def test_sequential_dialogue_and_reaction_take_five_seconds():
    payload, errors = parse_director_plan(plan(simultaneous=False))
    assert payload is not None
    assert errors == []


def test_listener_reaction_must_be_visible_while_speaker_is_heard():
    value = plan()
    value["brief"]["coverage_plan"][0]["visual_subjects"] = ["甲"]
    payload, errors = parse_director_plan(value)
    assert payload is None
    assert any("visibly include" in error for error in errors)


def test_rejects_cut_inside_forbidden_performance_interval():
    value = plan()
    value["brief"]["total_duration"] = 16
    value["brief"]["performance_blocks"] = [{
        "block_id": "MOVE", "kind": "movement", "start_seconds": 0, "end_seconds": 16,
        "participants": ["甲"], "audible_speaker": "", "cut_forbidden": True,
    }]
    value["brief"]["coverage_plan"] = [{
        "coverage_id": "COV", "start_seconds": 0, "end_seconds": 16,
        "visual_subjects": ["甲"], "audible_speaker": "", "must_see": ["MOVE"], "must_hear": [],
    }]
    value["brief"]["director_shot_plan"] = [{
        "shot_id": "SHOT", "start_seconds": 0, "end_seconds": 16, "coverage_ids": ["COV"],
        "emotional_pressure": "人物在持续动作中承受不断增加的阻力",
        "audience_effect": "让观众感到动作不可中断的压迫",
        "visible_beat_change": "动作中段重心下沉但没有停顿",
        "camera_design_request": "design_movement_from_emotion",
    }]
    value["brief"]["cut_plan"] = [
        {"cut_id": "A", "duration": 8, "audible_speaker": "", "director_shot_id": "SHOT", "segment_index": 1, "segment_count": 2},
        {"cut_id": "B", "duration": 8, "audible_speaker": "", "director_shot_id": "SHOT", "segment_index": 2, "segment_count": 2},
    ]
    payload, errors = parse_director_plan(value)
    assert payload is None
    assert any("forbidden" in error for error in errors)


def test_dialogue_count_error_reports_declared_and_actual_han_characters():
    value = plan()
    dialogue = value["brief"]["performance_blocks"][0]
    dialogue["text"] = "他不会来啦"
    dialogue["spoken_units"] = 6
    payload, errors = parse_director_plan(value)
    assert payload is None
    assert "performance_blocks[0].spoken_units=6 but text contains 5 Han characters" in errors


def test_five_han_character_dialogue_accepts_matching_count_and_interval():
    value = plan()
    dialogue = value["brief"]["performance_blocks"][0]
    dialogue["text"] = "他不会来啦"
    dialogue["spoken_units"] = 5
    payload, errors = parse_director_plan(value)
    assert payload is not None
    assert errors == []


def test_shot_and_cut_errors_report_exact_fields_and_values():
    value = plan()
    value["brief"]["director_shot_plan"][0].pop("start_seconds")
    value["brief"]["cut_plan"][0]["duration"] = "3s"
    payload, errors = parse_director_plan(value)
    assert payload is None
    assert "director_shot_plan[0].start_seconds=None must be a non-negative integer" in errors
    assert "cut_plan[0].duration='3s' must be an integer from 1 to 15" in errors
    assert "cut_plan[0].director_shot_id='SHOT-1' does not name a valid director shot" in errors


def test_performance_and_coverage_errors_report_exact_time_fields():
    value = plan()
    value["brief"]["performance_blocks"][0]["end_seconds"] = 2.5
    value["brief"]["coverage_plan"][0]["end_seconds"] = 2.5
    payload, errors = parse_director_plan(value)
    assert payload is None
    assert "performance_blocks[0].end_seconds=2.5 must be a positive integer" in errors
    assert "coverage_plan[0].end_seconds=2.5 must be a positive integer" in errors


def test_integral_json_numbers_are_accepted_as_integer_seconds():
    value = plan()
    value["brief"]["total_duration"] = 3.0
    value["brief"]["director_shot_plan"][0]["end_seconds"] = 3.0
    value["brief"]["cut_plan"][0]["duration"] = 3.0
    payload, errors = parse_director_plan(value)
    assert payload is not None
    assert errors == []


def test_provider_item_wrappers_and_string_scalars_are_canonicalized():
    value = plan()
    brief = value["brief"]
    brief["total_duration"] = "3s"
    brief["performance_required"] = "true"
    for field in ("required_departments", "performance_blocks", "coverage_plan",
                  "director_shot_plan", "cut_plan"):
        brief[field] = {"item": brief[field]}
    brief["director_shot_plan"] = {"item": brief["director_shot_plan"]["item"][0]}
    brief["cut_plan"] = {"item": brief["cut_plan"]["item"][0]}
    for block in brief["performance_blocks"]["item"]:
        block["start_seconds"] = str(block["start_seconds"])
        block["end_seconds"] = str(block["end_seconds"])
        block["participants"] = {"item": block["participants"]}
    normalized = normalize_director_plan(value)
    assert normalized["brief"]["total_duration"] == 3
    assert normalized["brief"]["performance_required"] is True
    assert normalized["brief"]["required_departments"] == [
        "cinematographer", "gaffer", "production-designer"
    ]
    payload, errors = parse_director_plan(value)
    assert payload is not None
    assert errors == []


def test_chinese_second_suffix_is_canonicalized_before_validation():
    value = plan()
    value["brief"]["total_duration"] = "3秒"

    normalized = normalize_director_plan(value)

    assert normalized["brief"]["total_duration"] == 3
    payload, errors = parse_director_plan(value)
    assert payload is not None
    assert errors == []
