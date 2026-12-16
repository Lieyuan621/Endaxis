import {
  writeProjectTemplate,
  type ProjectTemplateEdit,
} from '../../core/project/projectDefinitionLibrary.ts';
import type { EndaxisProjectDocument } from '../../core/project/schema.ts';
import type { SkillGraphPresentation } from '../../core/project/graphPresentation.ts';

export type {
  ProjectTemplateDefinition,
  ProjectTemplateEdit,
} from '../../core/project/projectDefinitionLibrary.ts';
export type { ProjectTemplateKind } from '../../core/project/schema.ts';

/** 各类项目资产共用一个提交入口；具体领域校验仍由各自的项目命令负责。 */
export function saveProjectTemplateDefinition(
  project: EndaxisProjectDocument,
  edit: ProjectTemplateEdit,
  sourceId: string,
  targetId: string,
  name: string,
  replace: boolean,
  graphPresentations: Readonly<Record<string, SkillGraphPresentation>>,
): EndaxisProjectDocument {
  const target = { id: targetId, name, graphPresentations };
  return writeProjectTemplate(
    project,
    edit,
    replace
      ? { ...target, mode: 'replace', draftSourceId: sourceId }
      : { ...target, mode: 'derive', baseTemplateId: sourceId },
  );
}
