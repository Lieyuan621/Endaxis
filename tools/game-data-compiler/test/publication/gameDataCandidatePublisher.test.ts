import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { publishGameDataCandidate } from '../../src/compiler/publication/gameDataCandidatePublisher.ts';
import { writeGeneratedDefinitionFiles } from '../../src/compiler/publication/writeGeneratedDefinitionFiles.ts';
import type * as CompilerIo from '../../src/io.ts';

const failRename = vi.hoisted(() =>
  vi.fn<(source: string, target: string) => boolean | Promise<boolean>>(),
);
vi.mock('../../src/io.ts', async importOriginal => {
  const actual = await importOriginal<typeof CompilerIo>();
  return {
    ...actual,
    renameWithRetry: async (source: string, destination: string) => {
      if (await failRename(source, destination)) throw new Error('injected install failure');
      await actual.renameWithRetry(source, destination);
    },
  };
});

const roots: string[] = [];
const isSecondStagedOutput = (source: string) => source.endsWith(path.join('s', '1'));

function failCleanup() {
  const remove = fs.rm;
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(fs, 'rm').mockImplementation(async (value, options) => {
    if (!path.basename(String(value)).startsWith('game-data-publish-'))
      return remove(value, options);
    await remove(path.join(String(value), 'b', '1'), { recursive: true });
    throw new Error('injected cleanup failure');
  });
  return warning;
}

afterEach(async () => {
  vi.restoreAllMocks();
  failRename.mockReset();
  for (const root of roots.splice(0)) await fs.rm(root, { recursive: true, force: true });
});

async function setup() {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'endaxis-publish-')));
  roots.push(root);
  const candidateRoot = path.join(root, 'tmp', 'candidate');
  await fs.mkdir(path.join(candidateRoot, 'generated'), { recursive: true });
  await fs.writeFile(path.join(candidateRoot, 'generated', 'new.ts'), 'new');
  await fs.mkdir(path.join(candidateRoot, 'locales'), { recursive: true });
  await fs.writeFile(path.join(candidateRoot, 'locales', 'zh.json'), '{"new":true}');
  await fs.mkdir(path.join(root, 'generated'), { recursive: true });
  await fs.writeFile(path.join(root, 'generated', 'stale.ts'), 'stale');
  await fs.mkdir(path.join(root, 'locales'), { recursive: true });
  await fs.writeFile(path.join(root, 'locales', 'zh.json'), '{"old":true}');
  const publish = () =>
    publishGameDataCandidate({
      projectRoot: root,
      candidateRoot,
      directoryOutputs: ['generated'],
      fileOutputs: ['locales/zh.json'],
    });
  return { root, candidateRoot, publish };
}

