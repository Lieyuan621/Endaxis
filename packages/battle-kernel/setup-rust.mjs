import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  localEnv,
  localRoot,
  runRust,
  rustupName,
  rustVersion,
  wasmSysroot,
  wasmTarget,
} from './toolchain.mjs';

// 校验值来自 Rust 官方归档中各平台的 rustup-init[.exe].sha256。
const rustupVersion = '1.29.4';
const hosts = {
  'win32-x64': [
    'x86_64-pc-windows-msvc',
    '0dc87b5146cae6cc2f7dd73ba0c44d5937cdbb50b3937d6a5bb3b9a8f303876b',
  ],
  'win32-arm64': [
    'aarch64-pc-windows-msvc',
    '0d1c9c7694cc96d5d578fbc014b0dad3ee9672759a8647e2db36198ba9fa8297',
  ],
  'darwin-x64': [
    'x86_64-apple-darwin',
    'f97e49b1b02ec47930267463c8f1167971e1cef8b664ef98eabb891cdd420d40',
  ],
  'darwin-arm64': [
    'aarch64-apple-darwin',
    '217d1f3386b158fa54c14e234bf59b060abfb955d511e2603e94ace0467796f8',
  ],
  'linux-x64': [
    'x86_64-unknown-linux-gnu',
    'dd881cd289f588cae10e098b675fe77e2dc66cba7246a2ef2381f33a0f363c13',
  ],
  'linux-arm64': [
    'aarch64-unknown-linux-gnu',
    '62688ed6e38d7331725d3d7d6029811188350be85d74f07f6edf22929a8a9125',
  ],
};

async function download(url) {
  // Node 22.12 的 fetch 不读取 HTTPS_PROXY，配置代理时使用系统 curl。
  if (process.env.HTTPS_PROXY || process.env.https_proxy) {
    return execFileSync('curl', ['-q', '-fsSL', '--proto', '=https', '--max-time', '120', url], {
      maxBuffer: 32 * 1024 * 1024,
    });
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw Error(`下载 rustup 失败，HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function install() {
  const platform = `${process.platform}-${process.arch}`;
  const distribution = hosts[platform];
  if (!distribution) throw Error(`${platform} 请按开发指南手动安装 Rust 和 ${wasmTarget}。`);
  const [host, sha256] = distribution;
  const file = process.platform === 'win32' ? 'rustup-init.exe' : 'rustup-init';
  const url = `https://static.rust-lang.org/rustup/archive/${rustupVersion}/${host}/${file}`;
  console.log(`正在下载 ${url}`);
  const bytes = await download(url);
  if (createHash('sha256').update(bytes).digest('hex') !== sha256) {
    throw Error('rustup 的 SHA-256 校验失败，已停止安装。');
  }

  mkdirSync(path.dirname(localRoot), { recursive: true });
  const staging = mkdtempSync(localRoot + '-');
  try {
    // 直接作为 rustup 运行，只安装工具链，跳过用户级安装和 PATH 注册。
    const rustup = path.join(staging, rustupName);
    writeFileSync(rustup, bytes, { mode: 0o700 });
    execFileSync(
      rustup,
      [
        'toolchain',
        'install',
        rustVersion,
        '--profile',
        'minimal',
        '--target',
        wasmTarget,
        '--no-self-update',
      ],
      { env: { ...process.env, ...localEnv(staging) }, stdio: 'inherit' },
    );
    renameSync(staging, localRoot);
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

try {
  if (!existsSync(localRoot)) await install();
  if (!existsSync(path.join(localRoot, rustupName))) throw Error('缺少项目内的 rustup。');
  wasmSysroot();
  runRust('cargo', ['--version'], { stdio: 'inherit' });
  console.log(`Rust ${rustVersion} 和 ${wasmTarget} 已就绪，目录为 ${localRoot}`);
} catch (error) {
  console.error('项目内 Rust 工具链准备失败。', error.cause?.message ?? error.message);
  if (existsSync(localRoot)) console.error('请删除 tmp/rust 后重新运行 npm run setup:rust。');
  process.exitCode = 1;
}
