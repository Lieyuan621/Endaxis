import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeAtomicFile } from '../src/io.ts';
import { localResource, parseJson } from './gameDataProviders.ts';

export type NativeConfigName =
  | 'TimeDilationConfig'
  | 'BattleCommandMappingConfig'
  | 'MovementSetting_Default'
  | 'GameplayMiscSetting'
  | 'HitStopConfig'
  | 'SkillSetting';

export interface NativeCatalogInput {
  readonly source: { readonly sourceUrl: string; readonly text: string };
  readonly output: string;
  readonly check: boolean;
}

/** 重建时只解析已验证版本的响应，独立命令也可指定单份预览 URL。 */
export async function readNativeConfig(
  name: NativeConfigName,
  from: string | { localBase: string; version: string },
): Promise<NativeCatalogInput['source']> {
  const stem = name.toLowerCase();
  const folder = name === 'MovementSetting_Default' ? 'movementsetting/' : '';
  const container = `assets/beyond/dynamicassets/gamedata/gameplayconfig/${folder}${stem}.asset`;
  let sourceUrl: string;
  let raw: unknown;
  if (typeof from === 'string') {
    sourceUrl = from;
    const response = await fetch(sourceUrl);
    if (!response.ok) throw new Error(`${sourceUrl}: HTTP ${response.status}`);
    raw = await response.json();
  } else {
    const resource = await localResource(from.localBase, `NativeConfig/${stem}.json`, from.version);
    sourceUrl = resource.source;
    raw = parseJson(resource.content);
  }
  const preview = raw as { asset?: { Name?: unknown; Container?: unknown }; text?: unknown } | null;
  if (
    preview?.asset?.Container !== container ||
    (name !== 'GameplayMiscSetting' && preview.asset.Name !== stem)
  )
    throw new Error(`${sourceUrl}: response is not the canonical ${name} asset`);
  if (typeof preview.text !== 'string') throw new Error(`${sourceUrl}: missing TypeTree dump text`);
  return { sourceUrl, text: preview.text };
}

export async function publishCatalog(
  { output, check }: Pick<NativeCatalogInput, 'output' | 'check'>,
  content: string,
  label: string,
) {
  if (!check) return writeAtomicFile(output, content);
  if ((await readFile(output, 'utf8')).replaceAll('\r\n', '\n') !== content)
    throw new Error(`${output}: generated ${label} is stale`);
}

export async function parseCatalogArguments(name: NativeConfigName, extra?: string) {
  const args = process.argv.slice(2);
  const positional = args.filter(value => value !== '--check');
  const unknown = positional.find(value => value.startsWith('--'));
  if (unknown) throw new Error(`unsupported argument ${unknown}`);
  if (positional.length !== (extra ? 3 : 2))
    throw new Error(`expected <VFS preview URL> ${extra ? '<' + extra + '> ' : ''}<output>`);
  const output = path.resolve(positional.pop()!);
  const source = await readNativeConfig(name, positional[0]!);
  return { source, output, check: args.includes('--check'), extra: positional[1] };
}
