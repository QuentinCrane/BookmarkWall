# 开发文档

## 架构

```text
index.html
  ↓
src/app.js
  ├─ BookmarkAdapter：读写 Chrome/Edge 原生书签
  ├─ Poster Engine：真实截图 / 网页封面 / 本地设计海报
  ├─ AIService：OpenAI-Compatible / 本地模拟预整理
  ├─ Drag & Batch：拖拽、多选、批量移动、撤销
  └─ Settings：AI、截图、缓存和显示设置
src/motion.js
  └─ MotionCoordinator：View Transition 事务、可见卡片命名、共享海报与清理
```

## 视图连续性（motion.js）

排序、卡片尺寸、海报比例、筛选和文件夹切换都会重建 `#grid`。`src/motion.js` 负责把重建前后的同一张海报连起来：

- 只把 `bookmark.id` 当作身份，临时写入 `view-transition-name`，动画结束（无论成功、失败还是被打断）都清除。
- 只给视口内、可见面积足够的卡片建立快照，默认最多 28 张，避免大书签库整页截图。
- 页面根快照一帧切换：默认的整页交叉淡入会让未改动的侧栏、工具栏一起发白，观感像整页闪一下。
- 已知会离场的卡片带 `leaving` 类，比共享卡片更早淡出，避免旧海报停留在新列表上。
- 新增卡片保持不命名：实测在更新回调里补写 `view-transition-name` 会让同一次转场中其它分组的快照丢失。
- `ViewTransition.ready` 拒绝或 `startViewTransition` 抛错时只降级动画，DOM 更新照常提交。
- 事务进行中调用 `renderMain()` 会延后到 `finished`；渐进式渲染同样等动画结束再补卡片。
- `prefers-reduced-motion: reduce`、页面隐藏或浏览器不支持该 API 时，直接同步更新。
- 编辑弹窗通过 `[data-motion-poster]` 与卡片封面共享同一个名字，关闭时反向飞回。

旧的 `.poster-grid.view-switching` stagger 动画在转场期间由 `html.bw-vt-running` 暂停，避免同一个 transform 被驱动两次。

## 真实截图引擎

### 1. 增强 CDP 模式

默认策略：`debugger-cdp`。

流程：

```text
chrome.tabs.create(about:blank, active:false)
chrome.tabs.group / chrome.tabGroups.update(折叠的“BookmarkWall 截图工作区”)
chrome.debugger.attach(tab)
Page.enable / Network.enable
Emulation.setDeviceMetricsOverride
Page.navigate(bookmark.url)
等待 load / network idle / timeout
Runtime.evaluate(scrollTo(0,0))
Page.captureScreenshot
压缩 dataURL
Posterizer 智能裁剪 / 去白边 / 白底增强
保存缓存
chrome.debugger.detach
chrome.tabs.remove
```

CDP 模式会把扩展打开的临时标签页自动收进一个折叠的浏览器 Tab Group。Chrome / Edge 的完整“工作区”不是通用扩展 API，这里使用 Tab Group 达到隔离和减少标签栏干扰的效果。

默认 CDP 模式失败后不会自动打开临时窗口，而是进入网页公开封面 / 本地海报降级流程，并在卡片上标记“截图失败”。这样可以优先保证批量生成过程足够安静。

### 2. 临时窗口模式

用户手动选择“兼容补拍”时使用，不作为默认 CDP 自动降级路径。

```text
chrome.windows.create(popup)
chrome.tabs.update(url)
等待 complete
chrome.scripting.executeScript(scrollTo top)
chrome.tabs.captureVisibleTab
压缩缓存
关闭窗口
```

### 3. 降级策略

真实截图失败后依次尝试，并保留失败标记：

1. `og:image`
2. `twitter:image`
3. 本地设计海报

## 权限

`debugger` 权限用于 CDP 截图，当前通过 `optional_permissions` 按需请求，不在安装时强制授予。
`http://*/*` / `https://*/*` host 访问同样通过 `optional_host_permissions` 按需请求，只在用户生成真实海报或读取公开封面时使用。
`tabGroups` 权限用于把 CDP 临时标签自动收进折叠的截图工作区，避免批量截图时在标签栏展开大量临时页面。`chrome.windows` 只在用户主动选择临时窗口补拍时使用。

## 首次使用安全门

首次打开时，`App.init()` 只读取本地设置和截图缓存，不立即读取浏览器书签树。未完成当前版本引导时会先渲染锁定态和 onboarding：

```text
读取设置 / 缓存
  ↓
显示新手引导
  ↓
用户可先导出 HTML / JSON 备份
  ↓
点击进入管理后读取 bookmarks
  ↓
勾选截图同意并点击生成后才访问网页并截图
```

这保证首次打开不会未经说明就扫描书签、访问网页或启动截图队列。

## 测试

```bash
npm run verify
```

CI 在 GitHub Actions 中运行同一个命令。打包发布前再运行：

```powershell
npm run package
```

## v0.6.0 Posterizer 管线

真实截图不再直接塞进卡片，而是先进入 Posterizer：

```text
原始首屏截图
  ↓
检测内容区域 / 去白边
  ↓
按 16:9 裁剪
  ↓
白底网页增强：模糊背景 + 清晰主体叠层
  ↓
压缩为本地 JPEG 海报缓存
```

并发截图由 `generateScreenshotPosters()` 内部 Worker Pool 管理：

```text
截图队列
  ├─ Worker 1：CDP / fallback
  ├─ Worker 2：CDP / fallback
  ├─ Worker 3：可选
  └─ Worker N：可选，受设置页 1-63 限制
```

默认并发为 4，设置页和首次引导均支持 1-63 的滑块与数字输入。高并发会提升速度，但会占用更多网络、CPU、内存和标签页资源，因此默认值保持保守。
