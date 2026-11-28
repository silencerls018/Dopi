"""Deterministic pre-dispatch contract for Oxlyc director root tasks."""
from __future__ import annotations

import json
import math
import re
from typing import Any, Optional


_NUMERIC_FIELDS = {
    "total_duration", "start_seconds", "end_seconds", "spoken_units",
    "units_per_second", "performance_padding_seconds", "duration",
    "segment_index", "segment_count", "first_frame_seconds",
}
_BOOLEAN_FIELDS = {"performance_required", "cut_forbidden"}
_ARRAY_FIELDS = {
    "required_departments", "performance_blocks", "coverage_plan",
    "director_shot_plan", "cut_plan", "participants", "visual_subjects",
    "must_see", "must_hear", "coverage_ids",
}


def normalize_director_plan(result: object) -> object:
    """Repair provider-induced JSON shape drift without changing film intent."""
    if not isinstance(result, dict) or result.get("schema") != "director-plan/v1":
        return result

    def walk(value: Any, field: str = "") -> Any:
        # Some structured-call backends represent a free-form value as an
        # artificial one-key map. Collapse only that exact generated shape.
        while isinstance(value, dict) and set(value) == {"item"}:
            value = value["item"]
        if field in _ARRAY_FIELDS and value is not None and not isinstance(value, list):
            value = [value] if value != "" else []
        if isinstance(value, dict):
            return {key: walk(item, key) for key, item in value.items()}
        if isinstance(value, list):
            return [walk(item) for item in value]
        if field in _NUMERIC_FIELDS and isinstance(value, str):
            raw = value.strip()
            if field == "total_duration":
                # Canonicalize common human-facing second suffixes before the
                # hard gate. The persisted v3 contract remains numeric.
                raw = re.sub(r"\s*(?:s|秒)\s*$", "", raw, flags=re.IGNORECASE)
            try:
                number = float(raw)
            except ValueError:
                return value
            if math.isfinite(number):
                return int(number) if number.is_integer() else number
        if field in _BOOLEAN_FIELDS and isinstance(value, str):
            if value.strip().lower() == "true":
                return True
            if value.strip().lower() == "false":
                return False
        return value

    return walk(result)


def _records(value: Any) -> list[dict[str, Any]]:
    return value if isinstance(value, list) and all(isinstance(item, dict) for item in value) else []


def _strings(value: Any) -> list[str]:
    return value if isinstance(value, list) and all(isinstance(item, str) and item.strip() for item in value) else []


def _integer(value: Any, minimum: int = 0) -> Optional[int]:
    if (not isinstance(value, (int, float)) or isinstance(value, bool)
            or not math.isfinite(value) or not float(value).is_integer() or value < minimum):
        return None
    return int(value)


def _finite_number(value: Any, minimum: float, *, inclusive: bool) -> Optional[float]:
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value):
        return None
    if value < minimum or (not inclusive and value == minimum):
        return None
    return float(value)


def parse_director_plan(result: object) -> tuple[Optional[dict[str, Any]], list[str]]:
    """Parse and validate director-plan/v1. Returns (payload, errors)."""
    try:
        payload = json.loads(result) if isinstance(result, str) else result
    except json.JSONDecodeError as exc:
        return None, [
            f"result contains invalid JSON at line {exc.lineno}, column {exc.colno}: {exc.msg}; "
            "pass director-plan/v1 as a native object instead of hand-stringifying it"
        ]
    except TypeError:
        return None, ["result must be a JSON object without Markdown fences"]
    payload = normalize_director_plan(payload)
    if not isinstance(payload, dict) or payload.get("schema") != "director-plan/v1":
        return None, ["result.schema must be director-plan/v1"]
    brief = payload.get("brief")
    if not isinstance(brief, dict) or brief.get("schema") != "crew-brief/v3":
        return None, ["result.brief.schema must be crew-brief/v3"]
    errors = validate_director_brief(brief)
    return (payload if not errors else None), errors


