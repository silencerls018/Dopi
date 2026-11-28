"""Opt-in bilingual answers for the existing Oxlyc crew handoff contract."""
from __future__ import annotations

import re
from typing import Any


PROFESSIONAL_LANGUAGE_MARKER = re.compile(r"^\s*professional_language:\s*zh-CN\+en\s*$", re.MULTILINE)
LIGHTING_ASSESSMENT_HEADING = "【关键戏剧节拍的灯光评估 / Lighting Assessment for Key Dramatic Beats】"
_PAIRED_TERM = re.compile(r"[\u3400-\u9fff][^\r\n/／]{0,30}[/／]\s*[A-Za-z][A-Za-z -]*")


def professional_handoff_issues(body: str, role: str, result: dict[str, Any]) -> list[dict[str, str]]:
    """Validate answer presence/pairing, without pretending to judge creative merit."""
    if not PROFESSIONAL_LANGUAGE_MARKER.search(body or "") or result.get("status") != "complete":
        return []
    issues: list[dict[str, str]] = []

    def require_answer(path: str, paired: bool = True) -> None:
        value: Any = result
        for key in re.sub(r"\[(\d+)\]", r".\1", path).split("."):
            if isinstance(value, dict):
                value = value.get(key)
            elif isinstance(value, list) and key.isdigit() and int(key) < len(value):
                value = value[int(key)]
            else:
                value = None
        if not isinstance(value, str) or not value.strip() or (paired and not _PAIRED_TERM.search(value)):
            issues.append({"path": path, "message": (
                "必须用中文/English 专业术语写具体选择及可见结果；不能只写空泛形容词或英文 API 键"
                if paired else "必须说明画幅设定来源及理由；用户/UI 已锁定时不得擅改，未知时明确建议或缺失"
            )})

    cuts = result.get("cuts") if isinstance(result.get("cuts"), list) else []
    if role == "cinematographer":
        for field in ("camera.aspect_ratio", "camera.composition", "camera.movement", "optics.diagonal_fov", "focus_depth"):
            require_answer(field)
        require_answer("camera.aspect_ratio_basis", False)
        for index in range(len(cuts)):
            for field in ("camera.framing", "camera.movement", "movement_rationale"):
                require_answer(f"cuts[{index}].{field}")
    elif role == "gaffer":
        for field in ("motivation", "key_direction", "quality_contrast", "exposure", "color_temperature"):
            require_answer(field)
        for index in range(len(cuts)):
            for field in ("key_direction", "exposure"):
                require_answer(f"cuts[{index}].{field}")
        assessments = result.get("dramatic_change_assessments")
        for index in range(len(assessments) if isinstance(assessments, list) else 0):
            for field in ("reason", "motivated_source", "visible_change"):
                require_answer(f"dramatic_change_assessments[{index}].{field}")
    return issues
