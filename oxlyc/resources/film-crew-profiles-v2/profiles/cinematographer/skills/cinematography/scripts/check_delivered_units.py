# -*- coding: utf-8 -*-
"""交付后读回组装正文并机械审计（摄影岗）。

用法:
    python check_delivered_units.py <crew-delivery回执.json>

回执常因体积被落盘（spillover 文件），直接传那个路径。按单元核对：
首帧占位 = 1、非空镜头运动栏目 = 该单元镜数、无音乐行 = 1、时间行从 0s 连续且合计 = 单元时长，
并数出模板拼接产生的标点叠字（。；／。。）与“落幅是”前缀重复，都应为 0。
"""
import json
import re
import sys

MOVEMENT = re.compile(r"^[ \t]*-[ \t]*镜头运动[：:][ \t]*\S[^\n]*$", re.M)
NOMUSIC = "不要出现音乐，不要配乐"
TIME = re.compile(r"- (\d+)s–(\d+)s（(\d+)秒）")
SHOT_HEAD = re.compile(r"^镜头\d+ / Shot \d+", re.M)
MAX_UNIT = 30


def main(path):
    d = json.loads(open(path, encoding="utf-8").read())
    print("status=%s saved=%s" % (d.get("status"), d.get("saved")))
    print("savedPath=%s" % d.get("savedPath"))
    print("handoffId=%s" % d.get("handoffId"))
    issues = d.get("issues") or []
    print("issues=%d %s" % (len(issues), json.dumps(issues, ensure_ascii=False)[:400]))
    print("waitingAssets=%s" % json.dumps(d.get("waitingAssets"), ensure_ascii=False)[:300])
    print("nodeIds=%s" % json.dumps(d.get("nodeIds"), ensure_ascii=False))
    print("deliveredUnits=%s" % d.get("deliveredUnits"))

    units = d.get("units") or []
    if units and all(isinstance(u, str) for u in units):
        print("\nWARN: units 只有 id 字符串，没有组装正文，本脚本无正文可审；"
              "改用 oxlyc_crew_status 读回已保存正文。")
        return 0

    bad = 0
    print("\n%-7s %4s %5s %5s %5s %5s %5s %4s %4s %5s" %
          ("unit", "dur", "shots", "time", "move", "first", "music", "。；", "。。", "落幅是"))
    for u in units:
        if not isinstance(u, dict):
            print("WARN: units 里出现非对象条目: %r" % (u,))
            continue
        uid = u.get("id")
        dur = u.get("duration")
        p = u.get("prompt") or ""
        heads = len(SHOT_HEAD.findall(p))
        times = [(int(a), int(b), int(c)) for a, b, c in TIME.findall(p)]
        ok_time = bool(times)
        prev = 0
        for a, b, c in times:
            if a != prev or b - a != c or c <= 0 or c > MAX_UNIT:
                ok_time = False
            prev = b
        if len(times) != heads or sum(c for _, _, c in times) != dur or not isinstance(dur, (int, float)) or not 0 < dur <= MAX_UNIT:
            ok_time = False
        movement = len(MOVEMENT.findall(p))
        first = p.count("首帧图片")
        music = p.count(NOMUSIC) + p.count("不使用背景音乐或连续配乐")
        art1 = p.count("。；")
        art2 = p.count("。。")
        art3 = p.count("落幅是")
        flag = ""
        if (heads == 0 or movement != heads or first != 1 or music != 1
                or art1 or art2 or art3 or not ok_time):
            flag = "   <== 需修"
            bad += 1
        print("%-7s %4s %5s %5s %5s %5s %5s %4s %4s %5s%s" %
              (uid, dur, heads, "OK" if ok_time else "BAD", movement, first, music, art1, art2, art3, flag))

    print("\nAUDIT: %s（%d 单元，%d 个需修）" % ("PASS" if not bad and units else "FAIL", len(units), bad))
    return 0 if not bad and units else 1


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(sys.argv[1]))