describe('game-data candidate publisher', () => {
  it('replaces complete directories and exact files, removing stale generated members', async () => {
    const { root, publish } = await setup();
    const result = await publish();
    expect(result).toMatchObject({ directoryCount: 1, fileCount: 1 });
    await expect(fs.readFile(path.join(root, 'generated', 'new.ts'), 'utf8')).resolves.toBe('new');
    await expect(fs.stat(path.join(root, 'generated', 'stale.ts'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(fs.readFile(path.join(root, 'locales', 'zh.json'), 'utf8')).resolves.toBe(
      '{"new":true}',
    );
  });

  it('can replace a nested directory with a file and a file with a directory', async () => {
    const { root, candidateRoot, publish } = await setup();
    await fs.mkdir(path.join(root, 'generated', 'new.ts', 'nested'), { recursive: true });
    await fs.writeFile(path.join(root, 'generated', 'new.ts', 'nested', 'old.ts'), 'old');
    await fs.mkdir(path.join(candidateRoot, 'generated', 'stale.ts'));
    await fs.writeFile(path.join(candidateRoot, 'generated', 'stale.ts', 'child.ts'), 'child');
    await publish();
    expect(await fs.readFile(path.join(root, 'generated', 'new.ts'), 'utf8')).toBe('new');
    expect(await fs.readFile(path.join(root, 'generated', 'stale.ts', 'child.ts'), 'utf8')).toBe(
      'child',
    );
  });

  it('rejects links and overlapping targets before changing formal outputs', async () => {
    const { root, candidateRoot } = await setup();
    await expect(
      publishGameDataCandidate({
        projectRoot: root,
        candidateRoot,
        directoryOutputs: ['generated'],
        fileOutputs: ['generated/new.ts'],
      }),
    ).rejects.toThrow('overlap');
    expect(await fs.readFile(path.join(root, 'generated', 'stale.ts'), 'utf8')).toBe('stale');

    // Windows 文件 symlink 需要额外系统权限；junction 同样由 lstat 识别为链接，
    // 在文件/目录种类判断前触发相同的拒绝分支，保留真实文件系统验证。
    await fs.symlink(
      process.platform === 'win32'
        ? path.join(candidateRoot, 'generated')
        : path.join(candidateRoot, 'locales', 'zh.json'),
      path.join(candidateRoot, 'locales', 'link'),
      process.platform === 'win32' ? 'junction' : 'file',
    );
    await expect(
      publishGameDataCandidate({
        projectRoot: root,
        candidateRoot,
        directoryOutputs: [],
        fileOutputs: ['locales/link'],
      }),
    ).rejects.toThrow('link is not allowed');
    expect(await fs.readFile(path.join(root, 'locales', 'zh.json'), 'utf8')).toBe('{"old":true}');
  });

  it('validates every target before changing any formal output', async () => {
    const { root, candidateRoot } = await setup();
    await fs.mkdir(path.join(candidateRoot, 'linked-locales'), { recursive: true });
    await fs.writeFile(path.join(candidateRoot, 'linked-locales', 'zh.json'), 'candidate');
    const external = path.join(root, 'external');
    await fs.mkdir(external);
    await fs.symlink(external, path.join(root, 'linked-locales'), 'junction');

    await expect(
      publishGameDataCandidate({
        projectRoot: root,
        candidateRoot,
        directoryOutputs: ['generated'],
        fileOutputs: ['linked-locales/zh.json'],
      }),
    ).rejects.toThrow('target parent is a link');
    await expect(fs.readFile(path.join(root, 'generated', 'stale.ts'), 'utf8')).resolves.toBe(
      'stale',
    );
    await expect(fs.stat(path.join(root, 'generated', 'new.ts'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(fs.stat(path.join(external, 'zh.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('restores the exact previous trees after a mid-install failure', async () => {
    const { root, publish } = await setup();
    await fs.mkdir(path.join(root, 'generated', 'nested'), { recursive: true });
    await fs.writeFile(path.join(root, 'generated', 'nested', 'old.txt'), 'old nested');
    failRename.mockImplementation(isSecondStagedOutput);

    await expect(publish()).rejects.toThrow('injected install failure');

    await expect(fs.readFile(path.join(root, 'generated', 'stale.ts'), 'utf8')).resolves.toBe(
      'stale',
    );
    await expect(
      fs.readFile(path.join(root, 'generated', 'nested', 'old.txt'), 'utf8'),
    ).resolves.toBe('old nested');
    await expect(fs.stat(path.join(root, 'generated', 'new.ts'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
    await expect(fs.readFile(path.join(root, 'locales', 'zh.json'), 'utf8')).resolves.toBe(
      '{"old":true}',
    );
  });

  it('restores an old output whose filesystem kind differs from the candidate', async () => {
    const { root, publish } = await setup();
    await fs.rm(path.join(root, 'generated'), { recursive: true });
    await fs.writeFile(path.join(root, 'generated'), 'old file at directory output');
    failRename.mockImplementation(isSecondStagedOutput);

    await expect(publish()).rejects.toThrow('injected install failure');

    await expect(fs.readFile(path.join(root, 'generated'), 'utf8')).resolves.toBe(
      'old file at directory output',
    );
  });

  it('removes a newly created output on rollback and preserves the original error if cleanup fails', async () => {
    const { root, publish } = await setup();
    const target = path.join(root, 'generated');
    await fs.rm(target, { recursive: true });
    failRename.mockImplementation(isSecondStagedOutput);
    const warning = failCleanup();
    await expect(publish()).rejects.toThrow('injected install failure');
    await expect(fs.stat(target)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(warning).toHaveBeenCalledOnce();
  });

  it('keeps the full indexed backup and reports its location when a restore fails partway', async () => {
    const { root, publish } = await setup();
    await fs.writeFile(path.join(root, 'generated', 'other.ts'), 'other');
    let restoring = 0;
    failRename.mockImplementation((source, target) => {
      if (isSecondStagedOutput(source)) return true;
      return ['stale.ts', 'other.ts'].includes(path.basename(target)) && ++restoring === 2;
    });
    const error = await publish().catch((error: unknown) => error);
    const [transaction] = (await fs.readdir(path.join(root, 'tmp'))).filter(name =>
      name.startsWith('game-data-publish-'),
    );
    const backup = path.join(root, 'tmp', transaction!, 'b', '0');
    expect(error).toBeInstanceOf(AggregateError);
    expect(String(error)).toContain(`generated from ${backup}`);
    expect(await fs.readFile(path.join(backup, 'stale.ts'), 'utf8')).toBe('stale');
    expect(await fs.readFile(path.join(backup, 'other.ts'), 'utf8')).toBe('other');
    expect(await fs.readFile(path.join(root, 'locales', 'zh.json'), 'utf8')).toBe('{"old":true}');
  });

  it('keeps committed outputs if workspace cleanup fails after deleting part of the backup', async () => {
    const { root, publish } = await setup();
    const warning = failCleanup();
    await expect(publish()).resolves.toMatchObject({ directoryCount: 1, fileCount: 1 });
    expect(warning).toHaveBeenCalledWith(
      expect.stringContaining(path.join(root, 'tmp', 'game-data-publish-')),
      expect.any(Error),
    );
    expect(await fs.readFile(path.join(root, 'generated', 'new.ts'), 'utf8')).toBe('new');
    expect(await fs.readFile(path.join(root, 'locales', 'zh.json'), 'utf8')).toBe('{"new":true}');
  });
});

describe('generated definition directory replacement', () => {
  const files = [{ relativePath: 'new.ts', content: 'new' }];

  it('restores the previous directory and removes the workspace after a failed install', async () => {
    const { root } = await setup();
    const target = path.join(root, 'generated');
    failRename.mockImplementation(source => path.basename(source) === 'staging');
    await expect(writeGeneratedDefinitionFiles(target, files)).rejects.toThrow(
      'injected install failure',
    );
    expect(await fs.readFile(path.join(target, 'stale.ts'), 'utf8')).toBe('stale');
    expect((await fs.readdir(root)).some(name => name.startsWith('.endaxis-'))).toBe(false);
  });

  it.each(['failure', 'occupied'])('retains the original backup on rollback %s', async mode => {
    const { root } = await setup();
    const target = path.join(root, 'generated');
    failRename.mockImplementation(async (source, destination) => {
      if (destination !== target) return false;
      if (mode === 'occupied' && path.basename(source) === 'staging')
        await fs.writeFile(target, 'external');
      return true;
    });
    const error = await writeGeneratedDefinitionFiles(target, files).catch(
      (error: unknown) => error,
    );
    const [workspace] = (await fs.readdir(root)).filter(name =>
      name.startsWith('.endaxis-definition-directory-'),
    );
    const backup = path.join(root, workspace!, 'backup');
    expect(error).toBeInstanceOf(AggregateError);
    expect(String(error)).toContain(backup);
    expect(await fs.readFile(path.join(backup, 'stale.ts'), 'utf8')).toBe('stale');
    if (mode === 'occupied') {
      expect(await fs.readFile(target, 'utf8')).toBe('external');
      expect(failRename).toHaveBeenCalledTimes(2);
    }
  });
});
