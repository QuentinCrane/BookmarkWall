# Chrome / Edge 商店上架材料

## 名称

书签海报墙 BookmarkWall

## 一句话简介

把杂乱的浏览器书签整理成真实网页截图海报墙，支持备份、搜索、去重、按需截图和可选 AI 预整理。

## 简短描述

BookmarkWall 是一款本地优先的书签整理扩展。它会在用户确认后读取浏览器原生书签，并可按需为书签网页生成真实截图海报，帮助用户识别、备份、筛选、移动和整理收藏内容。

## 详细描述

你的书签栏是否已经堆满了多年收藏的网站，却很难判断哪些还有效、哪些重复、哪些应该归类？BookmarkWall 把浏览器原生书签展示成海报墙，用真实网页截图帮助你更直观地整理收藏。

核心能力：

- 首次打开先显示清晰引导，确认前不读取书签、不截图、不整理
- 一键导出全部书签 HTML / JSON，整理前先做好本地备份
- 按需为书签网页生成真实截图海报，失败时降级为公开网页封面或本地封面并明确标记
- 搜索、文件夹浏览、最近添加、未分类、重复书签检测
- 多选、拖拽移动、编辑、删除与撤销
- 自动截图只处理屏幕内及下一屏，默认并发 2（可设 1–8），进度可暂停或停止
- AI 预整理默认关闭，且所有建议须用户确认后才会改动书签

**数据收集与传输披露（请同时阅读隐私政策）**

- 扩展在本机读取并处理书签标题、URL、域名、文件夹结构与添加时间；截图与封面存于本机 IndexedDB，设置与 AI 建议存于本机扩展存储。
- 生成海报或公开封面时，扩展会**访问书签对应的网页**（等效于一次普通页面访问）；AI 页面上下文抓取不附带 Cookie 或登录态。
- 若开启「联网获取网站图标」（默认关闭），会向 **Google 网站图标服务**发送书签域名，不含路径与查询参数。
- 若开启并主动运行「AI 预整理」，会把书签标题、域名、URL 路径、当前文件夹、已有文件夹列表发送到**用户自己配置的 AI 服务商**（DeepSeek / OpenAI 兼容 / 通义千问 / OpenRouter / 自定义 HTTPS 端点）；单独开启「附加网页描述」「附加网页正文摘要」时，还会发送所抓取的公开网页内容。请求包含用户自行填写的 API Key，仅用于该服务商鉴权。
- 不收集浏览历史、访问次数、Cookie、页面截图的外传副本或完整书签库；无开发者服务器、无遥测、无广告、无分析 SDK。
- 用户可随时在扩展详情页撤回网页访问授权，或在设置中清除海报缓存与 AI 建议；卸载即清除全部本机数据。

## CWS Privacy 表单：可直接粘贴的内容

### Single purpose（单一用途）

> Turn a user's existing Chrome bookmarks into a local, visual poster wall so they can search, back up and organize them. Optional real-page screenshots and optional AI suggestions are user-initiated enhancements to that single purpose; no data is used for advertising, analytics, profiling or resale.

### Permission justifications（逐权限理由）

- `bookmarks` — Read, move, rename and delete the user's native bookmarks. This is the core feature; without it the poster wall cannot list or organize anything.
- `storage` — Persist display preferences, AI configuration and undo checkpoints locally in `chrome.storage.local`. Poster images are stored separately as Blobs in IndexedDB.
- `tabs` — Create and switch the temporary capture tabs and re-focus the extension's own tab. The extension uses `chrome.runtime.getContexts()` to locate its own page first, so it does not need to read unrelated tabs; `tabs.query()` is only a compatibility fallback.
- `tabGroups` — Group temporary screenshot tabs into one collapsed "BookmarkWall capture workspace" so batch capture does not clutter the tab strip.
- `scripting` — Scroll a capture tab to the top before `captureVisibleTab()` so posters show the top of the page rather than a mid-scroll state.
- `optional_host_permissions: <all_urls>` — Bookmark URLs are only known at runtime and can be any site the user saved, and Chrome's `tabs.captureVisibleTab()` requires `<all_urls>` (scheme wildcards such as `https://*/*` are rejected by Chrome for visible-tab capture). Host access is **not** granted at install, is requested only from an explicit user click ("授权网页截图" / "开启按需海报"), and can be revoked at any time in `chrome://extensions`. If denied, the extension remains fully usable with local cover images.
- Not requested: `debugger`, `activeTab`, `unlimitedStorage`, `history`. CDP-based capture was removed because Chrome forbids `debugger` as an optional permission.

### Remote code（远程代码）

> **No, I am not using remote code.**

All JavaScript ships inside the package (`index.html` local `<script>` tags, local ES modules loaded with dynamic `import()`, and a local CSS `@import`). There is no `eval`, no `new Function`, no remote `<script>`/`<style>`, and no `debugger` / CDP execution. `fetch()` is used only to retrieve page HTML, images and AI responses, all of which are parsed as **data** (escaped text / JSON) and never executed.

### Data usage（数据收集披露与认证）

按表单实际选项，至少勾选并披露：**网站内容 / 用户提供的文本与配置**（书签、公开网页元数据与正文摘要、AI 配置）。不要勾选位置、健康、金融、通讯等未收集类别。

- 数据仅用于第 1 节披露的单一用途及其运行所需用途。
- 不用于个性化广告、不共享给广告平台/数据经纪商、不出售、不用于信用评估。
- 仅在用户主动开启并触发时向第三方传输（Google 图标服务仅域名；用户自配 AI 服务商仅上述书签字段与可选公开网页内容）。
- 数据仅存于用户本机，用户可清除或卸载删除。
- 认证：本扩展遵守 Chrome Web Store User Data Policy，包括 **Limited Use** 要求。

### Privacy policy URL（提交前必须确认可匿名访问）

- 主选（仓库公开文档）：`https://github.com/QuentinCrane/BookmarkWall/blob/main/docs/PRIVACY.md`
- 托管版：`docs/privacy.html` 部署到 GitHub Pages 或自有域名后的 `https://<your-domain>/privacy.html`

提交前请用无痕窗口打开确认不需登录即可阅读，并把**实际使用的那一个**填入 CWS 后台 Privacy policy 字段。同时替换 `docs/PRIVACY.md` 与 `docs/privacy.html` 中的 `[请替换为可接收用户询问的支持邮箱]` 占位符。

## 商店图片素材

- 截图（1280×800）：`docs/store/screenshot-onboarding.png`、`screenshot-dashboard.png`、`screenshot-settings.png`、`screenshot-ai.png`、`screenshot-mobile.png`
- 小宣传图（440×280）：`docs/store/promo-small.png`
- 可选跑马灯图（1400×560）：尚未提供，非必需

## 发布前最后核对

- [ ] 隐私政策 URL 可匿名访问；支持邮箱占位符已替换
- [ ] 商店详细描述包含上述"数据收集与传输披露"全文
- [ ] Privacy 表单五个字段均已填写并勾选正确类别
- [ ] 上传打包脚本生成的 `dist/bookmarkwall-<version>.zip`
- [ ] 版本号已在 manifest / package.json / index.html / app.js / 测试中同步递增
