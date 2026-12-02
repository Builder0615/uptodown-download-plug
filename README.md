# Uptodown 原始 APK / XAPK 直链

一个单文件油猴脚本：在 Uptodown Android 下载页加入「原始文件直链」面板。完成网站提供的正常验证后，可以复制当前版本的文件链接，或由你点击按钮开始下载。

**安装一次，之后在支持的下载页直接使用。无需构建、无需 npm、无需额外服务。**

[快速安装](#快速安装) · [使用步骤](#使用步骤) · [适用范围](#适用范围) · [常见问题](#常见问题) · [开发与验证](#开发与验证)

## 快速安装

需要先在浏览器安装并启用 [Tampermonkey（油猴）](https://www.tampermonkey.net/) 或兼容的用户脚本管理器。

### 推荐：打开脚本安装

1. 点击 **[安装 Uptodown 原始文件直链脚本](https://raw.githubusercontent.com/Builder0615/uptodown-download-plug/main/uptodown-download.user.js)**。
2. 在用户脚本管理器打开的安装页中检查脚本信息，点击「安装」。
3. 打开任意符合[适用范围](#适用范围)的 Uptodown 下载页并刷新。

如果链接只显示代码而没有弹出安装页，请在 Tampermonkey 控制面板选择「添加新脚本」，再按下面的手动方式安装。

### 手动安装

1. 打开仓库中的 [`uptodown-download.user.js`](uptodown-download.user.js)。
2. 全选并复制文件内容。
3. 在 Tampermonkey 控制面板选择「添加新脚本」，替换编辑器里的默认内容并保存。
4. 确认脚本已启用，然后刷新 Uptodown 下载页。

## 使用步骤

![使用流程：安装脚本、打开下载页、完成网站验证、复制或下载文件](assets/usage-flow.svg)

1. 打开应用对应的 Uptodown Android 下载页。需要指定版本时，先在页面中切换到那个版本。
2. 在 Uptodown 原下载按钮下方找到绿色的「原始文件直链」面板，点击「获取原始文件直链」。
3. 等待页面加载验证组件，并按网站提示完成验证。成功后，面板会显示当前版本的文件链接。
4. 点击「复制链接」或「直接下载文件」。如果剪贴板被浏览器限制，点文本框选中链接，再按 `Ctrl+C`（macOS 按 `⌘C`）。

链接可能有时效；过期或下载失败时回到页面重新获取。脚本不会在获取链接后自动下载。

### APK 与 XAPK

脚本保留 Uptodown 为当前版本提供的原始格式，不会把 XAPK 转成 APK。若下载到 XAPK，请使用支持 XAPK / 分包安装的安装工具。

## 适用范围

脚本匹配 `https://*.uptodown.com/android/download` 下载页，也支持带数字版本编号的页面，例如：

- `https://pokemon-go.en.uptodown.com/android/download`
- `https://pokemon-go.en.uptodown.com/android/download/版本编号`

它只处理当前打开页面的应用和版本；不适用于 Uptodown 的其他页面或其他下载站点。页面结构、下载接口或网站验证流程变化时，脚本可能需要更新。

## 获取方式与隐私

脚本读取当前页面的应用和文件编号，使用该页面已有的 Cloudflare Turnstile 组件完成验证，再向 Uptodown 同源下载接口请求文件链接。页面会显示验证和请求状态；验证失败时可按提示刷新页面后重试。

- 请求发往当前 Uptodown 页面及其下载接口；没有第三方转发服务。
- 脚本不加载远程代码，不使用油猴 `GM_*` 权限，不保存数据。
- 获取链接和实际下载都由你点击触发；脚本不会绕过网站验证或自动下载。

## 常见问题

### 页面上没有直链面板

确认地址是 Uptodown 的 Android `/android/download` 页面、用户脚本管理器和本脚本都已启用，然后刷新页面。广告拦截或隐私扩展若拦截了页面脚本和验证组件，也可能影响面板功能。

### 验证卡住、失败或超时

刷新下载页后再试，并确认浏览器可以加载 Uptodown 页面上的验证组件。网站验证可能因浏览器环境、网络或站点策略拒绝请求；脚本会显示可用的错误信息，不能替代或跳过验证。

此前的自动化浏览器验证曾返回 `600010`，因此真实网站的最终直链和文件下载尚未完成端到端确认。仓库中的自动化测试使用模拟页面和接口，不会下载真实安装包。

### 复制按钮没有效果

点一下链接文本框使内容选中，再按 `Ctrl+C`（macOS 按 `⌘C`）复制。

### 下载的是 XAPK，手机无法直接安装

这是 Uptodown 提供的原始文件格式。XAPK 可能包含多个 APK 及附加文件，需要支持 XAPK 的安装工具；仅修改扩展名不能将它转换为 APK。

### 链接打开后失效

直链可能有时效。返回对应版本的 Uptodown 下载页，再点击「获取原始文件直链」生成新链接。

## 开发与验证

安装和使用脚本不需要 Node.js 或 npm。需要运行仓库中的自动化测试时，在项目目录执行：

```sh
npm ci
npm run check
npx playwright install chromium
npm test
```

测试通过模拟网页、Turnstile 和接口响应执行实际用户脚本，覆盖成功获取、取消与重试、错误响应和下载链接校验。测试截图与报告写入 `work/userscript-qa/`；这不等于在 Tampermonkey 中安装验证，也不代表已从真实网站下载文件。

## 相关链接

- [Uptodown 下载页示例](https://pokemon-go.en.uptodown.com/android/download)
- [Tampermonkey：`@grant` 说明](https://www.tampermonkey.net/documentation.php?q=grant)
- [Tampermonkey：脚本沙箱说明](https://www.tampermonkey.net/documentation.php?q=sandbox)
- 文档结构参考：[OmniGet README](https://github.com/tonhowtf/omniget)
