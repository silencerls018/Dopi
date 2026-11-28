from __future__ import annotations
import hashlib, json, re, sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
manifest = json.loads((root / "audit/coverage-manifest.json").read_text(encoding="utf-8"))
checks, failures = [], []
def check(name, condition, detail=""):
    checks.append(name)
    if not condition: failures.append(f"{name}: {detail}")

for src in manifest["sources"]:
    original = root / src["original_copy"]
    raw = original.read_bytes()
    # Git may materialize tracked Markdown as CRLF on Windows. The manifest
    # records canonical LF bytes, so provenance checks must normalize only the
    # transport newline without changing source content.
    canonical_raw = raw.replace(b"\r\n", b"\n")
    check(f"hash:{src['source']}", hashlib.sha256(canonical_raw).hexdigest() == src["source_sha256"])
    text = canonical_raw.decode("utf-8-sig")
    lines = text.splitlines(keepends=True)
    check(f"line-count:{src['source']}", len(lines) == src["line_count"])
    covered, rebuilt = [], []
    for item in sorted(src["assignments"], key=lambda x: x["start_line"]):
        start, end = item["start_line"], item["end_line"]
        covered.extend(range(start, end + 1))
        expected = "".join(lines[start-1:end])
        if item.get("status") == "retired":
            # Provenance stays in the hashed original; retirement must not require
            # restoring an obsolete chunk to the active skill tree.
            retired = item["retired_reference_file"]
            check(f"retired-absent:{retired}", not (root / retired).exists())
            actual = expected
        else:
            actual = (root / item["reference_file"]).read_text(encoding="utf-8")
            check(f"chunk:{item['reference_file']}", actual == expected)
        rebuilt.append(actual)
    check(f"coverage:{src['source']}", covered == list(range(1, len(lines)+1)), "gap, overlap, or disorder")
    check(f"reconstruction:{src['source']}", "".join(rebuilt) == text)

if "--provenance-only" in sys.argv:
    # The remaining checks below describe historical workflow contracts.
    # This mode validates source history and retirement without packaging them.
    print(f"{'PASS' if not failures else 'FAIL'}: {len(checks)} provenance checks, {len(failures)} failures")
    if failures: print("\n".join(failures))
    sys.exit(1 if failures else 0)

skills = list((root / "profiles").glob("*/skills/*/SKILL.md"))
check("skill-count", len(skills) >= 6, str(len(skills)))
routed_refs = set()
for path in skills:
    data = path.read_text(encoding="utf-8")
    match = re.match(r"^---\n(.*?)\n---\n", data, re.S)
    check(f"frontmatter:{path.relative_to(root)}", bool(match))
    if match:
        vals = dict(line.split(":", 1) for line in match.group(1).splitlines() if ":" in line)
        name = vals.get("name", "").strip()
        desc = vals.get("description", "").strip()
        check(f"skill-name:{name}", name == path.parent.name)
        check(f"description:{name}", bool(desc), desc)
    refs = re.findall(r"`(references/[^`]+)`", data)
    for ref in refs:
        check(f"routed:{path.parent.name}/{ref}", (path.parent / ref).is_file())
        routed_refs.add((path.parent / ref).relative_to(root).as_posix())

# Historical source chunks may live under audit/retired-references; their byte
# equality and complete coverage are checked above. Active skill references
# only need to resolve to current files.

profiles = {p.name for p in (root / "profiles").iterdir() if p.is_dir()}
check("profile-set", profiles == {"film-director", "screenwriter", "cinematographer", "production-designer", "gaffer"}, str(profiles))
expected_load = {
    "film-director": "film-directing",
    "cinematographer": "cinematography",
    "production-designer": "production-design",
    "gaffer": "film-lighting",
}
for profile, loaded in expected_load.items():
    cfg = (root / f"profiles/{profile}/config.yaml").read_text(encoding="utf-8")
    check(f"config-toolsets:{profile}", "  - kanban" in cfg and "  - file" in cfg)
    check(f"config-always-load:{profile}", f"    - {loaded}" in cfg)
    check(f"config-no-credentials:{profile}", not any(x in cfg for x in ["Authorization", "token:", "base_url", "mcp_servers", "a2a_agents"]))

