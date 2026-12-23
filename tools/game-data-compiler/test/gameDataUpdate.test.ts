import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { projectEvents } from '../audit/update/events.ts';
import { runtime } from '../audit/update/replay.ts';
import {
  compareDefinitions,
  compareEvents,
  graphVocabulary,
} from '../scripts/updateAudit/compare.ts';
import { splitUpdateOptions } from '../scripts/updateAudit/options.ts';
import { projectFiles } from '../scripts/updateAudit/replays.ts';
import { summarize } from '../scripts/updateAudit/report.ts';

describe('版本验收输入', () => {
  it('未请求对照时不依赖 Git，可指定多个语料目录或文件', () => {
    expect(splitUpdateOptions(['--publish'])).toEqual({ args: ['--publish'], audit: undefined });
    const { audit, args } = splitUpdateOptions([
      '--timelines',
      '轴',
      '--publish',
      '--audit-base',
      'HEAD~1',
      '--timelines',
      'a.json',
    ]);
    expect(audit).toEqual({
      base: 'HEAD~1',
      timelines: [path.resolve('轴'), path.resolve('a.json')],
    });
    expect(args).toEqual(['--publish']);
    expect(splitUpdateOptions(['--timelines', 'file.json']).audit?.base).toBe('HEAD');
    expect(() => splitUpdateOptions(['--tables-only', '--audit-base', 'HEAD'])).toThrow();
    expect(() => splitUpdateOptions(['--timelines', '--publish'])).toThrow();
    expect(() => splitUpdateOptions(['--audit-base', 'a', '--audit-base', 'b'])).toThrow();
  });
  it('递归收集项目，拒绝空目录，重复提供同一份文件只运行一次', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'endaxis-projects-'));
    try {
      await expect(projectFiles([root])).rejects.toThrow('没有找到');
      const sub = path.join(root, 'sub');
      await fs.mkdir(sub);
      await fs.writeFile(path.join(root, 'note.md'), '');
      await fs.writeFile(path.join(sub, '轴.json'), '{}');
      expect([...(await projectFiles([root])).values()]).toEqual(['sub/轴.json']);
      expect((await projectFiles([root, sub])).size).toBe(1);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe('版本数据与兼容性', () => {
  it('同一关卡保留出生身份但改变属性时报告数值，另一关卡的同名配置不能代替被移除的身份', () => {
    const a = { 'one/spawn': { ratio: 0.5 }, 'two/spawn': {} };
    const result = compareDefinitions(
      { 出生配置: a, 技能引用: { 'a/group/id': true } },
      { 出生配置: { 'one/spawn': { ratio: 1 } }, 技能引用: { 'b/group/id': true } },
    );
    expect(result.changes).toContainEqual({
      section: '出生配置',
      id: 'one/spawn',
      change: '修改',
      fields: [{ field: 'ratio', before: 0.5, after: 1 }],
    });
    expect(result.failures).toHaveLength(2);
    expect(result.failures.join()).toContain('two/spawn');
    expect(result.failures.join()).toContain('a/group/id');
  });
  it('动作词汇取自实际图节点，同名 kind 不计入，配置变动可审阅', () => {
    const result = graphVocabulary({
      干员: {
        a: {
          kind: 'other',
          main: {
            nodes: {
              a: { action: { kind: 'dealDamage', parameters: { staggerBeforeDamage: true } } },
            },
            dataNodes: { x: { expression: { kind: 'tagCheck', tags: ['example'] } } },
          },
        },
      },
    });
    expect(Object.keys(result.动作类型)).toEqual(['dealDamage']);
    expect(Object.keys(result.动作参数)).toEqual(['dealDamage.staggerBeforeDamage']);
    expect(Object.keys(result.使用的标签)).toEqual(['example']);
    expect(compareDefinitions({ '配置/过滤': { x: true } }, { '配置/过滤': {} }).failures).toEqual(
      [],
    );
  });
  it('出生配置被删除只阻塞一次，保留配置下的可用选项丢失也会阻塞', () => {
    const before = {
      出生配置: { 'stage/spawn': true },
      出生选项: { 'stage/spawn/a': true, 'stage/spawn/b': true },
    };
    const removed = compareDefinitions(before, {});
    expect(removed.failures).toEqual(['已发布的出生配置引用失效 stage/spawn']);
    expect(removed.changes).toHaveLength(3);
    expect(compareDefinitions(before, { 出生配置: before.出生配置 }).failures).toHaveLength(2);
  });
});

describe('逐事件验收', () => {
  it('将同一套技能用于一个和两个目标，命中在两种布局中都只出现一次', async () => {
    const rows = await runtime.replay(runtime.skillProject('mimino'));
    expect(rows).toHaveLength(2);
    for (const [i, row] of rows.entries()) {
      expect(row.failure).toBeUndefined();
      expect(row.issues).toEqual([]);
      const hits = row.events.filter(e => e.event === 'DamageApplied');
      expect(new Set(hits.map(e => e.target)).size).toBe(i + 1);
      expect(
        hits.every(e => e.display?.detail.length === 1 && e.display.overview.length === 1),
      ).toBe(true);
    }
  });
  function damage(id: string, value: number, frame = 10) {
    return {
      event: 'DamageApplied',
      frame,
      source: 'op',
      target: 'enemy',
      data: { hitIdentity: id, value },
    };
  }
  it('总伤相同时也发现逐次伤害、帧位、同帧顺序、窗口和资源的变化', () => {
    const first = damage('1', 20);
    const second = damage('2', 10);
    expect(compareEvents([first, second], [damage('1', 10), damage('2', 20)])).toHaveLength(2);
    expect(compareEvents([first], [damage('1', 20, 15)])[0]).toMatchObject({
      beforeFrame: 10,
      afterFrame: 15,
    });
    expect(compareEvents([first, second], [second, first])[0]?.fields[0]?.field).toBe('同帧顺序');
    const sp = { event: 'SpChanged', frame: 10, data: { currentValue: 10 } };
    expect(compareEvents([first, second], [first, sp, second])).toMatchObject([
      { event: 'SpChanged' },
    ]);
    const combo = { event: 'ComboWindowSegment', frame: 11, data: { endFrame: 30 } };
    expect(
      compareEvents([combo], [{ ...combo, data: { endFrame: 31 } }])[0]?.fields[0]?.field,
    ).toBe('endFrame');
  });
  it('忽略步骤重编号，按回执检查两处布局，允许同帧合并，也区分命中归属和数值变化', () => {
    const issues: string[] = [];
    const project = (hitId: string, owner: string[], overview: string[]) =>
      projectEvents(
        [1, 2].map(sequence => ({
          ...damage(String(sequence), 5),
          time: 1 / 3,
          sequence,
          sourceId: 'op',
          targetId: 'enemy',
          data: { value: 5, hitIdentity: String(sequence), hitId, stepKey: hitId },
        })),
        {
          detailOwners: new Map([
            [1, owner],
            [2, ['技能/c']],
          ]),
          overviewOwners: new Map([
            [1, overview],
            [2, ['技能/c']],
          ]),
          missingIcons: [],
          windows: [],
        },
        issues,
      );
    const before = project('a', ['技能/c'], ['技能/c']);
    expect(compareEvents(before, project('b', ['技能/c'], ['技能/c']))).toEqual([]);
    expect(issues).toHaveLength(0);
    const changes = compareEvents(before, project('b', [], ['技能/c', '状态']));
    expect(issues.join()).toContain('详情命中缺失');
    expect(issues.join()).toContain('总览命中重复');
    expect(summarize([{ input: 'case', id: 'id', name: 'test', changes }])).toMatchObject({
      combat: 0,
      display: 1,
    });
  });
});
