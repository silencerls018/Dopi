# 剧宝 · 内置短剧 BOT

来源：https://github.com/zenstory-ai/drama-skills

固定版本：`84434570784b566978bb1b2a997c7440108d6f79`，许可证见 `LICENSE`。
`SOURCE.json` 保存全部 10 个技能、209 个原始文件的 SHA-256；正文、脚本及参考资料保持上游原样。

应用启动时创建固定 BOT `bot-jubao`（名称：剧宝），Profile 为 `oxlyc-bot-jubao`。
技能安装到当前 Hermes 根目录下的 `profiles/oxlyc-bot-jubao/skills/`，
来源记录同时复制为 Profile 内的 `drama-skills-source.json`。
界面不提供删除入口，后端按固定 ID 和 Profile 拒绝删除；允许正常修改名称、模型及人格。
重复启动不会清除会话、记忆和模型设置，并会补回缺失的内置技能文件。

新机器随应用的 `resources/**` 打包规则获取本目录，无需访问 GitHub 即可安装。
首次创建只从新机器当前主 Profile 继承模型配置及本地环境文件，不分发旧机器的凭据和运行数据。
实际媒体生成所需的供应商 adapter 与凭据仍需在使用机器上配置；技能安装不代表供应商服务已接通。

更新方法：用 skill-installer 从上述仓库的明确 commit 安装整个 `skills/` 下的十个技能到暂存目录，
校验上游 Git blob，运行各技能的 `scripts/selftest.py` 后更新本目录以及 `SOURCE.json`。
不得只更新来源版本号而遗漏技能正文或脚本。
