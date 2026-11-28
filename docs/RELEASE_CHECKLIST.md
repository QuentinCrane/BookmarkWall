# 发布检查清单

发布 GitHub Release 或上传 Chrome / Edge 商店包前，按这份清单检查一次。

## 1. 发布前确认

- [ ] `manifest.json`、`package.json`、`index.html`、`src/app.js`、Release Notes 与测试中的版本号一致。
- [ ] 权限变化已同步到 [隐私政策](PRIVACY.md)、[可托管隐私页](privacy.html) 和 [商店上架材料](STORE_LISTING.md)。
- [ ] 隐私政策 URL 可在无痕窗口匿名访问；`[请替换为可接收用户询问的支持邮箱]` 占位符已替换。
- [ ] CWS 后台 Privacy 表单五项已填：单一用途、逐权限理由、远程代码声明、数据使用披露与 Limited Use 认证、隐私政策 URL。
- [ ] 商店截图使用 `docs/store/` 下的 1280×800 图片；小宣传图为 440×280。
- [ ] README 的宣传横幅、界面截图和文档链接可从仓库首页打开。
- [ ] 没有暂存 API Key、个人书签导出、隐私截图、`.crx`、`.zip`、`dist/`、`.playwright-mcp/` 或 `Ref/` 文件。

## 2. 自动验证

```bash
npm run verify
```

然后在 Chrome 或 Edge 中加载未打包扩展，手动检查：

- 首次引导与书签备份导出
- 网页访问的可选权限请求（应只请求网页访问，不出现调试权限）
- 临时截图窗口生成海报、生成当前文件夹海报
- 停止海报生成、补拍失败项
- 移动、编辑、删除和撤销
- AI 默认关闭、设置导出默认脱敏 API Key
- 中文 / 英文界面与扩展名称本地化

## 3. 打包

```powershell
npm run package
```

ZIP 输出位置：`dist/bookmarkwall-<version>.zip`。`manifest.json` 位于 ZIP 根目录。

发布包使用以下目录和文件。

```text
manifest.json
index.html
background.js
src/            # app.js、settings.js、posters.js、ai.js 等全部运行时脚本与样式
_locales/       # zh_CN / en 元数据
assets/         # icon16/32/128、两张 WebP 引导示例图
LICENSE
```

**不包含** `docs/`、`README.md`、`package.json`、`tests/`、`dist/`。这些只用于仓库文档，不需要随包提交。

解压检查：

```powershell
Expand-Archive -Force dist/bookmarkwall-<version>.zip dist/check
```

## 4. 发布

- [ ] 更新 `docs/RELEASE_NOTES.md`。
- [ ] 创建与版本号一致的 Git tag。
- [ ] 上传 ZIP 到 GitHub Releases。
- [ ] 商店提交时复用 [STORE_LISTING.md](STORE_LISTING.md) 的文案与 Privacy 表单段落，并填写 [PRIVACY.md](PRIVACY.md) 对应的公开 URL。
