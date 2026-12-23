// 先从 Rust 产物提取协议，再打包使用它的网页入口。
import './bridge/build.mjs';
await import('./bridge/host.mjs');
