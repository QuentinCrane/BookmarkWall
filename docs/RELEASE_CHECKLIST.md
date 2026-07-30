# 发布检查清单

发布 GitHub Release 或上传 Chrome / Edge 测试包前，按这份清单检查一次。

## 1. 发布前确认

- [ ] `manifest.json`、`package.json`、README 示例和 Release Notes 使用同一个版本号。
- [ ] 权限变化已同步到 [隐私与权限说明](PRIVACY.md) 和 [商店上架材料草案](STORE_LISTING.md)。
- [ ] `docs/screenshots/` 中的截图仍然匹配当前 UI。
- [ ] 没有暂存 API Key、个人书签导出、隐私截图、`.crx`、`.zip`、`dist/`、`.playwright-mcp/` 或 `Ref/` 文件。

## 2. 自动验证

```bash
npm run verify
```

然后在 Chrome 或 Edge 中加载未打包扩展，手动检查：

- 首次引导和书签备份导出
- 真实截图的可选权限请求
- 当前文件夹海报生成
- 停止海报生成
- 移动、编辑、删除和撤销
- AI 默认关闭
- 插件设置导出默认脱敏 API Key

## 3. 打包

```powershell
npm run package
```

ZIP 输出位置：

```text
dist/bookmarkwall-<version>.zip
```

发布前可以解压检查：

```powershell
Expand-Archive -Force dist/bookmarkwall-<version>.zip dist/check
```

发布包应包含 `manifest.json`、`index.html`、`background.js`、`src/`、`assets/`、`docs/`、`README.md`、`LICENSE` 和 `package.json`。

## 4. 发布

- [ ] 更新 `docs/RELEASE_NOTES.md`。
- [ ] 创建与版本号一致的 Git tag。
- [ ] 上传 ZIP 到 GitHub Releases。
- [ ] 如果发布到商店，复用 [商店上架材料草案](STORE_LISTING.md) 和 [隐私与权限说明](PRIVACY.md)。
