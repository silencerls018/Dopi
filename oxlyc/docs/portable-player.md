# Dopi Player 独立版

## 使用

成品位于 `oxlyc/release/player/`。每个平台只需拿对应的一个文件。`.sha256` 只用于校验，播放时不需要。

- Windows x64 用户双击 `Dopi-Player-1.0.0-win-x64.exe`，也可将一个本地音频文件或文件夹拖到图标上。播放器已经打开时，文件会交给现有窗口。
- Apple 芯片用 `Dopi-Player-1.0.0-mac-arm64.app.zip`，Intel 用 `Dopi-Player-1.0.0-mac-x64.app.zip`。在 macOS 13 或更新系统上解压后打开 `Dopi Player.app`，保留完整应用包。
- 这批 Windows 文件没有发行者数字签名。Mac 应用使用临时签名，未经 Apple 公证。系统可能会提示风险或阻止启动。Mac 包已做结构校验，仍需在对应硬件上实测，正式分发前应完成平台签名和公证。

播放器不需要 Dopi、网络账号、另装解码器或开发工具。它不启动画布，也不从音乐工作台读取收藏。可在右上角切换中文和英语。波形区与列表不再显示大焦点框，使用键盘时用短线指示当前区域。

Windows EXE 每次在系统临时目录释放运行环境，约需 470 MiB 空间。部分格式另需临时解码空间。正常退出会清理本次临时运行文件和转码文件。首次打开可能需要几秒。程序只在内存中保留最近 32 首的波形，原始音频不会因播放而被改写。

语言、音量、书签及上次目录保存在当前系统用户的独立配置中。Windows 默认在 `%APPDATA%\Dopi Player\local-player`，macOS 默认在 `~/Library/Application Support/Dopi Player/local-player`。如果移动 EXE，原先手动创建的系统快捷方式不会自动跟随。

## 构建与验收

在 `oxlyc` 目录使用项目锁定的 Node 和 pnpm 依赖。发布前运行 `pnpm test:packaging`。独立版单独构建，不会将整个工作台打进安装包。构建缓存放在 `.artifacts/portable-player/`。

### Windows x64

在 Windows 上执行 `pnpm run dist:player`。首次构建需联网下载已锁定校验值的 Electron 45.8.2 与 FFmpeg 9.1 系列共享库构建，使用系统 curl.exe 和 tar.exe。构建脚本会核验运行文件清单、隐私规则、许可证、编码工具及输出摘要。发布时保留第三方许可和源码说明。

按命令输出末尾提供的实际路径运行以下验收。测试使用独立的用户配置、临时目录与系统 PATH，单独复制 EXE 到有空格和中文的目录。第二个参数仅用于生成测试素材。

```powershell
node tests/ux/music-player-portable.e2e.mjs "<EXE 绝对路径>" "<本次构建目录>\media\ffmpeg.exe"
```

### macOS

从 Windows 交叉构建两个架构需要 Python 3.11 以上、curl.exe、项目依赖中的 @napi-rs/canvas 以及 rcodesign 0.29.0 Windows x64。脚本会核验签名工具、Electron、Jellyfin FFmpeg 8.1.3-2 和许可文件的摘要，按架构校验签名页、链接与 ZIP 内容。

```powershell
node scripts/packaging/player-app.cjs
python scripts/packaging/portable-player-mac.py --signer "<rcodesign.exe 绝对路径>" --asar "<上一步输出的 app.asar 绝对路径>"
```

需要单独构建时追加 `--arch arm64` 或 `--arch x64`。两个平台共用同一套播放器源码。后续升级运行环境或解码器时，需核对发行来源、授权、各架构摘要和真机播放结果。
