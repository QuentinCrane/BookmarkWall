# 项目结构

BookmarkWall 是一个 Manifest V3 浏览器扩展，没有构建步骤。仓库中的源码文件就是 Chrome / Edge 加载扩展时使用的文件。

```text
.
├── .github/
│   ├── ISSUE_TEMPLATE/          GitHub issue 模板
│   ├── workflows/               Push / PR 自动验证
│   └── pull_request_template.md
├── assets/
│   ├── icon*.png                manifest.json 声明的扩展图标
│   ├── icon.svg                 图标源文件
│   └── onboarding/              首次引导本地预览图
├── docs/
│   ├── README.md                文档索引
│   ├── PROJECT_STRUCTURE.md     当前仓库结构说明
│   ├── DEVELOPMENT.md           架构和实现说明
│   ├── TESTING.md               自动测试与手动验收
│   ├── RELEASE_CHECKLIST.md     发布打包清单
│   └── screenshots/             README 和商店上架截图
├── scripts/
│   └── package-extension.ps1    生成 dist/bookmarkwall-<version>.zip
├── src/
│   ├── app.js                   主界面、设置、截图、AI、缓存和撤销逻辑
│   ├── bookmark-utils.js        书签树、URL、AI payload 等纯工具函数
│   ├── motion.js                视图转场协调器（View Transition / 共享海报）
│   └── styles.css               扩展 UI 样式
├── tests/                       Node.js 自动测试
├── background.js                打开或聚焦扩展页面的 MV3 service worker
├── index.html                   扩展应用外壳
├── manifest.json                扩展清单和权限声明
├── package.json                 验证与打包脚本
├── README.md                    项目首页说明
├── CONTRIBUTING.md              贡献指南
├── SECURITY.md                  安全报告政策
└── LICENSE
```

## 文件职责

- `index.html` 负责稳定 DOM ID、设置面板、弹窗和应用外壳结构。
- `src/app.js` 负责运行时行为。项目没有 bundler，因此新增 helper 应保持局部、清晰、可测试。
- `src/bookmark-utils.js` 负责可在浏览器和 Node 测试中复用的纯工具函数。
- `src/motion.js` 负责视图转场：能力检测、可见卡片筛选、临时 `view-transition-name` 与清理，不参与书签读写。
- `src/styles.css` 负责视觉布局和响应式行为。测试或文档引用的 class 名称应尽量保持稳定。
- `background.js` 应保持很小，只负责打开或聚焦 BookmarkWall 主页面。
- `.github/workflows/verify.yml` 负责在 push / pull request 时运行 `npm run verify`。
- `scripts/package-extension.ps1` 负责生成发布 ZIP，不应把本地调试文件打入包内。

## 不应提交的文件

- `dist/`
- `.playwright-mcp/`
- `Ref/`
- `node_modules/`
- 本地日志、ZIP、CRX、API Key、个人书签导出文件或包含隐私网址的截图

发布 ZIP 通过仓库根目录执行 `npm run package` 生成。
