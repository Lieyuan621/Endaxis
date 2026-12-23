import type { TimelineDetails } from '../../../application/simulation/timelinePreview';
import type { CombatObjectOrigins } from '../../../core/projection/combatObjectOrigins';
import type { CombatObjectIconResolver } from './combatObjectIcons';
import type { CombatObjectOwnName } from './combatObjectNames';

/** 每张来源图和所在详情面板共享同一份模拟结果及名称、图标解析规则。 */
export interface CombatObjectView {
  readonly origins: CombatObjectOrigins;
  readonly details?: TimelineDetails;
  readonly operatorLabel: (operatorId: string) => string;
  readonly objectName?: CombatObjectOwnName;
  readonly objectIcon?: CombatObjectIconResolver;
  readonly actionPresentation?: (
    ownerId: string,
    actionId: string,
  ) => { name: string; kind: string } | undefined;
}
