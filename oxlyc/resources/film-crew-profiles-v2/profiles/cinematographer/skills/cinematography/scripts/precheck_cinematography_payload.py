# -*- coding: utf-8 -*-
"""提交前自查：摄影 payload 的字段非空、整数秒、父镜头次序、分组覆盖，并跑机械校验。

用法:
    python precheck_cinematography_payload.py payload.json [extras.json]

payload.json = 去掉上层包装、直接看 oxlyc_submit_crew 的 shots 内容。
    {"planVersion":"v1","actingRevision":2,
     "shots":[{"id":"S01c1","parentShotId":"S01","eventIds":["S01"],"duration":6,
               "lens":"...","framing":"...","foreground":"...","midground":"...",
               "background":"...","movement":"...","endFraming":"...","sound":"...",
               "lighting":"...","lightingChange":"..."}],
     "groups":[{"id":"g1","shotIds":["S01c1"]}]}

extras.json（可选，用于语境与 continuity 检查）:
    {"expectedEventIds":["S01",...],"continuityGroups":{"S07-b":"cg-entry"},
     "parentContext":{"S01":"ctx-a"}}

本脚本把 extras 合并进临时校验 JSON，再调用同目录的
validate_crew_payload.py。只需要字段自查时可不传 extras。
"""
import json
import os
import subprocess
import sys
import tempfile

MAX_UNIT = 30
REQUIRED = ["id", "parentShotId", "eventIds", "duration", "lens", "framing",
            "foreground", "midground", "background", "movement", "endFraming",
            "sound", "lighting", "lightingChange"]


def main(payload_path, extras_path=None):
    payload = json.loads(open(payload_path, encoding="utf-8").read())
    shots = payload["shots"]
    groups = payload.get("groups", [])
    errs = []

    # 1) 字段非空 + 字符串 id + 正整数秒
    for s in shots:
        for k in REQUIRED:
            v = s.get(k)
            if v is None or (isinstance(v, str) and not v.strip()) or (isinstance(v, list) and not v):
                errs.append("%s 缺字段或为空: %s" % (s.get("id"), k))
        if not isinstance(s.get("id"), str):
            errs.append("id 必须是字符串: %r" % (s.get("id"),))
        d = s.get("duration")
        if not isinstance(d, int) or isinstance(d, bool) or d <= 0:
            errs.append("%s duration 必须是正整数秒: %r" % (s.get("id"), d))
        elif d > MAX_UNIT:
            errs.append("%s 单镜 %d 秒 > %d，需设计安全交接" % (s.get("id"), d, MAX_UNIT))
    ids = [s["id"] for s in shots]
    if len(ids) != len(set(ids)):
        errs.append("镜头 id 有重复")

    # 缺字段时先报告，不让后续索引报错掩盖真正原因。
    if errs:
        for error in errs:
            print("ERROR:", error)
        return 1

    # 3) 分组覆盖 + 组时长
    dur = {s["id"]: s["duration"] for s in shots}
    in_group = [i for g in groups for i in g["shotIds"]]
    if sorted(in_group) != sorted(ids):
        errs.append("分组未恰好覆盖每个镜头一次：重复=%s 遗漏=%s"
                    % (sorted({i for i in in_group if in_group.count(i) > 1}),
                       [i for i in ids if i not in in_group]))
    print("镜头数:", len(shots), " 组数:", len(groups),
          " 总秒:", sum(dur.values()))
    for g in groups:
        tot = sum(dur.get(i, 0) for i in g["shotIds"])
        if tot > MAX_UNIT:
            errs.append("%s 共 %d 秒 > %d" % (g["id"], tot, MAX_UNIT))
        print("  %s %2d秒 %d镜 %s" % (g["id"], tot, len(g["shotIds"]), g.get("splitReason", "")))

    # 4) 合并 extras 后跑机械校验
    check = {"expectedEventIds": [], "shots":
             [{"id": s["id"], "parentShotId": s["parentShotId"],
               "eventIds": s["eventIds"], "duration": s["duration"]} for s in shots],
             "groups": groups}
    if extras_path:
        check.update(json.loads(open(extras_path, encoding="utf-8").read()))

    validator = os.path.join(os.path.dirname(os.path.abspath(__file__)),
                             "validate_crew_payload.py")
    with tempfile.NamedTemporaryFile(mode="w", encoding="utf-8", suffix=".json", delete=False) as stream:
        json.dump(check, stream, ensure_ascii=False)
        check_path = stream.name
    try:
        r = subprocess.run([sys.executable, validator, check_path], capture_output=True, text=True)
    finally:
        os.unlink(check_path)
    if r.returncode:
        errs.append("机械校验未通过")
    print(r.stdout.strip())
    if r.stderr.strip():
        print(r.stderr.strip())

    for e in errs:
        print("ERROR:", e)
    print("SELFCHECK:", "PASS" if not errs else "FAIL")
    return 0 if not errs else 1


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None))
