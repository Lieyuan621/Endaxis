# Endaxis 战斗内核

[原生库](rust/lib.rs)和浏览器的 `battle.wasm` 由同一个 Rust crate 构建。每场战斗持有自己的时钟、行动队列、对象、变量、随机流和回执。Rust 可以在没有浏览器或 Node.js 的进程中执行已编译的战斗程序。

编辑器、Worker 和 Node 工具都通过 Wasm 调用战斗内核。内核遇到无效输入或不支持的战斗规则会直接报错。

## 运行编辑器

在仓库根目录运行 `npm ci`，再用 `npm run setup:rust` 准备项目内的 Rust 和 Wasm 编译目标。也可以按[开发指南](../../docs/development/README.md#环境与启动)使用系统中的 Rust。准备好依赖后，运行 `npm run dev` 启动编辑器。

用 `npm run build` 构建网页。部署在子路径时可以追加 `-- --base /next/`。将输出目录中的 JS 和 Wasm 一起发布，确保服务器以 `application/wasm` 返回模块。改动 Rust 源码后需要重新运行构建或启动命令。也可以用 `npm run build:battle` 只更新内核及其二进制格式声明。

由 Rust 执行战斗，包括整轴预览、拖动重算、技能试排、按键回放、开场属性、旧存档技能形态判定和动作图追踪。网页负责编译方案、提交输入和显示结果。修改战斗规则时，参见[内核状态与执行](../../docs/architecture/combat.md#内核状态与执行)和[战斗切面](../../docs/architecture/checkpoints.md)。

[拖动预览](../../docs/architecture/editor.md#结果发布与拖动)根据最近一次有效的模拟耗时选择执行位置。支持跨源隔离时，主线程和 Worker 的 Wasm 实例通过[同一块内存](../../docs/architecture/checkpoints.md#跨线程交接)轮流操作一场战斗。独立调用内核时，每场战斗仍有自己的内存。

## 构建独立会话

```sh
npm run build:wasm-battle
```

浏览器使用以下同目录产物。使用 HTTP 服务加载模块，建议为 `battle.wasm` 设置 `application/wasm`。

| 文件                      | 用途                                            |
| ------------------------- | ----------------------------------------------- |
| `compiled/compiler.mjs`   | 从正式的游戏数据仓库和方案编译出一份战斗程序    |
| `compiled/client.mjs`     | 创建并独占 Worker，按提交顺序处理命令，拼接回执 |
| `compiled/worker.mjs`     | Worker 启动入口                                 |
| `compiled/standalone.mjs` | 同步会话、结果投影和 Worker 消息处理            |
| `compiled/battle.wasm`    | 无宿主导入的 Rust 战斗内核                      |

编译器和客户端附有供本仓库使用的类型声明。`npm run build:wasm-battle -- --checks` 另行构建对照工具依赖的入口。

## 使用方案

以下示例在 `packages/battle-kernel` 下运行。`repository` 是已装入方案所需定义的 `GameDataRepository`，`scenario` 是正式存档解析得到的 `ScenarioDocument`。编译时指定最终停止帧，避免把中途保存切面的帧误当成整场战斗的终点。

```js
import { prepareBattle } from './compiled/compiler.mjs';
import { BattleWorker } from './compiled/client.mjs';

const end = scenario.battle.simulationRange?.endFrame ?? scenario.battle.durationFrames;
const plan = prepareBattle(repository, scenario, end);
const worker = await BattleWorker.open();
try {
  await worker.load(plan, { transfer: true });
  const cutFrame = Math.floor((plan.initial + end) / 2);
  const prefix = await worker.run(cutFrame);
  const saved = await worker.save();
  try {
    const original = await worker.run();
    await worker.restore(saved);
    const repeated = await worker.run();
    console.log(prefix.frame, original.finalEnemyHealth, repeated.finalEnemyHealth);
  } finally {
    await worker.release(saved);
  }
} finally {
  worker.close();
}
```

- `load` 默认复制程序。指定 `transfer: true` 后，原来的 `plan.data` 缓冲被移交给 Worker，只能使用一次。
- `advance(frame)` 推进战斗，不向调用者发送明细。`run(frame)` 返回截至目标帧的完整 `ScenarioSimulationRun`，省略帧号时运行至编译终点。首次推进会处理初始帧，再次推进至同一帧不会重复执行。
- `run()` 返回本次结果。用 `receiptHistory.get(index)` 读取一条回执，或用 `receiptHistory.forEach(visit, fromSequence)` 从指定序号开始遍历。仅在确实需要连续数组时调用 `toArray()`。主敌人的生命和失衡摘要在 `enemyVitals`，各敌人的摘要按 ID 存在 `enemyVitalsById`。
- `save()` 返回仅在本会话内有效的切面。可多次 `restore(saved)`。最近一次已发布的回执在保存时仍可用，后续同分支请求就只传输新增部分。没有可共享的历史时，接收方取得完整回执。
- 恢复后可在 `run` 前调用 `retime(castId, frame)` 移动一项尚未提交的固定技能或整个连续组。连续组传组头的 ID，包括已禁用的组头。新帧可以跨过其他输入，但必须在当前已处理帧之后且不越过编译终点。同帧操作仍按存档声明顺序处理。新增或删除技能、修改构筑及场景配置需重新编译。
- `release(saved)` 释放切面。`reset()` 依原程序重开战斗，仍可恢复之前的切面。加载另一个程序或关闭 Worker 会使原切面失效。
- 如果推进时发生战斗错误，应恢复有效切面或重置会话。程序解码失败需要重新加载。Worker 发生通信错误会拒绝待处理的请求。

已有自己的 Worker 时，可以在其中直接使用 `compiled/standalone.mjs` 导出的 `IndependentBattle`。构造时传入 `WebAssembly.Module` 和 `plan`。同步调用 `advance(frame)` 后用 `collect()` 取得结果，或用 `run()` 一次运行至终点。无需再创建一个 Worker。

## 使用原生库

其他 Rust 程序可以把本目录作为路径依赖。用 `SharedProgram::new(program)` 验证 Rust 构造的程序，或用 `SharedProgram::from_words(words)` 加载同版编译器的 `Float64Array` 数值。跨进程传输需同时比对 `plan.abi` 与 `endaxis_battle::ABI`。编译程序是版本相关的内部格式，项目存档仍由 Endaxis 管理。

```rust
use endaxis_battle::{Battle, BattleError, SharedProgram};

fn run(program: &SharedProgram) -> Result<f64, BattleError> {
    let mut battle = Battle::from_shared(program.clone());
    let end = battle.program().end;
    let batch = battle.advance(end)?;
    for receipt in batch.iter() {
        println!("{} {:?}", receipt.frame, receipt.event);
    }
    Ok(battle.state()?.damage())
}
```

`advance` 返回本次推进新增的 `ReceiptBatch`。批次借用会话的输出缓冲，下一次可变调用前消费即可。`state()` 提供只读视图，`summary()` 复制结算需要的资源、生命和失衡信息。原生切面的恢复、改轴和释放示例见 [checks/native.rs](checks/native.rs)。

## 验证

```sh
npm run test:wasm-battle
npm run test:wasm-battle -- --corpus <项目文件或目录> --chrome
```

以上命令包含 Rust 单元测试和原生程序构建。Windows 上运行原生程序测试需要 Visual Studio 的 C++ 生成工具和 Windows SDK。单独使用系统中的 Cargo 和 Clippy 时，可在仓库根目录运行以下命令。

```sh
cargo test --locked --manifest-path packages/battle-kernel/Cargo.toml
cargo clippy --locked --manifest-path packages/battle-kernel/Cargo.toml --all-targets --features coverage -- -D warnings
```

默认检查从仓库的游戏数据构造示例，覆盖固定场景、全干员场景、切面恢复、技能试排、按键回放、开场属性、技能形态、动作图追踪和原生与 Wasm 的回执对照。可以组合以下参数。

| 参数                        | 检查内容                                                                                                            |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `--edits`                   | 移动技能，覆盖同帧、跨越其他输入和连续组。每次都与改写存档后从头执行的结果比较                                      |
| `--chrome`                  | 在浏览器中验证独立会话和编辑器 Worker，核对时间轴、按需查询和完整日志。本机使用 Chrome，CI 使用 Playwright Chromium |
| `--corpus <项目文件或目录>` | 增加指定项目中的方案                                                                                                |
| `--manifest <清单文件>`     | 按清单重现同一组样本。与 `--corpus` 二选一                                                                          |
| `--benchmark`               | 额外测量独立会话各阶段耗时，包含浏览器检查                                                                          |

[CI](../../.github/workflows/ci.yml) 使用 `--chrome --edits`，只需要仓库生成的示例。使用清单时，分别将 `ENDAXIS_PUBLIC_INPUT` 和 `ENDAXIS_LOCAL_INPUT` 指向相应的原始项目目录。[输入索引](inputs.mjs)按内容摘要和方案序号查找项目，缺少原文件会报错。样本、构建产物和本地报告分别写入 `examples/`、`compiled/` 和 `analysis/`，均不提交。

### 编辑器性能

运行过 `npm run test:wasm-battle` 后，可以分别测 Worker 往返和实际页面操作。两个脚本默认使用三个示例，也可以在命令末尾追加上次验收的方案序号。

```sh
node packages/battle-kernel/checks/editor.mjs --rounds 5 --all
npm run build -- --outDir tmp/build-wasm
node packages/battle-kernel/checks/interaction.mjs --build tmp/build-wasm --rounds 6
```

- `editor.mjs` 打包编辑器 Worker，核对重新载入、移动锚点和移回原位。`--rounds 0` 只做正确性检查。计时会跳过预热，`analysis/editor.json` 记录主线程取得时间轴预览的耗时、服务内部耗时、切面恢复帧和回执复用量。
- `interaction.mjs` 在生产页面选中可见技能块，逐次按右方向键移动。`--reference` 可省略。两份构建使用相同的 `--base`，部署到子路径时把该参数同时传给打包和测量命令。`analysis/interaction.json` 记录从按键到收到模拟结果后第二次动画帧回调的耗时。第二次回调表示页面已有一次绘制机会。脚本用 Chrome 跟踪记录统计该区间内渲染主线程执行任务的总时长和最长单次时长，另列单次占用至少 50 毫秒的操作次数。读取 Worker 消息的耗时包含在主线程任务中。

执行顺序和各层分工见[战斗执行](../../docs/architecture/combat.md)，切面保存、恢复与失效规则见[战斗切面](../../docs/architecture/checkpoints.md)。
