import {
  parseBattleCommandMappingCatalogDumpSource,
  renderBattleCommandMappingCatalogModule,
} from '../src/source/battleCommandMappingCatalogSource.ts';
import { formatGeneratedSource } from '../src/compiler/publication/formatGeneratedSource.ts';
import { isMain } from './cli.ts';
import {
  type NativeCatalogInput,
  parseCatalogArguments,
  publishCatalog,
} from './nativeConfigCatalog.ts';

export async function generateBattleCommandMappingCatalog(args: NativeCatalogInput) {
  const { text, sourceUrl } = args.source;
  const source = parseBattleCommandMappingCatalogDumpSource(text, sourceUrl);
  const content = await formatGeneratedSource(
    renderBattleCommandMappingCatalogModule(source),
    args.output,
  );
  await publishCatalog(args, content, 'BattleCommandMapping catalog');
  return { sourceSha256: source.sha256 };
}

if (isMain(import.meta.url)) {
  const args = await parseCatalogArguments('BattleCommandMappingConfig');
  const result = await generateBattleCommandMappingCatalog(args);
  process.stdout.write(`BattleCommandMapping SHA-256: ${result.sourceSha256}\n`);
}
