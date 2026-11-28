from tools.crew_professional_language import professional_handoff_issues


BODY = "professional_language: zh-CN+en"


def test_professional_camera_locked_off_and_missing_source():
    result = {
        "status": "complete",
        "camera": {"aspect_ratio": "画幅比例/aspect ratio：16:9", "aspect_ratio_basis": "用户锁定横版",
                   "composition": "构图/composition：人物居左，右侧留白", "movement": "固定机位/locked-off：让退步显露疏离"},
        "optics": {"diagonal_fov": "对角视场角/diagonal field of view：46°"},
        "focus_depth": "焦点/focus：眼睛；景深/depth of field：门框可辨认",
        "cuts": [{"camera": {"framing": "中景/medium shot：人物居左", "movement": "固定机位/locked-off：保留空间距离"},
                  "movement_rationale": "关键戏剧节拍/key dramatic beat：退步改变关系"}],
    }
    assert professional_handoff_issues(BODY, "cinematographer", result) == []
    result["camera"]["aspect_ratio_basis"] = ""
    result["cuts"][0]["camera"]["framing"] = "中景"
    assert [x["path"] for x in professional_handoff_issues(BODY, "cinematographer", result)] == [
        "camera.aspect_ratio_basis", "cuts[0].camera.framing"]


def test_professional_light_hold_requires_source_and_visible_result():
    result = {
        "status": "complete", "motivation": "光源动机/lighting motivation：窗光", "key_direction": "光向/light direction：左侧",
        "quality_contrast": "柔光/soft light，光比/lighting ratio：2:1", "exposure": "曝光/exposure：保留眼睛细节",
        "color_temperature": "色温/color temperature：5600K", "cuts": [{"key_direction": "光向/light direction：左侧", "exposure": "曝光/exposure：不变"}],
        "dramatic_change_assessments": [{"recommendation": "hold", "reason": "保持稳定/hold：让退步成为唯一变化",
            "motivated_source": "窗光/window light：天气不变", "visible_change": "保持稳定/hold：面部亮度与阴影边缘不变"}],
    }
    assert professional_handoff_issues(BODY, "gaffer", result) == []
    assert result["dramatic_change_assessments"][0]["recommendation"] == "hold"
    result["dramatic_change_assessments"][0]["motivated_source"] = "stable"
    assert [x["path"] for x in professional_handoff_issues(BODY, "gaffer", result)] == [
        "dramatic_change_assessments[0].motivated_source"]


def test_professional_language_keeps_legacy_and_decision_requests_usable():
    assert professional_handoff_issues("", "gaffer", {"status": "complete"}) == []
    assert professional_handoff_issues(BODY, "gaffer", {"status": "needs_director_decision"}) == []
