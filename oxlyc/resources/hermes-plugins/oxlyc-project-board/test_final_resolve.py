"""Final complete stub hydration and exact patch recipe."""
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location("crew_revisions_under_test", Path(__file__).with_name("crew_revisions.py"))
revisions = importlib.util.module_from_spec(spec)
spec.loader.exec_module(revisions)


def package():
    unit = {
        "unit_id": "u1",
        "duration_seconds": 4,
        "shot_ids": ["CUT-01"],
        "audible_speaker": "",
        "prompt": "## 模块一：一镜到底形式/Single Take\n### 一镜到底硬性约束/Single Take Strict Constraints\n约束\n### 参考引用/References\n无\n### 剧情概述/Logline\n概述\n### 声音设计/Sound Design\n无背景配乐\n### 空间关系/Spatial Blocking\n空间\n### 动作调度/Subject Choreography\n动作\n### 镜头设计/Camera & Cinematography\n- 镜头时长/Duration：4\n- 光学规格/Lens & Depth：标准\n- 运镜方式/Camera Movement：锁定\n- 表演卡点与情绪/Performance Sync Cue：无\n- 灯光与光影/Lighting & Shadow：自然光",
    }
    return {
        "schema": "final-video-prompts/v3",
        "script_title": "测试",
        "first_actor": "甲",
        "shots": [{"shot_id": "CUT-01", "duration_seconds": 4, "audible_speaker": ""}],
        "variants": {"30s": [unit]},
        "staging_assets": [],
    }


class FinalResolveTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.task = "t_final"
        saved = {"result": package(), "metadata": {}}
        revisions.save_draft(self.root, self.task, saved)
        self.version = revisions.digest(saved)

    def test_patch_recipe_includes_current_version(self):
        saved, recipe = revisions._final_patch_recipe(self.root, self.task)
        self.assertIn(self.version, recipe)
        self.assertIn("crew-draft-patch/v1", recipe)
        self.assertIn('"changes":[]', recipe.replace(" ", ""))

    def test_stub_final_package_hydrates_from_draft(self):
        stub = {"schema": "final-video-prompts/v3", "script_title": "测试", "first_actor": "甲"}
        payload, meta = revisions.resolve_final_submission(self.root, self.task, stub, {}, final_task=True)
        self.assertEqual(payload["variants"]["30s"][0]["unit_id"], "u1")
        self.assertTrue(payload["variants"]["30s"][0]["prompt"].startswith("## 模块一"))

    def test_non_package_summary_gets_exact_recipe(self):
        with self.assertRaises(ValueError) as raised:
            revisions.resolve_final_submission(self.root, self.task, {"summary": "done"}, {}, final_task=True)
        self.assertIn(self.version, str(raised.exception))
        self.assertIn("crew-draft-patch/v1", str(raised.exception))


if __name__ == "__main__":
    unittest.main()
