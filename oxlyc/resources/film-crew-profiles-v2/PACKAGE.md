# AI 虚拟剧组多智能体工业化视听编译系统工程手册 (v3.0 Industrial Standard)

这是 **oxlyc + Hermes 内置 Film Crew Profiles v3.0 工业级标准**。
系统遵循“资产与动态解耦、心理与文学去魅、台词跨镜头有序顺承、空间与空气介质 4 维物理实体化、以剪辑接戏与卡点为终局”五大核心设计哲学。

## 核心岗位与工作流拓扑
1. **美术指导 / 资产工程 Master (`production-designer`)**：
   - 资产前置与实体解耦：角色资产（三视图、18%中性灰底、85mm定焦、绝对中性表情）、场景资产（无人物空镜底图，24mm透视，ESTABLISHING/WORKING_AREA/REVERSE_ANGLE三机位）、道具资产（纯色底微距100mm）。
   - 四级命名体系：`ASSET_TYPE_NAME_SCENE_EPISODE_STATE`。
2. **电影导演与场面调度总监 Master (`film-director`)**：
   - 单场视听模态与风格反差确立；
   - 剧本显性特征扫描引擎（提问权倒挂、话语密度断崖、惯性动作骤停、垂直位势突变、视线控制权丧失）；
   - 六大戏剧节拍（蓄势 P1、超载停顿 P0、转折 P0、高潮 P0、假释压 P1、常态推进 P2）与单一动作法则（及物动词驱动）；
   - 跨镜头台词流转切片（长台词按动作节拍切片顺承分配到各个镜头，无对白反应镜头标注）；
   - 空间调度、180° 轴线与多方动态视线三角（Screen-Left/Center/Screen-Right，FG/MG/BG，接戏截面）。
3. **摄影指导、运镜动力学与空间介质光学设计 Master (`cinematographer`)**：
   - 工业级四大类标准运动词典（轴向旋转、空间位移、光学变焦、机械复合特种）；
   - 大师视听心理范式（大卫·芬奇低速线性推镜、韦斯·安德森/奉俊昊对称死寂锁死、克里斯托弗·诺兰贴身IMAX OTS/荷兰角、昆汀/维伦纽瓦低仰角Trunk Shot/360°环运/Crash Zoom）；
   - 空间与空气介质 4 维物理与光学解构引擎（悬浮物 Particulate、光学交互 Optical Interplay、动力学 Dynamics、空间景深层次 Depth & Falloff）；
   - 毫秒级表演卡点单（Cue Sheet），交付 `atmospheric_medium` (中文文学描摹) + `medium_prompt_chunk` (英文修饰词组)。
4. **表演指导 / 生理微表情与生物力学 Master (`gaffer` 席位)**：
   - 潜台词到解剖动词映射字典（去文学化，咬肌、吞咽、瞳孔、眨眼、下巴、鼻翼）；
   - 调度位移与微动作解耦（In Transit 仅体态步伐，Settled at Mark 启动身体阻尼）；
   - 强制身体阻尼锁定指令（`while the neck, shoulders, and torso remain completely frozen in rigid stillness.`，防止 AI 视频全身蠕动变形）；
   - 动作时间戳标定（$T_{start}, T_{trigger}, T_{end}$），供摄影指导对齐卡点。
5. **确定性装配器 (Program Assembly)**：
   - 读取同轮导演、表演、摄影的正式看板结果，按程序内 SWS 08【多镜头/一镜到底】模板组装 `final-video-prompts/v3`；美术资产另由本地画布消费，最终提示词用稳定 `@资产名` 引用。

任务标识保持 `creative_workflow: director-acting-dp/v1`，数据交换契约遵循 v3.0 工业级规范。
