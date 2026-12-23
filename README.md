# Endfield Timeline Editor - 《明日方舟：终末地》排轴工具

**Endaxis** 是一个基于 Web 专为《明日方舟：终末地》设计的可视化时间轴编辑工具。

开发与架构说明见 [开发文档](docs/README.md)。

> ⚠️ **注意**：本项目是一个粉丝自制工具，目前处于开发阶段。

## 在线体验

**项目已部署，点击下方链接即可直接使用：**

**<https://www.end-axis.com/>**

## 目前所能实现的效果

![项目预览](assets/preview.png)

## 核心功能

- **高精度排轴**：基于 CSS Grid 的时间网格，支持精确到 `1帧` 的动作块拖拽与对齐。
- **拖放交互**：支持从技能库放置技能，以及轨道内移动和调整。
- **连携可视化**：通过 SVG 动态绘制贝塞尔曲线，实时显示技能之间的连携与依赖关系。
- **多角色管理**：支持切换轨道干员、编辑配装与技能；模拟报告无法执行或不合法的输入。
- **根据录制排轴**。导入战斗按键录制，自动生成可编辑的技能块和标记。在右侧查看按键，调整录制起始时间，或从轴上指定位置重新推演。[导入录制](docs/guide.md#读取战斗按键录制)

## 技术栈

本项目使用现代前端技术栈构建：

- **框架**: [Vue 3](https://vuejs.org/) (Composition API)
- **构建工具**: [Vite](https://vitejs.dev/)
- **状态管理**: [Pinia](https://pinia.vuejs.org/)
- **UI 组件库**: [Element Plus](https://element-plus.org/)
- **国际化**: [vue-i18n](https://vue-i18n.intlify.dev/)
- **拖拽库**: [Vue.Draggable](https://github.com/SortableJS/vue.draggable.next)
- **样式**: CSS Grid + CSS Variables
- [战斗内核](packages/battle-kernel/README.md)使用 Rust 编写，编译为 WebAssembly（Wasm）在浏览器中运行。

## 语言与主题

界面与游戏内容按需加载语言资源，主题只影响显示。开发规则见 [编辑器说明](docs/architecture/editor.md)。

## 本地开发

安装 [Node.js](https://nodejs.org/) 22.12 或更高版本和 npm。在仓库根目录执行以下命令。

```sh
npm ci
npm run setup:rust
npm run dev
```

`npm run setup:rust` 将 Rust 和 Wasm 编译目标安装到项目的 `tmp/rust/`，只需执行一次。已有 Rust、Cargo 和 `wasm32-unknown-unknown` 编译目标时可跳过这一步。

以后直接运行 `npm run dev`，打开终端显示的地址即可。手动安装、常见报错和验证命令见[开发指南](docs/development/README.md#环境与启动)。
