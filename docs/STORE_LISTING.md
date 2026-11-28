# Chrome / Edge 商店上架材料

## 名称

书签海报墙 BookmarkWall

## 一句话简介

把浏览器书签变成可搜索的海报墙，支持备份、查重、按需网页截图和可选的 AI 预整理。

## 简短描述

BookmarkWall 是一款本地优先的书签整理扩展。它会在用户确认后读取浏览器原生书签，并可按需为书签网页生成真实截图海报，帮助用户识别、备份、筛选、移动和整理收藏内容。

## 详细描述

BookmarkWall 把浏览器原生书签展示成一面海报墙。按标题、域名或文件夹找回收藏，用网页截图辨认书签，再直接拖拽归类或批量移动。

### 核心功能

- 首次引导可选择只浏览书签、先导出 HTML 备份，或授权开启网页截图
- 一键导出全部书签 HTML / JSON，整理前先做好本地备份
- 按需为书签网页生成真实截图海报，失败时降级为公开网页封面或本地封面并明确标记
- 搜索、文件夹浏览、最近添加、未分类、重复书签检测
- 多选、拖拽移动、编辑、删除与撤销
- 自动截图处理当前屏幕及下一屏的缺失海报，默认并发 2（可设 1–8）。手动生成可选当前屏幕、指定文件夹、已选书签或当前列表
- AI 预整理默认关闭，且所有建议须用户确认后才会改动书签

### 数据收集与传输披露

- 扩展在本机读取书签的标识、标题、URL、域名、文件夹结构与添加时间。截图与封面存于本机 IndexedDB，设置与 AI 建议存于本机扩展存储。
- 截图任务在临时标签页加载书签网页。读取公开封面或 AI 网页上下文时，请求使用 `credentials: 'omit'`。
- 若开启「联网获取网站图标」（默认关闭），会向 **Google 网站图标服务**发送书签域名，不含路径与查询参数。
- 确认开始远程 AI 预整理后，扩展向**用户配置的 AI 服务商**发送本次范围内书签的标识、标题、域名、URL 路径和当前文件夹，以及最多 300 个已有文件夹的标识、名称和路径。网页描述和正文摘要由单独的开关控制。点击「测试连接」会发送模型名和固定测试提示。用户填写的 API Key 用于服务商鉴权。
- 扩展按此次选定的范围处理书签。海报图片仅保存在本机，扩展与相应网站和服务商直接通信。
- 用户可在扩展详情页撤回网页访问授权，在设置中清除海报缓存与 AI 建议。卸载扩展会清除本机扩展存储和 IndexedDB 缓存。

## CWS Privacy 表单：可直接粘贴的内容

### Single purpose（单一用途）

> Turn a user's existing Chrome bookmarks into a local, visual poster wall so they can search, back up and organize them. Optional real-page screenshots and optional AI suggestions are user-initiated enhancements to that single purpose; no data is used for advertising, analytics, profiling or resale.

### Permission justifications（逐权限理由）

- `bookmarks` — Read, move, rename and delete the user's native bookmarks. This is the core feature; without it the poster wall cannot list or organize anything.
- `storage` — Persist display preferences, AI configuration and undo checkpoints locally in `chrome.storage.local`. Poster images are stored separately as Blobs in IndexedDB.
- `tabs` — Create and switch the temporary capture tabs and re-focus the extension's own tab. The extension uses `chrome.runtime.getContexts()` to locate its own page first, so it does not need to read unrelated tabs; `tabs.query()` is only a compatibility fallback.
- `tabGroups` — Group temporary screenshot tabs in a named "BookmarkWall capture workspace" to keep them together during a batch.
- `scripting` — Scroll a capture tab to the top before `captureVisibleTab()` so posters show the top of the page rather than a mid-scroll state.
- `optional_host_permissions: <all_urls>` — BookmarkWall requests all-site access when the user enables poster generation so it can call `tabs.captureVisibleTab()` for saved sites. Remote AI requests access to the configured provider, and the optional page context settings require access to the bookmark websites. Users can revoke host access in `chrome://extensions`.
- Not requested: `debugger`, `activeTab`, `unlimitedStorage`, `history`. CDP-based capture was removed because Chrome forbids `debugger` as an optional permission.

### Remote code（远程代码）

> **No, I am not using remote code.**

All JavaScript ships inside the package (`index.html` local `<script>` tags, local ES modules loaded with dynamic `import()`, and a local CSS `@import`). There is no `eval`, no `new Function`, no remote `<script>`/`<style>`, and no `debugger` / CDP execution. `fetch()` is used only to retrieve page HTML, images and AI responses, all of which are parsed as **data** (escaped text / JSON) and never executed.

### Data usage（数据收集披露与认证）

按表单实际选项，至少勾选并披露：**网站内容 / 用户提供的文本与配置**（书签、公开网页元数据与正文摘要、AI 配置）。不要勾选位置、健康、金融、通讯等未收集类别。

- 数据仅用于第 1 节披露的单一用途及其运行所需用途。
- 不用于个性化广告、不共享给广告平台/数据经纪商、不出售、不用于信用评估。
- 对外请求按对应设置和任务触发。Google 图标服务获取域名，用户配置的 AI 服务接收预整理或连接测试所需字段。
- 扩展在本机保存设置、海报和 AI 建议，用户可通过设置清理缓存和建议，也可卸载以清除扩展数据。
- 认证：本扩展遵守 Chrome Web Store User Data Policy，包括 **Limited Use** 要求。

### Privacy policy URL（提交前必须确认可匿名访问）

- 主选（仓库公开文档）：`https://github.com/QuentinCrane/BookmarkWall/blob/main/docs/PRIVACY.md`
- 托管版：`docs/privacy.html` 部署到 GitHub Pages 或自有域名后的 `https://<your-domain>/privacy.html`

提交前请用无痕窗口确认隐私政策可匿名访问，将使用的地址填入 CWS 后台 Privacy policy 字段，并在 Markdown 和 HTML 隐私页填入支持邮箱。

## 商店图片素材

- 1280×800 截图包括[首次引导](store/screenshot-onboarding.png)、[海报墙](store/screenshot-dashboard.png)、[设置](store/screenshot-settings.png)、[AI 预整理](store/screenshot-ai.png)和[窄屏布局](store/screenshot-mobile.png)。
- 440×280 的[小宣传图](store/promo-small.png)。
- 可选跑马灯图（1400×560）：尚未提供，非必需

## 发布前最后核对

- [ ] 隐私政策 URL 可匿名访问；支持邮箱占位符已替换
- [ ] 商店详细描述包含上述「数据收集与传输披露」全文
- [ ] Privacy 表单五个字段均已填写并勾选正确类别
- [ ] 上传打包脚本生成的 `dist/bookmarkwall-<version>.zip`
- [ ] 版本号已在 manifest / package.json / index.html / app.js / 测试中同步递增
