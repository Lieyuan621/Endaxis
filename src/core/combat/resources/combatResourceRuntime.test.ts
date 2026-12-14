import { createTestResources } from './fixtures/resources';
import { describe, expect, it } from 'vitest';
import { CombatClock } from '../time/combatClock';
import { CombatReceiptCollector } from '../receipt/combatReceipt';
import { CombatResourceRuntime } from './combatResourceRuntime';
import { CombatResources } from './combatResources';

describe('CombatResourceRuntime', () => {
  it('makes the frame recovery visible to later ability systems', () => {
    const resources = new CombatResources(
      createTestResources({
        sp: 99,
        spRecovery: { valuePerSecond: 30, pauseDuration: 1, pauseRemaining: 0 },
      }),
    );
    const clock = new CombatClock();
    const receipt = new CombatReceiptCollector();
    const resourcesRuntime = new CombatResourceRuntime(resources, clock, receipt);
    const tick = () => {
      clock.advanceFrame();
      resourcesRuntime.advanceFrame();
    };

    clock.initializeFrame(-2);
    tick();
    tick();
    expect(resources.sp).toBe(99);
    expect(receipt.entries).toEqual([]);
    tick();

    expect(resources.sp).toBe(100);
    expect(receipt.entries).toEqual([
      {
        sequence: 0,
        frame: 1,
        time: 1 / 30,
        event: 'SpChanged',
        data: {
          recipient: 'team',
          baseValue: 1,
          requestedValue: 1,
          actualValue: 1,
          previousValue: 99,
          currentValue: 100,
          gainKind: 'gain',
          source: 'autoRecovery',
        },
      },
    ]);

    const runtime = new CombatResourceRuntime(resources, clock, receipt);
    runtime.advance(0);
    expect(resources.sp).toBe(100);
    runtime.advance(1 / 60);
    expect(resources.sp).toBe(100.5);
  });
});
