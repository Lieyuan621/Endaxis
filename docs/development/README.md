# 开发指南

本页说明如何启动、验证和构建 Endaxis。修改规则见[代码规范](code-style.md)，初次了解目录可先读[架构概览](../architecture/README.md)。

## 环境与启动

先安装 [Node.js](https://nodejs.org/) 22.12 或更高版本和 npm，在仓库根目录运行 `npm ci` 安装依赖。

本地开发、构建和模拟测试都要将[战斗内核](../../packages/battle-kernel/README.md)编译成 WebAssembly（Wasm）。以下两种方式任选其一。浏览器自带 Wasm 运行时。

### 方式一 · 只在项目内安装

```sh
npm run setup:rust
```

脚本从 Rust 官方站点下载并校验 rustup，在 `tmp/rust/` 安装与 [CI](../../.github/workflows/ci.yml) 相同的 Rust 1.87.0、Cargo 和 `wasm32-unknown-unknown` 编译目标。支持 Windows、macOS 和 Linux（glibc）的 x64、ARM64 环境。

项目的 npm 命令优先使用这套工具链，不修改系统 `PATH` 和用户的 Rust 配置。重复运行安装命令会检查并复用已有工具链。删除 `tmp/rust/` 后，项目会重新使用终端里的 Rust。

### 方式二 · 使用系统中的 Rust

已有 Rust 的开发者可以直接添加 [Wasm 编译目标](https://doc.rust-lang.org/rustc/platform-support/wasm32-unknown-unknown.html)。首次安装 Rust 时可使用 [rustup](https://rust-lang.org/tools/install/)。

- Windows 用户下载并运行与系统架构对应的 `rustup-init.exe`，按提示安装。若提示缺少 Visual Studio C++ 生成工具，按向导补装。
- macOS、Linux 和 WSL 用户在开发所用的终端中执行官方安装命令 `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`。

安装后重新打开终端。使用 IDE 内置终端时，重启 IDE 以加载新的 `PATH`。在仓库根目录执行以下命令。

```sh
rustc --version
cargo --version
rustup target add wasm32-unknown-unknown
```

每套 Rust 工具链只需添加一次编译目标。切换版本后可用 `rustup target list --installed` 检查当前工具链是否已安装 `wasm32-unknown-unknown`。

### 启动编辑器

```sh
npm run dev
```

`npm run dev` 会先编译 `battle.wasm`，再启动 Vite。打开终端显示的地址即可。仅验证内核构建时可运行 `npm run build:battle`。普通界面开发使用仓库内的生成数据，不需要下载原始游戏资源，也不需要启动 VFS 或 Unity worker。

依赖版本由 `package-lock.json` 锁定。不要在同一工作树混用包管理器生成不同依赖树。

`.node-version` 指定最低验证版本，`package.json` 的 `packageManager` 记录维护锁文件所用的 npm 版本。更新依赖时一并提交清单和锁文件，安装验证使用 `npm ci`，避免依赖本机已有的包。

## 验证修改

| 修改范围           | 在仓库根目录执行                                 |
| ------------------ | ------------------------------------------------ |
| 应用类型           | `npm run type-check`                             |
| 应用测试           | `npm test -- --maxWorkers=1`                     |
| 公共数据契约       | `npm run type-check:game-data-contract`          |
| 生成器生产类型     | `npm run type-check:game-data-production`        |
| 生成器及其测试类型 | `npm run type-check:game-data`                   |
| 全部非浏览器测试   | `npm run test:all`                               |
| 生成器测试         | `npm run test:game-data -- --maxWorkers=1`       |
| 指定回归           | `npx vitest run <测试文件或目录> --maxWorkers=1` |
| 空白与补丁错误     | `git diff --check`                               |
| 指定文件格式       | `npx prettier --check <修改文件>`                |

先运行与行为直接相关的检查；公共结构或广泛调用入口改变时再扩大范围。重型检查串行执行。应用测试命令不包含生成器测试，部分通过不能称为全仓通过。

测试和初始化钩子的默认超时为 30 秒，用于发现卡死，不作为性能验收线。完整编译、源码扫描包含磁盘读取，在 CI 上不能沿用 5 秒假定；少数更重的检查可明确声明更长预算并说明原因。出现超时时先检查重复工作、未完成的异步操作和资源竞争，不启用自动重试掩盖失败。性能比较使用同一环境下的耗时报告，不能把不同机器的一次执行时间直接比较。

字段编辑器的 Node 测试复用 `src/test/componentSetup.ts` 的 setup 挂载；需要生产模板时使用 `componentRender.ts`、`componentTemplates.ts` 和 `fieldPrimitives.ts`。这些 helper 只集中重复的挂载与事件接口，不替代浏览器检查；场景专属的 provide、控件事件差异、输入和断言仍留在测试中。相同规则的多种输入使用有明确名称的参数化用例，保留逐场景失败归因。

需要原始游戏快照的集成测试可能按环境变量跳过。检查测试文件声明的来源要求，记录实际跳过范围，不拿普通测试通过代替真实来源验收。

GitHub Actions 在 Linux 和 Windows 上从锁文件安装，依次检查应用、公共契约、编译器与工具类型，运行测试并构建。离线工具可单独执行 `npm run type-check:tools` 和 `npm run test:tools -- --maxWorkers=1`。自动检查不依赖个人游戏资源，也不发布站点。

界面修改必须在浏览器检查实际操作、文字、主题、缩放和布局。模拟修改除总伤外还应核对命中、资源、状态和事件顺序；恢复修改使用[切面检查工具](../../tools/performance/README.md)。

## 构建与静态部署

### 浏览器交互回归

浏览器用例验证实际的点击、拖动、键盘输入、文件下载和页面布局。每条用例限时 5 秒，使用独立的浏览器存储。测试需要已有队伍或技能块时，可以预置项目，让用例直接从待验证的操作开始。模拟计算和存档规则由单元测试覆盖。

```sh
npx playwright install chromium webkit
npm run build
npm run test:browser
npm run test:browser:fields
```

`test:browser` 在 4187 端口启动静态预览，依次使用 Chromium 和 WebKit。仅测一个浏览器可追加 `-- --project=webkit`。`test:browser:fields` 在 4188 端口启动 Vite，用 Chromium 验证字段组件和时间轴访问权限。两组测试都关闭自动重试。

在 Windows 上，如果 WebKit 打开空白页就超过预算，可在 WSL 的项目环境中运行 `npx playwright install --with-deps webkit`，然后执行 `npm run test:browser -- --project=webkit`。这与 CI 使用的 Linux WebKit 一致。

本地开发可设置 `PLAYWRIGHT_BASE_URL=http://localhost:5173` 复用已运行服务；此时不启动预览服务，也不验证静态产物。发布验收应取消该变量并重新构建。

GitHub Actions 的 Browser interactions 在 PR 和手动触发时运行这两组测试，失败时保留诊断产物 14 天。下载 HTML 报告后可用 `npx playwright show-report` 查看。需要逐步排查交互时，可在本地用 `npm run test:browser -- --trace on -g "用例名"` 录制该用例的 trace。

### 静态产物

```sh
npm run type-check
npm run build
npm run preview
```

构建输出为 `dist/`。`build` 不替代独立类型检查；`preview` 用于检查产物，不是生产服务。静态托管需让前端路由回退到 `index.html`，并保留资源路径。

正式构建只能使用受版本管理的源码和声明的生成输入，不依赖本机临时样本。发布验收应在干净环境检查产物、页面路由和资源加载。

### 共享战斗内存

编辑器和模拟 Worker 可以共享 Wasm 内存。`npm run dev` 和 `npm run preview` 已配置跨源隔离，请通过 localhost 或 127.0.0.1 访问。生产部署使用 HTTPS，在编辑器所在路径为页面和 Worker 脚本返回以下响应头，包含回退到 `index.html` 的请求。

```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp
```

优先同源托管资源。使用其他域名时，需按请求方式配置 CORS 或允许跨源加载的 CORP。直接打开编辑器，在浏览器控制台执行 `crossOriginIsolated`，返回 `true` 表示页面已隔离。若站点或嵌入页面的宿主不支持[跨源隔离](https://developer.mozilla.org/zh-CN/docs/Web/API/Window/crossOriginIsolated)，编辑器仍可使用独立内存模拟。

## 游戏数据与原生证据

版本更新使用[游戏数据编译器](../../tools/game-data-compiler/README.md)。先确认表格、客户端资源和反编译证据的版本，再修改配置或规则。

有效结论应说明来源版本、文件或方法、相关字段、观察到的顺序及未知项。公开说明应能独立理解，必要依据使用可公开核验的来源；旧版排轴工具只能帮助定位差异，不能证明游戏行为。

## 常见阻塞

- `npm run setup:rust` 首次安装需要访问 `static.rust-lang.org`。设置了 `HTTPS_PROXY` 时，脚本使用系统的 `curl` 下载 rustup。
- 找不到 `rustc` 或 `cargo`（`ENOENT`）时，可运行 `npm run setup:rust`。如果使用系统 Rust，请确认终端的 `PATH` 包含 rustup 的工具目录，通常为 Windows 的 `%USERPROFILE%\.cargo\bin` 或 macOS、Linux 的 `~/.cargo/bin`。
- 系统 Rust 缺少 Wasm 编译目标时，运行 `rustup target add wasm32-unknown-unknown`，再用 `npm run build:battle` 验证。
- TypeScript 直接执行参数不被识别：检查 Node 版本，不要删掉脚本参数绕过。
- 节点字段与契约不一致：按[节点描述工具](../../tools/editor/README.md)重新生成并检查差异，不手改生成文件。
- 游戏来源下载或 Unity 导出失败：检查生成报告与来源版本，不能复制旧产物补缺。
- 页面与预期不一致：先确认当前端口、工作树和已发布结果，再检查缓存与运行错误。

`test:all` 依次运行 Vitest 与编辑器的 Node 原生测试，任一失败立即返回失败。浏览器测试仍使用 `test:browser`（需要前端服务和浏览器环境），类型检查及构建独立执行。`tools/editor/**/*.test.ts` 归 Node 原生入口，不由 Vitest 收集。
