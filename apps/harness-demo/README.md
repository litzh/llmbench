# 嵌入式 Agent 示例

这个示例验证 `web-harness/ui` 在外部 Vite 应用中的装配。完整的自由对话、单步调试和场景编辑在 [Web Harness 独立工作台](https://github.com/litzh/web-harness/tree/77db14cb415924d6521a2f2753ceee5aeecbb14f)。

在仓库根目录使用 Node.js 24 或更新版本运行 `npm ci`，然后运行
`npm run dev -w apps/harness-demo`，打开终端显示的 `/harness-demo/` 地址。

- 默认使用 `useBrowserHost()`，会话保存在当前来源的 IndexedDB 中，刷新可恢复。
- 打开 `/harness-demo/?memory` 使用 `useMemoryHost()`，会话和配置只在当前页面有效。

无需密钥即可体验文件工具。点击「从测试项目新建」，选择虚拟文件系统项目，再点击「离线演示」和「运行离线演示」。运行结束后，在「查看轨迹」的「工作区文件」中切换轮次，检查修复前后的代码。

## 验证

在仓库根目录运行以下命令。构建会检查页面与 Worker 的依赖。浏览器测试使用本地模拟模型，自动启动并关闭预览服务。

```sh
npm run build:harness
npm run test:harness:demo
```

测试需要 Playwright Chromium，可用 `npx playwright install chromium` 安装，或将 `CHROMIUM_BIN` 指向已有的 Chromium 可执行文件。
