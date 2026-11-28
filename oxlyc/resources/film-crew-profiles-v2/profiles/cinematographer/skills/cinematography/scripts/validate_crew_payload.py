"""校验摄影分组提交前的机械项：覆盖、次序、时长、分组。

用法:
    python validate_crew_payload.py payload.json

payload.json 形如:
{
  "expectedEventIds": ["E01", "E02", ...],
  "shots": [{"id": "S01-1", "parentShotId": "S01", "eventIds": ["E01"], "duration": 6}, ...],
  "groups": [{"id": "g1", "shotIds": ["S01-1", ...]}, ...],
  "continuityGroups": {"E03": "cc-a", "E04": "cc-a"},        # 可选
  "parentContext": {"S01": "ctx-01", "S10": "ctx-02"}         # 可选
}

只做机械项；创作判断（节拍唯一性、空间表述）仍由人核对。
"""
import json
import sys
from collections import Counter

MAX_UNIT = 30


def main(path):
    data = json.loads(open(path, encoding="utf-8").read())
    shots = data["shots"]
    groups = data.get("groups", [])
    expected = data.get("expectedEventIds", [])
    cc = data.get("continuityGroups", {})
    pctx = data.get("parentContext", {})
    errs, warns = [], []

    ids = [s["id"] for s in shots]
    if len(ids) != len(set(ids)):
        errs.append("镜头 id 有重复")
    for s in shots:
        if not isinstance(s["id"], str):
            errs.append("id 必须是字符串: %r" % (s["id"],))
        d = s["duration"]
        if not isinstance(d, int) or isinstance(d, bool) or d <= 0:
            errs.append("%s duration 必须是正整数秒: %r" % (s["id"], d))
        elif d > MAX_UNIT:
            errs.append("%s 单镜 %d 秒 > %d，需要设计安全交接" % (s["id"], d, MAX_UNIT))

    # 同一父镜头连续排列；只有显式导演序列才能判断叙事顺序。
    parent_order = []
    for shot in shots:
        parent = shot["parentShotId"]
        if not parent_order or parent_order[-1] != parent:
            if parent in parent_order:
                errs.append("父镜头被不相邻地重复引用: %s" % parent)
            parent_order.append(parent)
    expected_parents = data.get("expectedParentIds")
    if expected_parents is not None and parent_order != expected_parents:
        errs.append("父镜头次序与导演顺序不一致: %s" % parent_order)

    # 事件覆盖
    flat = [e for s in shots for e in s["eventIds"]]
    if len(flat) != len(set(flat)):
        errs.append("表演事件重复引用")
    if expected:
        if flat != expected:
            miss = [e for e in expected if e not in flat]
            dup = [e for e, n in Counter(flat).items() if n > 1]
            errs.append("事件覆盖不符：缺失=%s 重复=%s 顺序%s"
                        % (miss, dup, "一致" if sorted(flat) == sorted(expected) else "不一致"))

    # 分组
    dur = {s["id"]: s["duration"] for s in shots}
    shot_parent = {s["id"]: s["parentShotId"] for s in shots}
    in_groups = [i for g in groups for i in g["shotIds"]]
    if in_groups != ids:
        extra = [i for i, n in Counter(in_groups).items() if n > 1]
        errs.append("分组未按原顺序恰好覆盖每个镜头一次：重复=%s 遗漏=%s"
                    % (extra, [i for i in ids if i not in in_groups]))

    gsum, gctx = {}, {}
    for g in groups:
        tot = sum(dur.get(i, 0) for i in g["shotIds"])
        gsum[g["id"]] = tot
        ctxs = {pctx.get(shot_parent.get(i)) for i in g["shotIds"]}
        ctxs.discard(None)
        gctx[g["id"]] = ctxs
        if tot > MAX_UNIT:
            errs.append("%s 共 %d 秒 > %d" % (g["id"], tot, MAX_UNIT))
        if len(ctxs) > 1:
            errs.append("%s 跨了多个 contextId: %s" % (g["id"], sorted(ctxs)))

    # continuityGroup 不跨生成单元
    if cc:
        for eid, cg in cc.items():
            home = {g["id"] for g in groups if any(eid in s["eventIds"] for s in shots if s["id"] in g["shotIds"])}
            other = {g["id"] for g in groups
                     for s in shots if s["id"] in g["shotIds"]
                     for e in s["eventIds"] if cc.get(e) == cg}
            if len(home | other) > 1:
                errs.append("continuityGroup %s 跨生成单元: %s" % (cg, sorted(home | other)))

    # 相邻同语境两组 ≤30 却分开 -> 需要 splitReason
    gids = [g["id"] for g in groups]
    for a, b in zip(gids, gids[1:]):
        if gctx.get(a) and gctx.get(a) == gctx.get(b) and gsum[a] + gsum[b] <= MAX_UNIT:
            bg = next(g for g in groups if g["id"] == b)
            if not bg.get("splitReason"):
                warns.append("%s+%s=%d 秒 ≤%d 却分开，且后组无 splitReason"
                             % (a, b, gsum[a] + gsum[b], MAX_UNIT))

    print("组时长:", ", ".join("%s=%d" % (g, gsum[g]) for g in gids))
    print("总时长:", sum(gsum.values()), "秒；镜头数:", len(shots), "；组数:", len(groups))
    for w in warns:
        print("WARN:", w)
    for e in errs:
        print("ERROR:", e)
    print("RESULT:", "PASS" if not errs else "FAIL")
    return 1 if errs else 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
