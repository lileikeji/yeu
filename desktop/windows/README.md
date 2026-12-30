# 湖畔 · 仰恩 0.39 破坏沙盒版

[Windows 版下载与安装](https://yx.huiliyill.cn/lakeside.html?v=039)　·　[发布页](https://github.com/lileikeji/yeu/releases/tag/lakeside-v0.39)

安装包为 811 MiB（850,719,601 字节）。Windows 10/11 x64，使用本机 Vulkan 显卡渲染。安装时在临时目录重建 144 个高清地表分区，再由安装程序写入游戏目录。临时目录和目标目录各预留 4 GB，同盘预留 8 GB。安装后从开始菜单打开游戏，按回车进入，按 F2 调整画质。可从 Windows 已安装的应用中卸载。

安装包的 SHA-256 为 `37d26ffe8f61a629c845910d6abd60ca4356e126162418137c537eef361fccf2`。

本版包含 366 处精模和 210 份独立模型。关闭地图后按 Tab 切换破坏沙盒模式，按 R 一键复原。7 套装备与载具分别是 1 双翼喷气背包、2 敞篷跑车、3 履带推土机、5 火箭筒、6 连发冲击炮、7 重力榴弹炮和 8 夜鸢。

## 构建离线安装包

每次更新 `game/assets/world.bin` 或变更地形网格拆分后，先在工作目录运行 `python game/sandbox/source/cells.py` 重建碰撞索引，再验收破坏与复原。主干路 021 和同一地形单元的 226 个相邻三角面在加载时分开，碰撞索引按此顺序生成。暂存脚本会核对拆分后的网格数，数量不一致时停止导出。

构建使用独立工作目录中已验收的 game 工程、导出配置和资产。暂存时保留 sandbox 的运行脚本、着色器、模型和媒体，排除 source、tests、录制入口及其镜头脚本。仓库不包含原始照片、第三方音轨、模型数据、工具链和导出文件。发布版用 chase_sound.py 生成追逐音效，角色及依赖的许可随安装包提供。仅供非商业体验。

在 Windows 上安装 Godot 4.5.1、Inno Setup 6、Python 3.11、Pillow、numpy 2.4.6、opencv-python 5.0.0.93 及 PyInstaller 6.21.0。工作目录应包含 0.39.0 的 game 工程（含 game/sandbox、已导入的 game/assets 和 game/.godot/imported）、notes 下的使用说明、字体、Godot、Three.js 和角色许可文件、tools 下的 Godot 控制台程序及 tools/templates/windows_release_x86_64.exe。使用新的临时目录，确保 ISCC 位于 PATH 中。在仓库根目录运行下列 PowerShell 命令。

```powershell
$src = Resolve-Path ..\lakeside-assets
$out = (New-Item -Type Directory ..\lakeside-build).FullName
python desktop/windows/stage.py $src $out
python -m PyInstaller --onedir --noconsole --noupx --name BakeGround --specpath $out --workpath "$out/obj" --distpath "$out/pack" --exclude-module matplotlib --exclude-module scipy --exclude-module pandas --exclude-module torch --exclude-module PIL --exclude-module tkinter --exclude-module IPython --exclude-module pytest --exclude-module setuptools --exclude-module PyQt5 --exclude-module PySide6 desktop/windows/ground.py
ISCC "/DStage=$out\pack" desktop/windows/lakeside.iss
Get-FileHash "$out\pack\output\YEU-Lakeside-0.39-Setup.exe" -Algorithm SHA256
```

发布时将安装器及同名 .sha256 校验文件作为 GitHub Release 附件上传。安装后检查 ground 下所有分区的哈希、桌面和开始菜单快捷方式、游戏启动、骑行追逐、沙盒切换与复原及卸载。网页入口源文件是 scripts/campus-3d-src/v8-embed.js 和 v8-embed.css，更新后同步 public/campus-3d/v8/index.html。
