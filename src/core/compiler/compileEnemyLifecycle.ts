import type { EnemyLifecycleProgram } from '../combat/enemies/enemyLifecycle';
import type { EnemyLifecycleDocument } from '../project/schema';
import { validateEnemyLifecycle } from '../project/enemyLifecycleValidation';
import type { ValidationIssue } from '../validationFields';

/** 未指定出生帧的敌人随模拟开始入场，包括实际执行的战前准备阶段。 */
export function compileEnemyLifecycle(
  lifecycle: EnemyLifecycleDocument | undefined,
  initialFrame: number,
): EnemyLifecycleProgram {
  if (!Number.isSafeInteger(initialFrame))
    throw new RangeError('initial frame must be a safe integer');
  if (lifecycle === undefined)
    return Object.freeze({
      spawnFrame: initialFrame,
      presenceChanges: Object.freeze([]),
      deathFrame: null,
    });
  const issues: ValidationIssue[] = [];
  validateEnemyLifecycle(lifecycle, 'enemy.lifecycle', issues);
  if (issues.length)
    throw new Error(issues.map(issue => `${issue.path}: ${issue.message}`).join('\n'));
  return Object.freeze({
    spawnFrame: lifecycle.spawnFrame,
    presenceChanges: Object.freeze(
      lifecycle.presenceChanges.map(({ frame, present }) => Object.freeze({ frame, present })),
    ),
    deathFrame: lifecycle.deathFrame ?? null,
  });
}