def validate_director_brief(brief: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    total = _integer(brief.get("total_duration"), 1)
    if brief.get("task_kind") != "video_prompt" or total is None:
        return ["video brief requires task_kind=video_prompt and positive integer total_duration"]
    if brief.get("format_mode") not in {"single_continuous_take", "controlled_multi_shot_sequence"}:
        errors.append("video brief requires a supported format_mode")
    departments = _strings(brief.get("required_departments"))
    if len(departments) != 3 or set(departments) != {"cinematographer", "gaffer", "production-designer"}:
        errors.append("new video brief must dispatch cinematographer, gaffer and production-designer exactly once")

    blocks = _records(brief.get("performance_blocks"))
    coverage = _records(brief.get("coverage_plan"))
    shots = _records(brief.get("director_shot_plan"))
    cuts = _records(brief.get("cut_plan"))
    performance_required = brief.get("performance_required")
    if not isinstance(performance_required, bool):
        errors.append("performance_required must be an explicit boolean")
    if (performance_required and not blocks) or not coverage or not shots or not cuts:
        return errors + ["required performance_blocks, coverage_plan, director_shot_plan and cut_plan must be non-empty arrays"]

    block_by_id: dict[str, dict[str, Any]] = {}
    for index, block in enumerate(blocks):
        block_id = str(block.get("block_id") or "").strip()
        start, end = _integer(block.get("start_seconds")), _integer(block.get("end_seconds"), 1)
        kind = block.get("kind")
        participants = _strings(block.get("participants"))
        block_path = f"performance_blocks[{index}]"
        block_errors: list[str] = []
        if not block_id:
            block_errors.append(f"{block_path}.block_id must be non-empty")
        elif block_id in block_by_id:
            block_errors.append(f"{block_path}.block_id={block_id!r} is duplicated")
        if start is None:
            block_errors.append(f"{block_path}.start_seconds={block.get('start_seconds')!r} must be a non-negative integer")
        if end is None:
            block_errors.append(f"{block_path}.end_seconds={block.get('end_seconds')!r} must be a positive integer")
        if start is not None and end is not None and (start >= end or end > total):
            block_errors.append(f"{block_path} interval {start}..{end} must increase and stay within total_duration={total}")
        if kind not in {"dialogue", "acting", "listener_reaction", "movement", "hold"}:
            block_errors.append(f"{block_path}.kind={kind!r} is unsupported")
        if not participants:
            block_errors.append(f"{block_path}.participants must be a non-empty string array")
        if block_errors:
            errors.extend(block_errors)
            continue
        speaker = str(block.get("audible_speaker") or "").strip()
        if kind == "dialogue":
            if not speaker or speaker not in participants or not str(block.get("text") or "").strip():
                errors.append(f"performance_blocks[{index}] dialogue requires text and a participating audible_speaker")
            timing_unit = block.get("timing_unit")
            spoken_units = block.get("spoken_units")
            rate = block.get("units_per_second")
            padding = block.get("performance_padding_seconds")
            text = str(block.get("text") or "")
            han_count = len(re.findall(r"[\u3400-\u9fff\uf900-\ufaff]", text))
            word_count = len(re.findall(r"[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)?", text))
            unit_path = f"performance_blocks[{index}]"
            if timing_unit not in {"han_characters", "words", "timed_source_seconds"}:
                errors.append(f"{unit_path}.timing_unit must be han_characters, words or timed_source_seconds")
            numeric_units = _finite_number(spoken_units, 0, inclusive=False)
            numeric_rate = _finite_number(rate, 0, inclusive=False)
            numeric_padding = _finite_number(padding, 0, inclusive=True)
            if numeric_units is None:
                errors.append(f"{unit_path}.spoken_units must be a positive finite number")
            if numeric_rate is None:
                errors.append(f"{unit_path}.units_per_second must be a positive finite number")
            if numeric_padding is None:
                errors.append(f"{unit_path}.performance_padding_seconds must be a non-negative finite number")
            expected_units = han_count if timing_unit == "han_characters" else word_count
            unit_label = "Han characters" if timing_unit == "han_characters" else "words"
            if timing_unit in {"han_characters", "words"} and numeric_units is not None and numeric_units != expected_units:
                errors.append(
                    f"{unit_path}.spoken_units={spoken_units} but text contains {expected_units} {unit_label}"
                )
            if numeric_units is not None and numeric_rate is not None and numeric_padding is not None:
                expected_duration = math.ceil(numeric_units / numeric_rate + numeric_padding)
                actual_duration = end - start
                if actual_duration != expected_duration:
                    errors.append(
                        f"{unit_path} interval is {actual_duration}s but ceil(spoken_units / units_per_second "
                        f"+ performance_padding_seconds) is {expected_duration}s"
                    )
        elif speaker:
            errors.append(f"performance_blocks[{index}] non-dialogue block cannot declare audible_speaker")
        block_by_id[block_id] = block

    coverage_ids: set[str] = set()
    cursor = 0
    covered_see: set[str] = set()
    covered_hear: set[str] = set()
    coverage_intervals: dict[str, list[tuple[int, int]]] = {}
    for index, item in enumerate(coverage):
        coverage_id = str(item.get("coverage_id") or "").strip()
        start, end = _integer(item.get("start_seconds")), _integer(item.get("end_seconds"), 1)
        visual = _strings(item.get("visual_subjects"))
        must_see, must_hear = _strings(item.get("must_see")), _strings(item.get("must_hear"))
        coverage_path = f"coverage_plan[{index}]"
        coverage_errors: list[str] = []
        if not coverage_id:
            coverage_errors.append(f"{coverage_path}.coverage_id must be non-empty")
        elif coverage_id in coverage_ids:
            coverage_errors.append(f"{coverage_path}.coverage_id={coverage_id!r} is duplicated")
        if start is None:
            coverage_errors.append(f"{coverage_path}.start_seconds={item.get('start_seconds')!r} must be a non-negative integer")
        elif start != cursor:
            coverage_errors.append(f"{coverage_path}.start_seconds={start} but the next continuous start is {cursor}")
        if end is None:
            coverage_errors.append(f"{coverage_path}.end_seconds={item.get('end_seconds')!r} must be a positive integer")
        elif start is not None and (start >= end or end > total):
            coverage_errors.append(f"{coverage_path} interval {start}..{end} must increase and stay within total_duration={total}")
        if not visual:
            coverage_errors.append(f"{coverage_path}.visual_subjects must be a non-empty string array")
        if coverage_errors:
            errors.extend(coverage_errors)
            continue
        unknown = [block_id for block_id in must_see + must_hear if block_id not in block_by_id]
        if unknown:
            errors.append(f"coverage_plan[{index}] references unknown performance blocks: {', '.join(unknown)}")
        for block_id in must_see + must_hear:
            block = block_by_id.get(block_id)
            if block and (block["start_seconds"] > start or block["end_seconds"] < end):
                errors.append(f"coverage_plan[{index}] extends outside performance block {block_id}")
            elif block:
                coverage_intervals.setdefault(block_id, []).append((start, end))
        for block_id in must_see:
            block = block_by_id.get(block_id)
            if block and any(participant not in visual for participant in block["participants"]):
                errors.append(f"coverage_plan[{index}] must visibly include participants of {block_id}")
        speaker = str(item.get("audible_speaker") or "").strip()
        audible_blocks = [block_by_id.get(block_id) for block_id in must_hear]
        expected_speakers = {str(block.get("audible_speaker") or "").strip() for block in audible_blocks if block}
        expected_speakers.discard("")
        if len(expected_speakers) > 1 or speaker != (next(iter(expected_speakers)) if expected_speakers else ""):
            errors.append(f"coverage_plan[{index}] audible_speaker must match its one audible performance block")
        covered_see.update(must_see)
        covered_hear.update(must_hear)
        coverage_ids.add(coverage_id)
        cursor = end
    if cursor != total:
        errors.append("coverage_plan must cover exactly 0..total_duration")
    for block_id, block in block_by_id.items():
        target = covered_hear if block.get("kind") == "dialogue" else covered_see
        if block_id not in target:
            errors.append(f"performance block {block_id} is not assigned to must_hear/must_see coverage")
        intervals = coverage_intervals.get(block_id, [])
        block_cursor = block["start_seconds"]
        for start, end in sorted(intervals):
            if start != block_cursor:
                break
            block_cursor = end
        if block_cursor != block["end_seconds"]:
            errors.append(f"performance block {block_id} is not fully covered for its complete interval")

    shot_by_id: dict[str, dict[str, Any]] = {}
    cursor = 0
    used_coverage: list[str] = []
    for index, shot in enumerate(shots):
        shot_id = str(shot.get("shot_id") or "").strip()
        start, end = _integer(shot.get("start_seconds")), _integer(shot.get("end_seconds"), 1)
        ids = _strings(shot.get("coverage_ids"))
        shot_path = f"director_shot_plan[{index}]"
        shot_errors: list[str] = []
        if not shot_id:
            shot_errors.append(f"{shot_path}.shot_id must be non-empty")
        elif shot_id in shot_by_id:
            shot_errors.append(f"{shot_path}.shot_id={shot_id!r} is duplicated")
        if start is None:
            shot_errors.append(f"{shot_path}.start_seconds={shot.get('start_seconds')!r} must be a non-negative integer")
        elif start != cursor:
            shot_errors.append(f"{shot_path}.start_seconds={start} but the next continuous start is {cursor}")
        if end is None:
            shot_errors.append(f"{shot_path}.end_seconds={shot.get('end_seconds')!r} must be a positive integer")
        elif start is not None and (start >= end or end > total):
            shot_errors.append(f"{shot_path} interval {start}..{end} must increase and stay within total_duration={total}")
        if not ids:
            shot_errors.append(f"{shot_path}.coverage_ids must be a non-empty string array")
        else:
            unknown_ids = [item for item in ids if item not in coverage_ids]
            if unknown_ids:
                shot_errors.append(f"{shot_path}.coverage_ids contains unknown ids: {', '.join(unknown_ids)}")
        for field in ("emotional_pressure", "audience_effect", "visible_beat_change"):
            if not str(shot.get(field) or "").strip():
                shot_errors.append(f"{shot_path}.{field} must be a non-empty observable emotional-direction string")
        if shot.get("camera_design_request") != "design_movement_from_emotion":
            shot_errors.append(
                f"{shot_path}.camera_design_request must be 'design_movement_from_emotion'"
            )
        if shot_errors:
            errors.extend(shot_errors)
            continue
        shot_by_id[shot_id] = shot
        used_coverage.extend(ids)
        cursor = end
    if cursor != total or used_coverage != [str(item.get("coverage_id") or "").strip() for item in coverage]:
        errors.append("director_shot_plan must cover coverage_plan once, in order")

    cursor = 0
    cut_ids: set[str] = set()
    segments: dict[str, list[dict[str, Any]]] = {}
    for index, cut in enumerate(cuts):
        cut_id = str(cut.get("cut_id") or "").strip()
        duration = _integer(cut.get("duration"), 1)
        shot_id = str(cut.get("director_shot_id") or "").strip()
        segment_index, segment_count = _integer(cut.get("segment_index"), 1), _integer(cut.get("segment_count"), 1)
        cut_path = f"cut_plan[{index}]"
        cut_errors: list[str] = []
        if not cut_id:
            cut_errors.append(f"{cut_path}.cut_id must be non-empty")
        elif cut_id in cut_ids:
            cut_errors.append(f"{cut_path}.cut_id={cut_id!r} is duplicated")
        if duration is None or duration > 15:
            cut_errors.append(f"{cut_path}.duration={cut.get('duration')!r} must be an integer from 1 to 15")
        if shot_id not in shot_by_id:
            cut_errors.append(f"{cut_path}.director_shot_id={shot_id!r} does not name a valid director shot")
        if segment_index is None:
            cut_errors.append(f"{cut_path}.segment_index={cut.get('segment_index')!r} must be a positive integer")
        if segment_count is None:
            cut_errors.append(f"{cut_path}.segment_count={cut.get('segment_count')!r} must be a positive integer")
        if segment_index is not None and segment_count is not None and segment_index > segment_count:
            cut_errors.append(f"{cut_path}.segment_index={segment_index} exceeds segment_count={segment_count}")
        if cut_errors:
            errors.extend(cut_errors)
            continue
        boundary = cursor + duration
        shot = shot_by_id.get(shot_id)
        if shot and (cursor < shot["start_seconds"] or boundary > shot["end_seconds"]):
            errors.append(f"cut_plan[{index}] occurs outside director shot {shot_id}")
        overlapping_speakers = {
            str(item.get("audible_speaker") or "").strip()
            for item in coverage
            if item.get("start_seconds", total) < boundary and item.get("end_seconds", 0) > cursor
            and str(item.get("audible_speaker") or "").strip()
        }
        cut_speaker = str(cut.get("audible_speaker") or "").strip()
        if len(overlapping_speakers) > 1 or cut_speaker != (next(iter(overlapping_speakers)) if overlapping_speakers else ""):
            errors.append(f"cut_plan[{index}] audible_speaker must match its covered interval")
        if boundary < total:
            for block in block_by_id.values():
                if block.get("cut_forbidden") is True and block["start_seconds"] < boundary < block["end_seconds"]:
                    errors.append(f"cut_plan[{index}] cuts inside forbidden performance block {block['block_id']}")
        cut_ids.add(cut_id)
        segments.setdefault(shot_id, []).append(cut)
        cursor = boundary
    if cursor != total:
        errors.append("cut_plan durations must sum to total_duration")
    for shot_id, shot in shot_by_id.items():
        parts = segments.get(shot_id, [])
        duration = shot["end_seconds"] - shot["start_seconds"]
        if (not parts or sum(int(part["duration"]) for part in parts) != duration
                or [part["segment_index"] for part in parts] != list(range(1, len(parts) + 1))
                or any(part["segment_count"] != len(parts) for part in parts)):
            errors.append(f"technical cuts for director shot {shot_id} must exactly cover it with consistent numbering")
    return errors
