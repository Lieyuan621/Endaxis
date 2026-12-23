import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const rustVersion = '1.87.0';
export const wasmTarget = 'wasm32-unknown-unknown';
export const rustupName = process.platform === 'win32' ? 'rustup.exe' : 'rustup';
export const localRoot = path.resolve(
  import.meta.dirname,
  '../../tmp/rust',
  `${process.platform}-${process.arch}-${rustVersion}`,
);

export function localEnv(root) {
  return {
    RUSTUP_HOME: path.join(root, 'home'),
    CARGO_HOME: path.join(root, 'cargo'),
    RUSTUP_TOOLCHAIN: rustVersion,
  };
}

// setup:rust 在安装完成后才将目录移到 localRoot。构建本身不下载工具。
export function runRust(tool, args, options = {}) {
  const rustup = path.join(localRoot, rustupName);
  if (existsSync(rustup)) {
    const env = { ...process.env, ...options.env, ...localEnv(localRoot) };
    // Unix 上 rustup run 依赖用户目录中的命令代理。项目内安装没有这些代理。
    if (tool === 'cargo') {
      for (const name of ['rustc', 'rustdoc']) {
        env[name.toUpperCase()] = execFileSync(rustup, ['which', name], {
          env,
          encoding: 'utf8',
        }).trim();
      }
    }
    return execFileSync(rustup, ['run', rustVersion, tool, ...args], { ...options, env });
  }
  try {
    return execFileSync(tool, args, options);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    console.error(`找不到 ${tool}。请运行 npm run setup:rust，或安装 Rust 后重新打开终端。`);
    process.exit(1);
  }
}

export function wasmSysroot() {
  const [sysroot, targetLib] = runRust(
    'rustc',
    ['--target', wasmTarget, '--print', 'sysroot', '--print', 'target-libdir'],
    { cwd: import.meta.dirname, encoding: 'utf8' },
  )
    .trim()
    .split(/\r?\n/);
  if (!existsSync(targetLib)) {
    const hint = existsSync(localRoot)
      ? '请删除 tmp/rust 后重新运行 npm run setup:rust。'
      : `请运行 rustup target add ${wasmTarget} 或 npm run setup:rust。`;
    console.error(`缺少 ${wasmTarget} 编译目标。${hint}`);
    process.exit(1);
  }
  return sysroot;
}
