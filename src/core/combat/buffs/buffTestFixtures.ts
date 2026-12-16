/** 仅供测试构造简化 Buff 句柄；生产编号由各目标的 Buff 容器分配。 */
import type { BuffReference } from '../state/foundationState';
import { CombatBuffContainer } from './combatBuffs';
import type { BuffOperationContainer } from './buffOperationExecutor';

let nextInstanceId = 1;

export function createTestBuffReference(): BuffReference {
  return { ownerId: 'test-buff-owner', instanceId: nextInstanceId++ };
}

/** 不涉及定义编译的动作测试直接操作此宿主持有的真实容器。 */
export class TestBuffTarget<Key extends string> extends CombatBuffContainer<Key> {
  get container() {
    return this;
  }
}

export const emptyBuffContainer = {
  matchesEntityTags: () => false,
  addEntityTags: () => {
    throw new Error('read-only test container');
  },
  removeEntityTags: () => {
    throw new Error('read-only test container');
  },
  bindRestoredRelations: () => {
    throw new Error('read-only test container');
  },
  resolveHandle: () => undefined,
  countMatching: () => 0,
  findFirstMatching: () => undefined,
  findMatching: () => [],
  finishMatching: () => 0,
  holdByIds: () => ({ release: () => undefined }),
} satisfies BuffOperationContainer;
