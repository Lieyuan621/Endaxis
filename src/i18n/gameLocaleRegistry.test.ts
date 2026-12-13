import { describe, expect, it, vi } from 'vitest';
import { GameLocaleRegistry, GameTextResourceNotLoadedError } from './gameLocaleRegistry';
import type { GameTextFamilyTables } from './localeResourceLoaders';

describe('GameLocaleRegistry', () => {
  it('throws a specific error when a synchronous read precedes loading', () => {
    const registry = new GameLocaleRegistry(vi.fn());

    expect(() => registry.getFamily('zh-CN', 'operators')).toThrow(GameTextResourceNotLoadedError);
    expect(() => registry.getFamily('zh-CN', 'operators')).toThrow(
      "game text resource family 'operators' for locale 'zh-CN' (game locale 'zh') is not loaded",
    );
  });

  it('deduplicates concurrent family loads and exposes the committed table synchronously', async () => {
    const stages: GameTextFamilyTables['stages'] = { arena: '训练场' };
    const loadFamily = vi.fn().mockResolvedValue(stages);
    const registry = new GameLocaleRegistry(loadFamily);
    const first = registry.ensureFamily('zh-CN', 'stages');
    const second = registry.ensureFamily('zh-CN', 'stages');
    expect(second).toBe(first);
    expect(loadFamily).toHaveBeenCalledTimes(1);
    await expect(first).resolves.toBe(stages);
    expect(registry.getFamily('zh-CN', 'stages')).toBe(stages);
  });

  it('does not commit a failed gears load and permits a complete retry', async () => {
    const gears: GameTextFamilyTables['gears'] = {
      gearpieces: { armor: { name: 'Armor' } },
      gearsets: { set: { setName: 'Set', description: 'Effect' } },
    };
    const loadFamily = vi
      .fn()
      .mockRejectedValueOnce(new Error('gear family incomplete'))
      .mockResolvedValueOnce(gears);
    const registry = new GameLocaleRegistry(loadFamily);

    await expect(registry.ensureFamily('en', 'gears')).rejects.toThrow('gear family incomplete');
    expect(() => registry.getFamily('en', 'gears')).toThrow(GameTextResourceNotLoadedError);

    await expect(registry.ensureFamily('en', 'gears')).resolves.toBe(gears);
    expect(registry.getFamily('en', 'gears')).toBe(gears);
    expect(loadFamily).toHaveBeenCalledTimes(2);
  });
});
