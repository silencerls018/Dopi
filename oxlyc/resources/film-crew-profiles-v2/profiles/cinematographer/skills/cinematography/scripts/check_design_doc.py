# -*- coding: utf-8 -*-
"""设计稿自查：按生成单元核对时间连续、时长上限与固定文本数量。

用法：
    python check_design_doc.py <设计稿.md>

对象：按提示词模板正文写成的设计稿——每条生成提示词一个单元段，
时间行形如「- 0s–2s（2秒）」，实际运动方式写在镜头运动栏；兼容旧手持句。
正式 payload 不用本脚本，用 precheck_cinematography_payload.py 与
validate_crew_payload.py。

检查项：
1. 每个生成单元从 0s 起按镜头顺序连续累计；单镜 ≤30s；单元合计 ≤30s。
2. 非空镜头运动栏目 = 镜头总数；首帧占位 = 生成单元数；无音乐固定行 = 单元数。
3. 镜头编号（「镜头01 / Shot 01」形式）覆盖 1..N 连续。
   计数只统计含时间行的单元段，说明段里的引用不计入。
退出码：0 全过；1 有问题（逐条列出）；2 用法错误。
"""
import io
import re
import sys

TIME_LINE = re.compile(r"^- (\d+)\s*s\s*[–\-—]\s*(\d+)\s*s\s*（\s*(\d+)\s*秒）", re.M)
SHOT_HEAD = re.compile(r"镜头0?(\d+)\s*/\s*Shot\s*0?(\d+)")
MOVEMENT = re.compile(r"^[ \t]*(?:-[ \t]*)?镜头运动[：:][ \t]*\S[^\n]*$", re.M)
FIRST = re.compile(r"画面起幅首帧参考@首帧图片")
NOMUSIC = re.compile(r"(?:固定要求|固定声音规则 / Fixed Sound Policy)：(?:不要出现音乐，不要配乐|不使用背景音乐或连续配乐)")


def find_units(text):
    """按标题分段后，段内时间再次从 0s 起视为新单元。返回 (units, scope)。"""
    units, scope = [], []
    for sec in re.split(r"\n(?=#{2,4} )", text):
        times = [(int(a), int(b), int(d)) for a, b, d in TIME_LINE.findall(sec)]
        if not times:
            continue
        scope.append(sec)
        cur = []
        for t in times:
            if cur and t[0] == 0 and cur[-1][1] > 0:
                units.append(cur)
                cur = []
            cur.append(t)
        if cur:
            units.append(cur)
    return units, "\n".join(scope)


def main(argv):
    if len(argv) != 2:
        print(__doc__)
        return 2
    text = io.open(argv[1], encoding="utf-8").read()
    units, scope = find_units(text)
    if not units:
        print("未找到任何时间行（形如「- 0s–2s（2秒）」），请确认文件。")
        return 1

    errors = []
    total_shots = 0
    for i, unit in enumerate(units, 1):
        t = 0
        for j, (a, b, d) in enumerate(unit, 1):
            if a != t:
                errors.append(f"单元{i} 第{j}镜：起始 {a}s ≠ 期望 {t}s")
            if b - a != d:
                errors.append(f"单元{i} 第{j}镜：区间 {a}-{b}s ≠ 标注 {d} 秒")
            if not (0 < d <= 30):
                errors.append(f"单元{i} 第{j}镜：时长 {d}s 越界")
            t = b
        total_shots += len(unit)
        mark = "  ⚠ 超30s" if t > 30 else ""
        print(f"单元{i}：{len(unit)} 镜，合计 {t}s{mark}")
        if t > 30:
            errors.append(f"单元{i} 合计 {t}s 超 30s 上限")

    n_movement = len(MOVEMENT.findall(scope))
    n_first = len(FIRST.findall(scope))
    n_music = len(NOMUSIC.findall(scope))
    print(f"镜头总数 {total_shots}；非空镜头运动栏目 {n_movement}（应 {total_shots}）；"
          f"首帧占位 {n_first}（应 {len(units)}）；无音乐固定行 {n_music}（应 {len(units)}）")
    if n_movement != total_shots:
        errors.append("非空镜头运动栏目数量与镜头总数不符（正文每镜一处）")
    if n_first != len(units):
        errors.append("首帧占位数量与生成单元数不符（每条首镜各一处）")
    if n_music != len(units):
        errors.append("无音乐固定行数量与生成单元数不符")

    nums = [int(b) for _, b in SHOT_HEAD.findall(scope)]
    print("镜头编号序列：", nums)
    if nums != list(range(1, total_shots + 1)):
        errors.append(f"镜头编号覆盖异常：{nums}")

    if errors:
        print("\n发现的问题：")
        for e in errors:
            print(" -", e)
        return 1
    print("\n全部通过。")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
