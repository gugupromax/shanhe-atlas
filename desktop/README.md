# 山河图集 · 中文离线桌面版

双击「山河图集.exe」打开简体中文地图。顶部可选平面、3D 地形、图层、专题和雅乐；左上角可搜人物、地名和年号。编年资料和时间轴沿用 HTML 版。在图层面板底部可以查看历代地图参考和图层署名。

## 本地数据

EXE 内置当前版本的 HTML、脚本、图像、音频、全国高程、历史数据及历代县治图层。只有清单和源文件均通过校验时才内置 741 年预生成瓦片，其他情况用实时底图。首次启动解包到 EXE 旁的「图集缓存」，以后按版本复用。默认 1128 年先加载该年地图快照，完整历史快照在需要时读取。只读安装位置会尝试使用当前用户的本地缓存目录。桌面内使用 WebView2 虚拟主机直接读取这些文件，无需启动 Python 服务。全国高程位于包内的 data/context.js，长社使用同一套 HTML 3D 地形。

复制 EXE 到另一台 Windows x64 电脑即可重新生成缓存。运行需要 .NET Framework 4.8 和 Microsoft Edge WebView2 Runtime。手动打开的外部文献由系统浏览器处理，需要联网。软件和资料许可见附带说明及「图层来源与署名」；本地包按项目既有的个人学习用途使用。分享时勿附上记录个人偏好的 Profile 缓存。

## 命令行入口

```powershell
& '.\山河图集.exe'
& '.\山河图集.exe' --year 741
& '.\山河图集.exe' --year 1128 --place '113.82,34.02' --3d
& '.\山河图集.exe' --resource s_beisong_a
```

可输入前 403 年至 2026 年（无公元 0 年）。地点名使用网页的地名检索，经纬度用于直接定位。旧参数 --native 兼容到 HTML 的「3D 地形」。

## 构建与验证

构建需要 Windows x64、.NET Framework 4.8、Python 3 和 Node.js。在项目 README 的「历代政区细节」获取数据源，将下列文件准备在 `data/tiles/period-admin-sources/`。

- CHGIS 府、县治所及历史图集索引分别命名为 `chgis-v6-prefecture-wgs84.zip`、`chgis-v6-county-wgs84.zip` 和 `tan-atlas-toponym-index-gbk.zip`。
- 使用 `scripts/normalize_figshare_counties.py`、`scripts/normalize_chgis_1911.py` 和 `scripts/normalize_mcgd_counties.py` 分别生成 `figshare-county-wgs84.csv`、`chgis-1911-wgs84.csv` 和 `mcgd-republic-county-wgs84.csv`。

从项目根目录运行 `python scripts/build_period_admin.py` 生成 `data/tiles/period-admin.js`。构建会检查县治覆盖和来源清单。741 年瓦片可按项目 README 单独生成。

从项目根目录运行 `.\desktop\build.ps1`，候选 EXE 默认输出到 `.runtime/desktop-release/`，验收后再替换正在使用的版本。构建将本地网页资源整理为 site.zip 并嵌入 EXE，同时生成精简导航并排除仅本地使用的长社配图。WebView2 SDK 固定版本并校验哈希，首次构建需取得 SDK，成品使用本机已有的 WebView2 运行时。

从项目根目录运行 `python -B -m unittest discover -s desktop` 可检查打包规则。

`--verify-ui <空证据目录>` 使用独立用户目录和无法连接公网的代理，在屏幕外检查中文工具栏、搜索、音乐、年份、全国 3D、长社专题和本地资源响应，保存截图及结果后退出。普通窗口由用户关闭。
