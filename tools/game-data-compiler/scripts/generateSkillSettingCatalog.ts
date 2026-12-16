import {
  parseSkillSettingDumpSource,
  renderSkillSettingDocument,
} from '../src/source/skillSettingDumpSource.ts';
import { formatGeneratedSource } from '../src/compiler/publication/formatGeneratedSource.ts';
import { isMain } from './cli.ts';
import {
  type NativeCatalogInput,
  parseCatalogArguments,
  publishCatalog,
} from './nativeConfigCatalog.ts';

export async function generateSkillSettingCatalog(
  args: NativeCatalogInput & { readonly revision: string; readonly runtimeOutput?: string },
) {
  const { text, sourceUrl } = args.source;
  const source = parseSkillSettingDumpSource(text, sourceUrl);
  const content = await formatGeneratedSource(
    renderSkillSettingDocument(source, args.revision),
    args.output,
  );
  const runtimeContent =
    args.runtimeOutput === undefined
      ? undefined
      : await formatGeneratedSource(renderRuntimeSkillSettings(source), args.runtimeOutput);
  await publishCatalog(args, content, 'SkillSetting catalog');
  if (runtimeContent !== undefined && args.runtimeOutput !== undefined) {
    await publishCatalog(
      { output: args.runtimeOutput, check: args.check },
      runtimeContent,
      'runtime SkillSetting data',
    );
  }
  return {
    dataCount: source.data.length,
    formulaCount: source.enhanceFormulas.length,
    sourceSha256: source.sha256,
  };
}

const RUNTIME_SETTING_KEYS = [
  '异常初始伤害倍率',
  '导电法术伤害提高',
  '燃烧每跳伤害',
  '腐蚀每跳减抗',
  '腐蚀减抗上限',
  '碎冰倍率',
  '冰冻持续时间',
  '法术爆发伤害倍率',
  '导电持续时间',
  '腐蚀初始减抗',
  '腐蚀持续时间',
] as const;

function renderRuntimeSkillSettings(
  source: ReturnType<typeof parseSkillSettingDumpSource>,
): string {
  const data = RUNTIME_SETTING_KEYS.map(key => {
    const entry = source.data.find(candidate => candidate.key === key);
    if (entry === undefined) throw new Error(`runtime SkillSetting row is missing: ${key}`);
    return entry;
  });
  const formulaKeys = new Set(data.map(entry => entry.enhanceFormulaKey).filter(Boolean));
  const enhanceFormulas = source.enhanceFormulas
    .filter(formula => formulaKeys.has(formula.key))
    .map(formula => {
      switch (formula.formulaType) {
        case 'none':
          return { key: formula.key, kind: 'none' as const };
        case 'linear':
          return { key: formula.key, kind: 'linear' as const, paramA: formula.paramA };
        case 'saturating':
          return {
            key: formula.key,
            kind: 'saturating' as const,
            paramA: formula.paramA,
            paramB: formula.paramB,
          };
      }
    });
  const document = {
    schemaVersion: 1,
    revision: 'builtin',
    data,
    enhanceFormulas,
    resources: source.resources,
  };
  return `// Generated from the current native SkillSetting during the same rebuild. Do not edit manually.\nimport type { SkillSettingsDocument } from '../../core/combat/infliction/skillSettings';\nimport type { SkillSettingResources } from '../../../packages/game-data-contract/src/skillSettingResources';\n\nexport const generatedSkillSettings = ${JSON.stringify(document, null, 2)} as const satisfies SkillSettingsDocument & { readonly resources: SkillSettingResources };\n\nexport const skillInputTiming = ${JSON.stringify(source.inputTiming, null, 2)} as const;\n`;
}

if (isMain(import.meta.url)) {
  const args = await parseCatalogArguments('SkillSetting', 'revision');
  const result = await generateSkillSettingCatalog({ ...args, revision: args.extra! });
  process.stdout.write(
    `SkillSetting rows: ${result.dataCount}; formulas: ${result.formulaCount}; SHA-256: ${result.sourceSha256}\n`,
  );
}
