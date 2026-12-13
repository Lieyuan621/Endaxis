import { hash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  createNativeJsonEncodingReader,
  type NativeJsonEncodingSchema,
} from '../src/source/nativeJsonEncoding.ts';
import { requireRecord } from '../src/source/primitives.ts';
import { collectExternalBuffBlackboardReads } from '../src/compiler/references/externalBlackboardUsage.ts';
import { SourceFileCache } from '../src/source/sourceFileCache.ts';

interface EquipmentEffectFiles {
  readonly skillData: string;
  readonly buffData: string;
  readonly nativeJsonEncoding?: NativeJsonEncodingSchema;
}

/** 除了编译实际用到的文件，只保留路径和指纹。扫描和编译必须读取同一版数据。 */
function definition(files: SourceFileCache, file: string, fingerprint: string) {
  return {
    enumerable: true,
    get() {
      const { text, json } = files.readJsonDocument(file);
      if (hash('sha256', text) !== fingerprint)
        throw new Error(`${file}: source changed during compilation`);
      return json;
    },
  };
}

/** 武器按原生 ID 索引，套装按文件名索引。整库生成在校验身份时同步记录外部变量用途。 */
export function readEquipmentEffects(
  input: EquipmentEffectFiles,
  { sourceRoot, gearSetOnly = false }: { sourceRoot?: string; gearSetOnly?: boolean } = {},
) {
  const decode =
    input.nativeJsonEncoding && createNativeJsonEncodingReader(input.nativeJsonEncoding);
  const readsByPath = new Map<string, ReadonlySet<string>>();
  function read(directory: string, collection: 'SkillData' | 'BuffData') {
    const byFile: Record<string, unknown> = Object.create(null);
    const byId: Record<string, unknown> = {};
    const field = collection === 'SkillData' ? 'skillId' : 'id';
    const batch =
      sourceRoot !== undefined && resolve(sourceRoot, collection) === resolve(directory);
    const decodeRow = (value: unknown, file: string) =>
      decode ? decode(value, `Beyond.Gameplay.Core.${collection}`, file) : value;
    const files = new SourceFileCache(8 * 1024 * 1024, decodeRow);
    for (const name of readdirSync(directory).sort()) {
      if (!name.endsWith('.json')) continue;
      const audit = name.endsWith('.audit.json');
      if (gearSetOnly && audit) continue;
      if (!gearSetOnly && !/^[A-Za-z0-9._-]+\.json$/.test(name))
        throw new Error(`${directory}: unsafe definition filename ${JSON.stringify(name)}`);
      const file = resolve(directory, name);
      const text = readFileSync(file, 'utf8');
      const value = decodeRow(JSON.parse(text), file);
      if (batch) readsByPath.set(file, collectExternalBuffBlackboardReads(value, file));
      const entry = definition(files, file, hash('sha256', text));
      if (!audit) Object.defineProperty(byFile, name.slice(0, -5), entry);
      if (gearSetOnly) continue;
      const id = requireRecord(value, name)[field];
      if (typeof id !== 'string' || !id.length)
        throw new Error(`${name}.${field}: expected non-empty string`);
      if (id in byId) throw new Error(`${name}.${field}: duplicate identity ${JSON.stringify(id)}`);
      Object.defineProperty(byId, id, entry);
    }
    return { byFile, byId };
  }
  const skills = read(input.skillData, 'SkillData');
  const buffs = read(input.buffData, 'BuffData');
  return {
    readsByPath,
    weapons: { skillData: skills.byId, buffData: buffs.byId },
    gearSets: { skillData: skills.byFile, buffData: buffs.byFile },
  };
}
