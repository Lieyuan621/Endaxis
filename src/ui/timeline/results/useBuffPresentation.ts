import { computed, type ComputedRef } from 'vue';
import { elementalAttachments } from '../../../data/buffs/elementalAttachments';
import type {
  BuffTimelineSegment,
  DisplayBuffTimelineSegment,
} from '../../../core/projection/buffTimelineViz';
import { resolveImage } from '../../imageResources';
import type { BuffDetailInstance, BuffDetailTarget } from './buffDetail';
import {
  type BuffDisplayI18n,
  resolveBuffDisplayName,
  resolveBuffEffectSummary,
} from './buffDisplayName';
import { isPhysicalStatusRowBuff } from '../../../core/projection/enemyStatusVisibility';

type BuffLabel = (segment: BuffTimelineSegment) => string | undefined;

export const attachmentBuffIds: ReadonlySet<string> = new Set(
  elementalAttachments.buffs
    .filter(buff => buff.role?.kind === 'elementalAttachment')
    .map(buff => buff.id),
);

interface BuffLabels {
  sourceName: BuffLabel;
  displayName: BuffLabel;
  icon: BuffLabel;
}

export type BuffTimelinePresentation = ReturnType<typeof useBuffPresentation>;

interface BuffPresentation {
  readonly title: string;
  readonly tooltip: string;
  readonly icon: string | undefined;
}
/** 全局回执序号会随其他技能的编辑变化。同一实例同帧切段时按显示顺序区分。 */
export function createBuffSegmentKey() {
  const counts = new Map<string, number>();
  return (segment: BuffTimelineSegment) => {
    const key = `${segment.targetId}:${segment.buffId}:${segment.instanceId}:${segment.startFrame}`;
    const index = counts.get(key) ?? 0;
    counts.set(key, index + 1);
    return `${key}:${index}`;
  };
}

/** 轨道只解析可见段的名称、图标和悬停提示。历史窗口在打开详情时再逐项解析。 */
export function useBuffPresentation(
  labels: BuffLabels,
  i18n: BuffDisplayI18n,
  surface: 'track' | 'enemy',
) {
  const presentations = new WeakMap<DisplayBuffTimelineSegment, ComputedRef<BuffPresentation>>();
  const icon = (buff: BuffTimelineSegment) =>
    surface === 'enemy' && isPhysicalStatusRowBuff(buff)
      ? resolveImage(buff.icon)
      : (labels.icon(buff) ?? resolveImage(buff.icon));
  const title = (buff: BuffTimelineSegment) =>
    labels.displayName(buff) ?? (labels.sourceName(buff)?.trim() || buff.buffId);

  function presentationFor(segment: DisplayBuffTimelineSegment): BuffPresentation {
    let presentation = presentations.get(segment);
    if (!presentation) {
      presentation = computed(() => {
        // 敌人的破防与物理异常可以合并为一行，详情仍保留每个实例自己的标题。
        const name =
          surface === 'enemy' && segment.windows.some(member => member.buffId !== segment.buffId)
            ? [
                ...new Set(
                  segment.windows.map(member => resolveBuffDisplayName(member.buffId, i18n)),
                ),
              ].join(' / ')
            : title(segment);
        const summary = resolveBuffEffectSummary(segment, i18n);
        return {
          title: name,
          tooltip: summary ? `${name}\n${summary}` : name,
          icon: icon(segment),
        };
      });
      presentations.set(segment, presentation);
    }
    return presentation.value;
  }

  function instance(buff: BuffTimelineSegment): BuffDetailInstance {
    return {
      instanceId: buff.instanceId,
      startSequence: buff.startSequence,
      startFrame: buff.startFrame,
      endFrame: buff.endFrame,
      enabled: buff.enabled,
      enhanceCount: buff.enhanceCount,
      displayCount: buff.displayCount,
      layers: buff.layers,
      startReason: buff.startReason,
      endReason: buff.endReason,
      stackingType: buff.stackingType,
      parentBuffId: buff.parentBuffId,
      sourceName: labels.sourceName(buff),
      modifierSummary: resolveBuffEffectSummary(buff, i18n),
      icon: icon(buff),
    };
  }

  function detailFor(segment: DisplayBuffTimelineSegment): BuffDetailTarget {
    return {
      ...instance(segment),
      title: presentationFor(segment).title,
      buffId: segment.buffId,
      targetId: segment.targetId,
      instances: segment.windows.map(member =>
        surface === 'enemy'
          ? { ...instance(member), buffId: member.buffId, title: title(member) }
          : instance(member),
      ),
    };
  }
  return { presentationFor, detailFor, icon };
}
