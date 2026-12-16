import path from 'node:path';
import {
  parseTimeDilationCatalogDumpSource,
  renderTimeDilationCatalogModule,
} from '../src/source/timeDilationCatalogSource.ts';
import { formatGeneratedSource } from '../src/compiler/publication/formatGeneratedSource.ts';
import { isMain } from './cli.ts';
import {
  type NativeCatalogInput,
  parseCatalogArguments,
  publishCatalog,
} from './nativeConfigCatalog.ts';
import { readGameplayTagPaths } from './readGameplayTagPaths.ts';

export async function generateTimeDilationCatalog(
  args: NativeCatalogInput & { readonly gameplayTagCatalog: string },
) {
  const { text, sourceUrl } = args.source;
  const source = parseTimeDilationCatalogDumpSource(text, sourceUrl);
  const content = await formatGeneratedSource(
    renderTimeDilationCatalogModule(source, readGameplayTagPaths(args.gameplayTagCatalog)),
    args.output,
  );
  await publishCatalog(args, content, 'TimeDilation catalog');
  return {
    priorityCount: source.priorities.length,
    curveCount: Object.keys(source.curves).length,
    slotSpecialConfigCount: source.slotSpecialConfigs.length,
    sourceSha256: source.sha256,
  };
}

if (isMain(import.meta.url)) {
  const args = await parseCatalogArguments('TimeDilationConfig', 'gameplay-tag-catalog');
  const result = await generateTimeDilationCatalog({
    ...args,
    gameplayTagCatalog: path.resolve(args.extra!),
  });
  process.stdout.write(
    `TimeDilation priorities: ${result.priorityCount}; curves: ${result.curveCount}; SHA-256: ${result.sourceSha256}\n`,
  );
}