director_cfg = (root / "profiles/film-director/config.yaml").read_text(encoding="utf-8")
check("acting-not-always-load", "- acting-direction" not in director_cfg)
check("tig-not-always-load", "- tig-blocking-map" not in director_cfg)
director = (root / "profiles/film-director/skills/film-directing/SKILL.md").read_text(encoding="utf-8")
director_references = root / "profiles/film-director/skills/film-directing/references"
director_bundle = "\n".join([
    director,
    *(
        (director_references / name).read_text(encoding="utf-8")
        for name in [
            "root-plan.md", "root-dispatch.md", "final-delivery.md", "revisions.md",
            "director-performance-contract.md", "director-blocking-map.md",
            "08-template-router.md", "08-template-A-single-take.md", "08-template-B-multi-shot.md",
        ]
    ),
])
for token in [
    "cinematographer", "production-designer", "gaffer", "parents",
    "performance_required", "director-performance-contract.md", "kanban_complete",
    "format_mode", "total_duration", "cut_plan",
    "crew-brief/v3", "director-plan/v1", "performance_blocks",
    "coverage_plan", "director_shot_plan", "stage: root_orchestration", "stage: final_synthesis",
    "只创建一张", "brief_hash",
    "final-video-prompts/v3", "30 秒版", "zh-CN",
    "director-blocking-map.md", "blocking-map-spec/v1",
    "staging_assets", "production-design-canvas/v1",
]:
    check(f"director-contract:{token}", token in director_bundle)
for schema in ["cinematography-handoff/v2", "lighting-handoff/v2", "production-design-canvas/v1"]:
    check(f"director-schema:{schema}", schema in director_bundle)
acting = (root / "profiles/film-director/skills/film-directing/references/director-performance-contract.md").read_text(encoding="utf-8")
check("acting-schema", "acting-direction-handoff/v2" in acting)
tig = (root / "profiles/film-director/skills/film-directing/references/director-blocking-map.md").read_text(encoding="utf-8")
for token in [
    "blocking-map-spec/v1", "source_reference_tag", "staging_reference_tag",
    "sourceReferenceTags", "源帧", "站位图", "不要求美术转抄",
]:
    check(f"tig-contract:{token}", token in tig)
for rel, schema in [
    ("profiles/cinematographer/skills/cinematography/SKILL.md", "cinematography-handoff/v2"),
    ("profiles/gaffer/skills/film-lighting/SKILL.md", "lighting-handoff/v2"),
]:
    data = (root / rel).read_text(encoding="utf-8")
    check(f"specialist-schema:{schema}", schema in data)
    check(f"specialist-completes:{schema}", "kanban_complete" in data)
    check(f"specialist-no-final:{schema}", "不写最终提示词或文件" in data)
    for token in [
        "root_task_id", "task_id", "brief_id", "brief_hash", "task_kind",
        "format_mode", "total_duration", "cuts", "director_decisions_needed",
        "decision_id", "metadata", "完整 JSON", "不得增删 CUT",
    ]:
        check(f"specialist-cut-contract:{schema}:{token}", token in data)

production = (root / "profiles/production-designer/skills/production-design/SKILL.md").read_text(encoding="utf-8")
for token in [
    "production-design-canvas/v1", "asset_groups", "parentGroup", "groupKey",
    "assetId", "aspect_ratio", "kanban_complete", "本地画布", "不向导演提交美术方案",
    "不得调用 TIG 技能或承接 staging 节点",
]:
    check(f"production-canvas:{token}", token in production)
check("production-no-director-handoff", "production-design-handoff/v2" not in production)

total_lines = sum(src["line_count"] for src in manifest["sources"])
report = ["# Validation report", "", f"Result: {'PASS' if not failures else 'FAIL'}", "", f"Checks: {len(checks)}", f"Failures: {len(failures)}", f"Original source lines covered exactly once: {total_lines}", "", "## Scope", "", "- Exact source bytes, hashes, line counts, unique coverage, chunk equality, and full reconstruction.", "- Profile/skill layout, frontmatter, reference routing, department schemas, and completion duties.", "- Director orchestration, internal performance and blocking references, and the 30-second final-video-prompts/v3 contract.", "- Clean configs contain no copied API, MCP, or A2A credentials.", "", "## Runtime boundary", "", "This is an offline package validation. Runtime contract validation, exporter retries, model credentials, and a live dispatcher are covered by application/Hermes tests and still require a target-instance smoke test."]
if failures:
    report += ["", "## Failures", ""] + [f"- {x}" for x in failures]
(root / "audit/validation-report.md").write_text("\n".join(report) + "\n", encoding="utf-8")
# Do not publish a second, stale copy of the profiles or their audit archives.
# Application provisioning and restore read the current profiles directory.
print(f"{'PASS' if not failures else 'FAIL'}: {len(checks)} checks, {len(failures)} failures")
if failures:
    print("\n".join(failures))
    sys.exit(1)
