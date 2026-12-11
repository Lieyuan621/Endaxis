# 浏览器组件测试

运行 `npm run test:browser:fields` 检查字段编辑器和时间轴访问权限。首次运行前用
`npx playwright install chromium` 安装浏览器。

测试在 4188 端口启动 Vite。字段用例从 `tests/browser/index.html` 按需挂载对应的 Vue
组件，验证草稿提交与撤销、引用导航和图节点编辑。需要检查历史记录的组件使用各自的编辑会话。
时间轴访问权限用例在同一入口加载完整的时间轴编辑器，验证项目和方案的只读设置与导出交互。

已有本仓库的 Vite 服务时，可用 `PLAYWRIGHT_FIELDS_BASE_URL` 指定其地址。
`PLAYWRIGHT_CHROMIUM_EXECUTABLE` 可指定本地 Chromium 路径。
