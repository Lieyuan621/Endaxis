import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Catalog, UpdateRuntime } from './contract.ts';
import { unzipSync } from 'fflate';
import { createCandidateRuntimeServer } from '../../src/compiler/publication/candidateRuntimeServer.ts';
import { collectGameAssetReferences } from '../../src/compiler/publication/candidateAssetCheck.ts';
import { OPERATOR_DEFINITION_OUTPUTS } from '../operatorDefinitionOutputs.ts';
import {
  GAME_DATA_PUBLISH_DIRECTORY_OUTPUTS,
  GAME_DATA_PUBLISH_FILE_OUTPUTS,
  GAME_LOCALE_FILES,
} from '../gameDataOutputs.ts';
import { graphVocabulary } from './compare.ts';

const projectRoot = path.resolve(import.meta.dirname, '../../../..');
const battleBuild = 'packages/battle-kernel/bridge/build.mjs';
const snapshotPaths = [
  'src',
  'packages',
  'tools/game-data-compiler/config',
  'tools/game-data-compiler/src',
];
const outputs = [...GAME_DATA_PUBLISH_DIRECTORY_OUTPUTS, ...GAME_DATA_PUBLISH_FILE_OUTPUTS];
export const reportRoot = path.join(projectRoot, 'tmp/game-data-update');

export function resolveCommit(ref: string) {
  return execFileSync('git', ['rev-parse', '--verify', '--end-of-options', `${ref}^{commit}`], {
    cwd: projectRoot,
    encoding: 'utf8',
  }).trim();
}

export function buildBattle(root = projectRoot) {
  execFileSync(process.execPath, [battleBuild], { cwd: root, stdio: 'inherit' });
}

/** 只取已选本地提交中的运行时、定义和配置，不切换分支，不把未提交文件混入基准。 */
export async function extractBase(commit: string, dir: string) {
  const paths = [...snapshotPaths, 'public', 'tsconfig.app.json'];
  const archive = execFileSync('git', ['archive', '--format=zip', '-0', commit, '--', ...paths], {
    cwd: projectRoot,
    maxBuffer: 128 * 1024 * 1024,
  });
  const files = unzipSync(archive);
  if (!files[battleBuild]) throw new Error(`基准提交 ${commit} 缺少战斗内核构建脚本，无法对照`);
  for (const [file, bytes] of Object.entries(files)) {
    if (file.endsWith('/')) continue;
    const dest = path.resolve(dir, file);
    if (!dest.startsWith(dir + path.sep)) throw new Error(`无效的 Git 路径 ${file}`);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    await fs.writeFile(dest, bytes);
  }

  // setup:rust 安装在工作树的 tmp 下，快照中的构建脚本也按仓库根目录查找它。
  const rust = path.join(projectRoot, 'tmp/rust');
  if (existsSync(rust)) {
    await fs.mkdir(path.join(dir, 'tmp'), { recursive: true });
    await fs.symlink(rust, path.join(dir, 'tmp/rust'), 'junction');
  }
  // Git 不含生成的 Wasm 和协议文件，必须使用基准提交自己的构建脚本。
  buildBattle(dir);
}

export async function loadVersion(
  view: { kind: 'base' | 'candidate'; root: string } | { kind: 'worktree' },
) {
  const root = view.kind === 'worktree' ? projectRoot : view.root;
  if (view.kind === 'candidate') {
    for (const item of outputs) {
      try {
        await fs.access(path.join(root, item));
      } catch {
        throw new Error(`候选不完整，缺少 ${item}`);
      }
    }
  }
  const server = await createCandidateRuntimeServer(
    view.kind === 'worktree'
      ? { projectRoot }
      : {
          projectRoot,
          candidateRoot: root,
          replacementPaths: view.kind === 'base' ? snapshotPaths : outputs,
        },
  );
  try {
    const { runtime } = (await server.ssrLoadModule(
      '/tools/game-data-compiler/audit/update/replay.ts',
    )) as { runtime: UpdateRuntime };
    const definitions = runtime.catalog();
    const catalog: Catalog = { ...definitions, ...graphVocabulary(definitions) };
    // 从各自版本枚举配置，新版本新增的裁剪表在旧版可以不存在。
    const config = path.join(
      view.kind === 'base' ? root : projectRoot,
      'tools/game-data-compiler/config',
    );
    for (const file of (await fs.readdir(config, { recursive: true })).sort()) {
      if (file.endsWith('.json')) {
        catalog[`配置/${file.replaceAll('\\', '/')}`] = JSON.parse(
          await fs.readFile(path.join(config, file), 'utf8'),
        );
      } else if (file.endsWith('.ts')) {
        const module = await server.ssrLoadModule(
          '/@fs/' + path.join(config, file).replaceAll('\\', '/'),
        );
        for (const [name, values] of Object.entries(module)) {
          if (!values || typeof values !== 'object') continue;
          const entries =
            values instanceof Map
              ? [...values]
              : values instanceof Set
                ? Array.from(values, key => [key, true])
                : Object.entries(values);
          catalog[`配置/${name}`] = Object.fromEntries(entries);
        }
      }
    }
    const names = new Map<string, string>();
    for (const file of GAME_LOCALE_FILES) {
      const data = JSON.parse(
        await fs.readFile(path.join(root, 'src/i18n/game-locales', file), 'utf8'),
      );
      const section = file.slice(0, -5);
      catalog[section] = data;
      if (section.startsWith('zh/')) {
        for (const [id, text] of Object.entries(data)) {
          if (typeof text === 'string') names.set(id, text);
          else if (text && typeof text === 'object') {
            if ('name' in text && typeof text.name === 'string') names.set(id, text.name);
            else if ('setName' in text && typeof text.setName === 'string')
              names.set(id, text.setName);
          }
        }
      }
    }
    const failures: string[] = [];
    if (view.kind !== 'base') {
      const registered = new Set(Object.keys(definitions.干员!));
      for (const file of OPERATOR_DEFINITION_OUTPUTS) {
        const slug = path.basename(file, '.generated.ts');
        if (!registered.delete(slug)) failures.push(`干员没有在正式目录中注册 ${slug}`);
      }
      for (const slug of registered) failures.push(`干员没有进入生成清单 ${slug}`);
      const paths = new Set(Object.values(definitions.图片!));
      const references = await collectGameAssetReferences(
        root,
        outputs.filter(file => file.startsWith('src/')),
      );
      for (const [file, owners] of references)
        if (!paths.has(file)) failures.push(`图片未登记 ${file} · ${[...owners].join('、')}`);
    }
    const icons: Record<string, string> = {};
    for (const [id, name] of Object.entries(definitions.图片!)) {
      if (typeof name !== 'string') throw new Error(`无效的图片路径 ${id}`);
      try {
        const bytes = await fs.readFile(path.join(root, 'public', name));
        icons[id] = createHash('sha256').update(bytes).digest('hex');
      } catch {
        failures.push(`图片文件无法读取 ${name}`);
      }
    }
    catalog.图片 = icons;
    return { runtime, catalog, names, failures, close: () => server.close() };
  } catch (error) {
    await server.close();
    throw error;
  }
}
