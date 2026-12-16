import { computed, reactive, ref, shallowRef, type Ref } from 'vue';
import type { ScenarioDocument } from '../../../core/project/schema';
import type { ScenarioEditingSession } from '../../../application/editor/scenarioEditorSession';
import type { InteractionSession } from '../../interaction/interactionSession';
import { usePointerDrag } from '../../interaction/usePointerDrag';
import {
  createSkillCastConnection,
  retargetSkillCastConnection,
  isTimelineConnectionPort,
  skillCastConnectionTargets,
  type TimelineConnectionPort,
} from './timelineConnections';

type ClientPoint = Pick<PointerEvent, 'clientX' | 'clientY'>;

interface ConnectionStart {
  skillCastId: string;
  port: TimelineConnectionPort;
  existingConnectionId?: string;
}

export interface ConnectionPreview extends ConnectionStart {
  readonly pointer: { x: number; y: number };
  readonly targets: ReadonlySet<string>;
}

/** 显式端口优先。落在技能块内部时连接到最近的一边。 */
function dropTarget(surface: HTMLElement, { clientX, clientY }: PointerEvent) {
  const elements = document.elementsFromPoint(clientX, clientY).filter(el => surface.contains(el));
  const find = (selector: string) => {
    for (const el of elements) {
      const match = el.closest<HTMLElement>(selector);
      if (match) return match;
    }
  };
  const port = find('[data-connection-action-id][data-connection-port]')?.dataset;
  if (port && isTimelineConnectionPort(port.connectionPort))
    return { id: port.connectionActionId!, port: port.connectionPort };
  const block = find('[data-timeline-action-id]');
  if (!block) return;
  const rect = block.getBoundingClientRect();
  const edges = [
    ['left', clientX - rect.left],
    ['right', rect.right - clientX],
    ['top', clientY - rect.top],
    ['bottom', rect.bottom - clientY],
  ] as const;
  return {
    id: block.dataset.timelineActionId!,
    port: edges.reduce((a, b) => (b[1] < a[1] ? b : a))[0],
  };
}

export function useTimelineConnectionDrag(options: {
  session: InteractionSession;
  surface: Ref<HTMLElement | null>;
  scenario: Readonly<Ref<ScenarioDocument>>;
  readOnly: Readonly<Ref<boolean>>;
  commit: ScenarioEditingSession['commit'];
  allocateId: () => string;
}) {
  const { begin, cancel } = usePointerDrag('connection-drag', options.session);
  const enabled = ref(false);
  const source = shallowRef<ConnectionStart | null>(null);
  // 指针位置只有预览线订阅，移动时不重新计算可连接目标或渲染所有技能块。
  const pointer = reactive({ x: 0, y: 0 });
  const preview = computed<ConnectionPreview | null>(() => {
    const start = source.value;
    return (
      start && {
        ...start,
        pointer,
        targets: skillCastConnectionTargets(
          options.scenario.value,
          start.skillCastId,
          start.existingConnectionId,
        ),
      }
    );
  });

  function finish(event?: PointerEvent) {
    const drag = source.value;
    source.value = null;
    const surface = options.surface.value;
    if (!event || !drag || !surface || options.readOnly.value) return;
    const target = dropTarget(surface, event);
    if (!target || target.id === drag.skillCastId) return;
    const { existingConnectionId, skillCastId, port } = drag;
    if (existingConnectionId !== undefined) {
      options.commit('retargetTimelineConnection', current =>
        retargetSkillCastConnection(current, existingConnectionId, target.id, target.port),
      );
    } else {
      options.commit('createTimelineConnection', current =>
        createSkillCastConnection(current, {
          id: options.allocateId(),
          fromSkillCastId: skillCastId,
          fromPort: port,
          toSkillCastId: target.id,
          toPort: target.port,
        }),
      );
    }
  }

  function start(
    event: PointerEvent | null,
    skillCastId: string,
    port: TimelineConnectionPort,
    existingConnectionId?: string,
  ) {
    const surface = options.surface.value;
    if (!surface || options.readOnly.value) return false;
    if (event && (event.button !== 0 || (!enabled.value && existingConnectionId === undefined)))
      return false;
    if (!event && source.value) {
      cancel();
      return false;
    }
    const move = ({ clientX, clientY }: ClientPoint) => {
      const rect = surface.getBoundingClientRect();
      pointer.x = clientX - rect.left;
      pointer.y = clientY - rect.top;
    };
    // 详情面板也可以发起连线，此时从所选技能块右侧出发。
    let initial: ClientPoint;
    if (event) initial = event;
    else {
      const rect = surface
        .querySelector(`[data-timeline-action-id="${CSS.escape(skillCastId)}"]`)
        ?.getBoundingClientRect();
      if (!rect) return false;
      initial = { clientX: rect.right, clientY: rect.top + rect.height / 2 };
    }
    if (!begin(event, move, finish)) return false;
    if (!event) enabled.value = true;
    move(initial);
    source.value = { skillCastId, port, existingConnectionId };
    return true;
  }

  function toggle() {
    if (options.readOnly.value) return false;
    enabled.value = !enabled.value;
    if (!enabled.value) cancel();
    return true;
  }
  return { enabled, preview, start, toggle };
}
