import {
  parseHitStopCurveCatalogDumpSource,
  renderHitStopCurveCatalogModule,
} from '../src/source/hitStopCurveCatalog.ts';
import { formatGeneratedSource } from '../src/compiler/publication/formatGeneratedSource.ts';
import { isMain } from './cli.ts';
import {
  type NativeCatalogInput,
  parseCatalogArguments,
  publishCatalog,
} from './nativeConfigCatalog.ts';

export async function generateHitStopCurveCatalog(args: NativeCatalogInput) {
  const { text, sourceUrl } = args.source;
  const source = parseHitStopCurveCatalogDumpSource(text, sourceUrl);
  const content = await formatGeneratedSource(renderHitStopCurveCatalogModule(source), args.output);
  await publishCatalog(args, content, 'HitStop curve catalog');
  return { curveCount: Object.keys(source.curves).length, sourceSha256: source.sha256 };
}

if (isMain(import.meta.url)) {
  const args = await parseCatalogArguments('HitStopConfig');
  const result = await generateHitStopCurveCatalog(args);
  process.stdout.write(`HitStop curves: ${result.curveCount}; SHA-256: ${result.sourceSha256}\n`);
}
