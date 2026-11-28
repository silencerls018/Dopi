# 素材刷新阻塞主进程：第一阶段修复

## 证据与边界

用户提供的 Trace-20260908T011747.json.gz 中，两段 CrBrowserMain RunTask 为1782.646ms、1770.262ms，采样栈主要为 listProjectAssets/readAssetSidecarMeta/readFileSync。生成结果 importRemoteAsset 下载后调用 writeAsset，同步写原件/sidecar，再 broadcastAssetsUpdated；renderer 素材订阅收到更新会扫描。这证明该路径有实际阻塞，不证明当前所有拖动卡顿都只有这一个原因。

## 本次改动

- UI 的 oxlyc:assets:list 改接 listProjectAssetsAsync。
- asyncAssetScan 用 fs.promises 递归遍历、读取 stat 和 sidecar；逐文件异步，限制磁盘并发，给输入及其他 IPC 留出执行机会。不读媒体原件，不生成缩略图。
- 同步 API 保留供现有启动演示种子调用，未改写原有导入/保存/去重逻辑。
- 保留素材 DTO、排序、分类过滤、分页游标、缺失/损坏 sidecar 降级行为。
- 正常/性能模式共用此接口；不关闭素材库、不关闭日志、不吞掉主进程错误作为修复。

仍未处理：每页重复遍历、订阅重挂载重扫、项目清单/根目录发现的同步工作、下载原件同步落盘、排序及 renderer 合并开销。不要声称已全面异步或已彻底解决拖动卡顿。后续可分别验证分页快照、增量刷新及下载写盘；必须处理变更失效与重复下载竞态，不能直接把 writeFileSync 换成 await 而忽略原有去重原子性。

## 验证及恢复

相关14个测试文件90项测试通过。新增测试将新旧接口的完整结果、顺序、分页、过滤逐项比较，并验证扫描期间 setImmediate 可执行且扫描器不调用同步目录/stat/文件读取。Renderer 类型检查通过；Electron 编译首次发现 Stats 返回类型声明过宽，收窄为普通 Stats 后编译通过。

备份：C:/AI/newoxlyc/.backups/asset-scan-async-20260908。备份用于对照，工作区有其他改动，不能整文件覆盖回滚。恢复本项只需把 main 的素材列表 handler 改回 listProjectAssets；保留其余修改。需完整重启软件以加载新的主进程代码；不必重启电脑。
