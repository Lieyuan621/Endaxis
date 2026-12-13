import { preferenceFields } from '../../data/browserPreferences';
import {
  WORKBENCH_PANEL_MAX_WIDTH,
  WORKBENCH_LEFT_PANEL_MIN_WIDTH,
  WORKBENCH_RIGHT_PANEL_MIN_WIDTH,
  WORKBENCH_BOTTOM_DEFAULT_HEIGHT,
} from './workbenchLayoutGeometry';

export type WorkbenchRightTool = 'inspector' | 'performance' | 'battleLog' | 'recordingReplay';
type WorkbenchBottomTool = 'global' | 'contract' | 'enemy';

function panelSize(value: unknown, min: number, max: number, fallback = min) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;
}

/** 恢复已保存的工作台面板。每一项独立校验，一个旧选项失效不影响其余布局。 */
export function parseWorkbenchLayoutState(value: unknown) {
  const source = preferenceFields(value);
  const right = source.rightPanelTool;
  const bottom = source.leftBottomTool;
  const rightPanelTool: WorkbenchRightTool =
    right === 'performance' || right === 'battleLog' || right === 'recordingReplay'
      ? right
      : 'inspector';
  const leftBottomTool: WorkbenchBottomTool =
    bottom === 'global' || bottom === 'contract' ? bottom : 'enemy';
  return {
    leftPanelWidth: panelSize(
      source.leftPanelWidth,
      WORKBENCH_LEFT_PANEL_MIN_WIDTH,
      WORKBENCH_PANEL_MAX_WIDTH,
    ),
    rightPanelWidth: panelSize(
      source.rightPanelWidth,
      WORKBENCH_RIGHT_PANEL_MIN_WIDTH,
      WORKBENCH_PANEL_MAX_WIDTH,
    ),
    bottomPanelHeight: panelSize(
      source.bottomPanelHeight,
      0,
      Number.MAX_SAFE_INTEGER,
      WORKBENCH_BOTTOM_DEFAULT_HEIGHT,
    ),
    isLeftPanelCollapsed: source.isLeftPanelCollapsed === true,
    isRightPanelCollapsed: source.isRightPanelCollapsed === true,
    isBottomPanelCollapsed: source.isBottomPanelCollapsed === true,
    leftBottomTool,
    rightPanelTool,
  };
}
