import {
  parseMovementSettingCatalogDumpSource,
  renderMovementSettingCatalogModule,
} from '../src/source/movementSettingCatalogSource.ts';
import { formatGeneratedSource } from '../src/compiler/publication/formatGeneratedSource.ts';
import { isMain } from './cli.ts';
import {
  type NativeCatalogInput,
  parseCatalogArguments,
  publishCatalog,
  readNativeConfig,
} from './nativeConfigCatalog.ts';

export async function generateMovementSettingCatalog(
  args: NativeCatalogInput & { readonly misc: NativeCatalogInput['source'] },
) {
  const { text, sourceUrl } = args.source;
  const source = parseMovementSettingCatalogDumpSource(text, sourceUrl, args.misc.text);
  const content = await formatGeneratedSource(
    renderMovementSettingCatalogModule(source),
    args.output,
  );
  await publishCatalog(args, content, 'MovementSetting catalog');
  return { sourceSha256: source.sha256 };
}

if (isMain(import.meta.url)) {
  const args = await parseCatalogArguments('MovementSetting_Default', 'GameplayMiscSetting URL');
  const result = await generateMovementSettingCatalog({
    ...args,
    misc: await readNativeConfig('GameplayMiscSetting', args.extra!),
  });
  process.stdout.write(`MovementSetting SHA-256: ${result.sourceSha256}\n`);
}
