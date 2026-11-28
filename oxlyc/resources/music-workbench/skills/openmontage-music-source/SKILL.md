---
name: openmontage-music-source
description: OpenMontage 电影管线中与音乐研究、提案、节拍和素材获取有关的原版规则索引；不包含摄影、灯光、美术、剪辑或混音。
---

# OpenMontage 原版音乐规则索引

> 旧版摘要索引，仅保留来源追溯，不再作为执行提示词加载。当前实现通过 `skill-runtime.js` 从 `official/skills/pipelines/cinematic/` 的固定版本官方正文读取对应章节；实际执行情况以工作台的执行记录为准。

本文件不是新的自创流程。它把 OpenMontage 原版多个角色文件里与“从剧本确定并寻找音乐”直接相关的规则集中列出，供本小程序调用和查看。原项目采用 AGPL-3.0 许可证。

## Research Director 原版要求

- 研究输出记录 music mood direction、energy / texture、关键 sound-design notes，以及成片更偏 dialogue-driven 还是 music-driven。
- 来源：<https://github.com/calesthio/OpenMontage/blob/main/skills/pipelines/cinematic/research-director.md>

## Proposal Director 原版要求

- 音频方向进入提案和 mood board；形成至少三个真正不同的概念方向。
- 在昂贵的素材获取或生成之前，必须先经过用户批准。
- 来源：<https://github.com/calesthio/OpenMontage/blob/main/skills/pipelines/cinematic/proposal-director.md>

## Script Director 原版要求

- 按 hook、escalation、reveal、landing 建立节拍；较长内容可加入 midpoint。
- 交接信息包含 beat_map、music_turns、silence_windows。
- 来源：<https://github.com/calesthio/OpenMontage/blob/main/skills/pipelines/cinematic/script-director.md>

## Asset Director 原版要求

- 优先使用用户已经批准并提供的音乐素材，并实际抽样检查。
- 搜索路径优先尝试 pixabay_music；Freesound 用于 cues / ambience；只有搜索不能满足 brief 时才使用 music_gen。
- 候选与已批准方向的 mood、energy 和 beat plan 相符；被拒绝后调整参数，最多重试三轮。
- 生成前说明 tool、provider、model / mode 和选择原因。某条路径失败时不得静默换供应商，应停下说明并让用户决定。
- 来源：<https://github.com/calesthio/OpenMontage/blob/main/skills/pipelines/cinematic/asset-director.md>

## 本程序不采用的后续环节

OpenMontage 的 edit / compose 阶段负责剪辑、混音、对白清晰度和成片导出；这些不属于本小程序。

许可证：<https://github.com/calesthio/OpenMontage/blob/main/LICENSE>
