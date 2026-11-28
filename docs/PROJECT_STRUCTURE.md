# 项目结构

BookmarkWall 使用原生 HTML / CSS / JavaScript，没有构建或运行时依赖。

```text
index.html                 首页、四个设置分类、引导及操作对话框
background.js              打开或聚焦扩展页的 MV3 service worker
_locales/                  Chrome 扩展名称和描述的中英文资源
src/
  app.js                   页面状态、导航、书签操作、视口调度和功能入口
  bookmarks.js             原生书签适配器及独立演示数据
  bookmark-utils.js        书签树、URL、AI payload 等纯函数
  settings.js              设置表单、预览、权限与保存
  poster-store.js          IndexedDB 图片与索引、迁移、内存 URL 管理
  styles.css               当前界面和响应式布局
  motion.js / motion.css   视图转场与共享海报；尊重减少动态效果设置
  features/
    posters.js             按需加载的截图队列、补拍和海报处理
    ai.js                  按需加载的 AI 请求、建议预览、应用与撤销
scripts/
  package-extension.ps1    按白名单生成可安装 ZIP
  serve-preview.py         带正确模块 MIME 类型的本地预览服务器
tests/
  helpers/app-source.js    在 Node VM 中组合实际模块的测试加载器
  *.test.js               原生书签、队列、撤销、迁移和视口调度测试
assets/                    图标源文件及引导示例
docs/                      使用、开发、隐私和发布文档
  media/                   README 宣传横幅
  store/                   界面截图和商店图片素材
```

## 文件边界

- `app.js` 只在需要执行功能时导入本地 `features/posters.js` 或 `features/ai.js`。设置服务商不会下载 AI 执行模块。
- 可选权限请求保留在用户点击调用链中，并发生在动态导入之前。
- 书签和设置的小型适配模块使用普通本地脚本；图片库不包含任何远程代码。
- 自动截图候选由卡片的实际滚动视口决定，`getVisibleBookmarks()` 专指当前筛选范围。
- `poster-store.js` 对图片和元数据执行原子写入；不要在设置存储中重新序列化整个图片库。

## 发布边界

发布 ZIP 包含清单、页面、后台脚本、`src/`、`_locales/`、16/32/128 像素图标、两张 WebP 引导示例和许可证。`assets/icon-source.png` 是扩展图标的高分辨率原稿，页面内的图标使用 `src/app.js` 中的 `iconSvg()`。

`dist/`、`output/`、Playwright 状态、日志、API Key、个人书签导出和包含隐私网址的截图不应提交。
