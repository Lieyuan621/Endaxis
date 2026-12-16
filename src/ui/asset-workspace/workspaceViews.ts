import { reactive } from 'vue';
import { createGraphCanvasView, type GraphCanvasView } from '../action-graph/graphCanvasView';
import { createResourceEditorView, type ResourceEditorView } from '../editor/resourceEditorView';

/** 浏览状态只在工作区打开期间保留，不属于资产定义或修改历史。 */
export interface WorkspaceResourceView extends ResourceEditorView {
  page: string;
  toolTab: string;
  graphOpen: boolean;
  canvases: Record<string, GraphCanvasView>;
}

export interface WorkspaceDocumentViews {
  resources: Record<string, WorkspaceResourceView>;
}

export function createWorkspaceDocumentViews(): WorkspaceDocumentViews {
  return { resources: {} };
}

export function resourceView(
  views: WorkspaceDocumentViews,
  resource: string,
): WorkspaceResourceView {
  // 首次打开也要返回响应式视图，避免计算属性缓存赋值表达式中的原始对象。
  return (views.resources[resource] ??= reactive<WorkspaceResourceView>({
    ...createResourceEditorView(),
    page: 'overview',
    toolTab: 'content',
    graphOpen: false,
    canvases: {},
  }));
}

export function canvasView(view: WorkspaceResourceView, graph: string): GraphCanvasView {
  return (view.canvases[graph] ??= reactive(createGraphCanvasView()));
}
