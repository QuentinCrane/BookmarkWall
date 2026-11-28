# BookmarkWall · 书签海报墙

![BookmarkWall 宣传图，把书签变成海报墙](docs/media/bookmarkwall-banner.webp)

BookmarkWall 是一款本地优先的 Chrome 和 Edge 扩展，用可搜索的海报卡片展示浏览器原生书签。你可以按标题、域名或文件夹找回收藏，授权后用真实网页截图辨认书签。

[安装](#安装) · [开始使用](#开始使用) · [界面截图](#界面截图) · [开发](#开发)

> BookmarkWall is a local-first Chrome and Edge extension for searching, backing up and organizing native bookmarks in a visual gallery, with optional webpage screenshots and AI suggestions.

## 核心功能

- 按文件夹浏览书签，筛出最近添加、未分类和重复书签。
- 使用横向或竖向海报浏览收藏并调整卡片大小。扩展优先显示本机缓存，缺少海报时显示本地封面。
- 拖拽书签归类，批量移动或删除书签。可以编辑单条书签的标题和 URL，也可以撤销上一步。
- 导出全部书签为 HTML 或 JSON。浏览器的书签管理器可以重新导入 HTML 备份。
- 按需生成网页海报，从同一个进度条暂停、继续或停止任务。
- 可选 AI 预整理支持本地模拟和 OpenAI 兼容服务。结果可按置信度筛选，经确认后才会移动书签、优化标题或创建文件夹。

## 安装

当前源码版本为 **v0.8.0**，适用于桌面版 Chrome 和 Edge。扩展清单要求 Chrome 120 或更高版本。

1. 将仓库克隆到本机，或解压下载的源码 ZIP 或扩展发布 ZIP。
2. 在地址栏打开 `chrome://extensions/` 或 `edge://extensions/`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择直接包含 `manifest.json` 的文件夹。
4. 点击浏览器工具栏中的 BookmarkWall 扩展图标。

## 开始使用

1. **从首次引导进入。** 选择「只浏览书签」即可开始搜索和整理，也可以先用「导出 HTML 备份」备份原生书签。想使用真实截图时，勾选访问网页说明，点击「开启按需海报」并在浏览器提示中授权。
2. **选择截图范围。** 空闲时点击顶部的「生成海报」，可选择当前屏幕、指定文件夹及其子文件夹、已选书签或当前列表。自动生成只处理当前屏幕及下一屏的缺失海报。并发和截图时机可在「设置 → 网页海报」中调整。
3. **整理书签。** 点击卡片直接打开网页，从卡片的更多菜单编辑书签。通过「整理 → 选择书签」进入多选模式，再执行批量移动或删除。
4. **预览 AI 建议。** 在「设置 → AI 整理」中启用并配置服务，再从「整理 → AI 预整理」查看待发送字段并开始处理。预览结果后可逐条应用、应用所选建议或应用高置信度建议。

侧栏「帮助」提供截图、书签整理和备份恢复的操作入口。需要重新授权时，打开「设置 → 网页海报 → 网页访问权限」。[首次引导与截图授权说明](docs/ONBOARDING_AND_CONSENT.md)

## 界面截图

| 海报墙主页 | 首次引导 |
| --- | --- |
| ![书签海报墙主页与文件夹导航](docs/store/screenshot-dashboard.png) | ![首次引导中的备份与截图授权](docs/store/screenshot-onboarding.png) |

| 设置页 | AI 预整理 |
| --- | --- |
| ![设置分类与卡片布局预览](docs/store/screenshot-settings.png) | ![AI 整理建议和置信度](docs/store/screenshot-ai.png) |

## 隐私与权限

- 原生书签由浏览器保存。海报缓存存于本机 IndexedDB，设置和 AI 建议存于本机扩展存储。「数据与备份」可以清除缓存和建议，导出的设置默认省略 API Key。
- 截图功能在用户授予网页访问权限后访问书签网页。联网获取网站图标默认关闭，启用后会向 Google 网站图标服务发送书签域名。
- AI 预整理默认关闭。确认使用远程 AI 服务时，扩展会向配置的服务商发送本次范围内的书签字段与已有文件夹列表。公开网页描述和正文摘要分别由单独的开关控制。

[隐私政策与逐项权限说明](docs/PRIVACY.md) · [可托管的隐私页](docs/privacy.html)

## 开发

项目使用原生 HTML、CSS 和 JavaScript，可以直接加载源码。修改后在扩展管理页刷新扩展即可。CI 使用 Node.js 20 运行语法检查和测试。

```bash
npm run verify
```

已安装 Python 3 时，可启动本地预览，然后访问 `http://127.0.0.1:8769/?noauto` 查看演示书签。

```bash
npm run preview
```

使用 Windows PowerShell 打包，生成 `dist/bookmarkwall-<version>.zip`。

```powershell
npm run package
```

[开发文档](docs/DEVELOPMENT.md) · [项目结构](docs/PROJECT_STRUCTURE.md) · [测试说明](docs/TESTING.md) · [发布检查清单](docs/RELEASE_CHECKLIST.md)

## 文档与贡献

[文档索引](docs/README.md) · [版本记录](docs/RELEASE_NOTES.md) · [商店上架材料](docs/STORE_LISTING.md) · [贡献指南](CONTRIBUTING.md)

本项目采用 [MIT License](LICENSE)。
