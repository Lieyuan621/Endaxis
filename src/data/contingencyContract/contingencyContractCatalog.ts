import type { ContingencyContractTagDefinition } from '../../../packages/game-data-contract/src/mechanics';
import { contingencyContractTagDefinitions as firstTags } from './generated/contingencyContract.indie_contract001.generated';
import { contingencyContractTagDefinitions as secondTags } from './generated/contingencyContract.indie_contract002.generated';
import { CONTINGENCY_CONTRACT_MECHANIC_PREFIX } from './contingencyContractAdapter';
import { contractBlockedReasons, contractOmittedReasons } from './definitions';

export type ContingencyContractTagSupport = 'supported' | 'blocked' | 'omitted';
export const contingencyContractSeasons = [
  {
    id: 1,
    gameId: 'indie_contract001',
    nameKey: 'contingencyContract.operations.indie_contract001',
  },
  {
    id: 2,
    gameId: 'indie_contract002',
    nameKey: 'contingencyContract.operations.indie_contract002',
  },
] as const;

export interface ContingencyContractTagPresentation extends ContingencyContractTagDefinition {
  readonly season: number;
  readonly support: ContingencyContractTagSupport;
  readonly supportReason?: string;
}

function presentTags(
  season: number,
  tags: readonly ContingencyContractTagDefinition[],
): ContingencyContractTagPresentation[] {
  return tags.map(tag => {
    const support: ContingencyContractTagSupport = Object.hasOwn(contractBlockedReasons, tag.tagId)
      ? 'blocked'
      : Object.hasOwn(contractOmittedReasons, tag.tagId)
        ? 'omitted'
        : 'supported';
    const reason = contractBlockedReasons[tag.tagId] ?? contractOmittedReasons[tag.tagId];
    return Object.freeze({
      ...tag,
      season,
      support,
      lockIds: Object.freeze([...tag.lockIds]),
      blackboard: Object.freeze(tag.blackboard),
      ...(reason === undefined ? {} : { supportReason: reason }),
    });
  });
}
export const contingencyContractTags = Object.freeze([
  ...presentTags(1, firstTags),
  ...presentTags(2, secondTags),
]);

const tagsById = new Map(contingencyContractTags.map(tag => [tag.tagId, tag]));
export function contractTagForMechanic(id: string) {
  if (!id.startsWith(CONTINGENCY_CONTRACT_MECHANIC_PREFIX)) return undefined;
  return tagsById.get(Number(id.slice(CONTINGENCY_CONTRACT_MECHANIC_PREFIX.length)));
}

export function contingencyContractMechanicId(tagId: number): string {
  return `${CONTINGENCY_CONTRACT_MECHANIC_PREFIX}${tagId}`;
}

export function isContingencyContractTagLocked(
  selectedTagIds: readonly number[],
  tagId: number,
): boolean {
  const target = tagsById.get(tagId);
  if (target === undefined || selectedTagIds.includes(tagId) || target.lockIds.length === 0) {
    return false;
  }
  return target.lockIds.some(key => !selectedTagIds.some(id => tagsById.get(id)?.keyId === key));
}

/** 同一原生 conflictId 的不同等级互斥；其他已选词条保持原顺序。 */
export function toggleContingencyContractTag(
  selectedTagIds: readonly number[],
  tagId: number,
): readonly number[] {
  const target = tagsById.get(tagId);
  if (target === undefined) return selectedTagIds;
  if (selectedTagIds.includes(tagId)) return selectedTagIds.filter(id => id !== tagId);
  if (isContingencyContractTagLocked(selectedTagIds, tagId)) return selectedTagIds;
  const remaining = target.conflictId
    ? selectedTagIds.filter(id => tagsById.get(id)?.conflictId !== target.conflictId)
    : selectedTagIds;
  return [...remaining, tagId];
}
