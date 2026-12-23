// 核对正式游戏数据契约和内核协议的公共部分，保留动作及条件清单供覆盖检查使用。
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '..');
const contracts = path.resolve(root, '../game-data-contract/src');
const modules = [
  'actions',
  'modifiers',
  'buffs',
  'projectileSchedule',
  'skills',
  'primitives',
  'gameplayTags',
  'abilityEvents',
  'conditions',
];
const file = name => path.resolve(contracts, name + '.ts');
const program = ts.createProgram(modules.map(file), {
  noEmit: true,
  types: [],
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  strict: true,
  skipLibCheck: true,
});
const errors = ts.getPreEmitDiagnostics(program);
if (errors.length)
  throw Error(
    ts.formatDiagnostics(errors.slice(0, 5), {
      getCanonicalFileName: n => n,
      getCurrentDirectory: () => contracts,
      getNewLine: () => '\n',
    }),
  );
const checker = program.getTypeChecker();
function symbol(module, name) {
  const source = program.getSourceFile(file(module));
  const s = checker
    .getExportsOfModule(checker.getSymbolAtLocation(source))
    .find(x => x.name === name);
  if (!s) throw Error('Missing contract ' + module + '.' + name);
  return s;
}
function literal(t) {
  if (!t.isStringLiteral() || !/^[a-z][a-zA-Z0-9_]*$/.test(t.value))
    throw Error('Expected discriminant, got ' + checker.typeToString(t));
  return t.value;
}
function names(module, name) {
  const s = symbol(module, name);
  const tuple = checker.getTypeOfSymbolAtLocation(s, s.valueDeclaration);
  if (!checker.isTupleType(tuple)) throw Error('Expected tuple ' + name);
  return checker.getTypeArguments(/** @type {ts.TypeReference} */ (tuple)).map(literal);
}
const variants = names => Object.fromEntries(names.map(k => [k[0].toUpperCase() + k.slice(1), {}]));
const unions = {
  Stack: variants(names('buffs', 'BUFF_STACKING_TYPES')),
  Slot: variants(names('modifiers', 'ATTRIBUTE_MODIFIER_SLOTS')),
  Match: variants(names('gameplayTags', 'GAMEPLAY_TAG_QUERY_TYPES')),
  Compare: variants(names('primitives', 'COMPARISON_OPERATORS')),
  ProjectileCallbackEvent: variants(names('projectileSchedule', 'PROJECTILE_CALLBACK_EVENTS')),
};
const enums = {
  InterruptKind: names('conditions', 'SKILL_INTERRUPT_REASONS'),
  Faction: names('primitives', 'COMBAT_FACTIONS'),
  Native: names('skills', 'NATIVE_SKILL_TYPES'),
  Category: names('primitives', 'SKILL_TYPES'),
  Reason: [
    ...names('conditions', 'BUFF_FINISH_REASONS'),
    ...names('conditions', 'ABILITY_ENTITY_FINISH_REASONS'),
  ],
  Signal: names('abilityEvents', 'ABILITY_EVENTS'),
  Zone: names('modifiers', 'DAMAGE_SCALE_ZONES'),
  Side: names('modifiers', 'DAMAGE_MODIFIER_SIDES'),
};
const records = {};
function fields(type, bindings) {
  function lower(t) {
    if (t.flags & ts.TypeFlags.TypeParameter) {
      const name = t.symbol.name;
      if (!bindings[name]) throw Error('Unbound contract parameter ' + name);
      return bindings[name];
    }
    if (checker.isArrayType(t)) return '[' + lower(checker.getTypeArguments(t)[0]) + ']';
    const name = t.aliasSymbol?.name ?? t.symbol?.name;
    if ((name && Object.hasOwn(unions, name)) || (name && Object.hasOwn(records, name)))
      return name;
    if (t.isUnion() && t.types.every(v => v.isStringLiteral())) {
      const values = t.types.map(literal);
      const existing = Object.keys(unions).find(
        k =>
          JSON.stringify(Object.keys(unions[k]).sort()) ===
          JSON.stringify(Object.keys(variants(values)).sort()),
      );
      if (existing) return existing;
    }
    throw Error('Unmapped contract type ' + checker.typeToString(t));
  }
  return Object.fromEntries(
    type.getProperties().map(prop => {
      const t = checker.getTypeOfSymbolAtLocation(prop, prop.declarations[0]);
      const optional = !!(prop.flags & ts.SymbolFlags.Optional);
      if (
        t.flags & ts.TypeFlags.Null ||
        (t.isUnion() && t.types.some(u => u.flags & ts.TypeFlags.Null))
      )
        throw Error('Nullable field needs explicit policy ' + prop.name);
      return [
        prop.name,
        (optional ? '?' : '') + lower(optional ? checker.getNonNullableType(t) : t),
      ];
    }),
  );
}
const declared = (mod, name) => checker.getDeclaredTypeOfSymbol(symbol(mod, name));
function property(type, name) {
  const field = type.getProperty(name);
  if (!field) throw Error('Missing contract property ' + name);
  return checker.getTypeOfSymbol(field);
}
function members(type) {
  if (!type.isUnion()) throw Error('Expected union, got ' + checker.typeToString(type));
  return type.types;
}
const spModifiers = property(declared('buffs', 'SkillGlobalBuffDefinition'), 'sharedSpModifiers');
const spModifier = checker.getNonNullableType(spModifiers).getNumberIndexType();
enums.SpAttribute = members(property(spModifier, 'attribute')).map(literal);

const callback = declared('projectileSchedule', 'ProjectileCallbackSchedule');
const kinds = checker.getNonNullableType(property(callback, 'hitKind'));
unions.ProjectileHitKind = variants(members(kinds).map(literal));
records.ProjectileCallbackSchedule = fields(callback, { Frame: 'Value' });
records.ProjectileLaunchSchedule = fields(
  declared('projectileSchedule', 'ProjectileLaunchSchedule'),
  { Frame: 'Value' },
);
records.Modifier = fields(declared('modifiers', 'AttributeModifier'), {
  Attribute: 'usize',
  Value: 'Value',
});

const catalogActions = members(declared('buffs', 'CombatBuffDefinitionAction')).map(entry =>
  literal(property(entry, 'kind')),
);
const actions = {};
for (const a of members(declared('actions', 'CombatStepDefinition'))) {
  const kind = literal(property(a, 'kind'));
  const params = property(a, 'parameters');
  actions[kind] = {
    parameters: params.getProperties().map(p => p.name),
    children: a
      .getProperties()
      .map(p => p.name)
      .filter(p => !['key', 'parameters', 'kind'].includes(p)),
  };
}
const out = path.resolve(root, 'compiled');
fs.mkdirSync(out, { recursive: true });
// 两侧各自拥有类型。桥接显式转换大小写和动态操作数，字段漂移直接阻断打包。
export function checkContract(layout) {
  for (const [name, fields] of Object.entries(records)) {
    const expected = Object.fromEntries(
      Object.entries(fields).map(([field, t]) => [
        field.replace(/[A-Z]/g, s => '_' + s.toLowerCase()),
        t,
      ]),
    );
    if (JSON.stringify(layout.records[name]) !== JSON.stringify(expected))
      throw Error('Stale program record ' + name);
  }
  for (const [name, options] of Object.entries(unions)) {
    const actual = Object.keys(layout.unions[name] ?? {}).sort();
    if (JSON.stringify(actual) !== JSON.stringify(Object.keys(options).sort()))
      throw Error('Stale program enum ' + name);
  }
  for (const [name, values] of Object.entries(enums)) {
    for (const value of values)
      if (!layout.enums[name]?.includes(value)) throw Error('Missing ' + name + '.' + value);
  }
}
fs.writeFileSync(
  path.join(out, 'actions.json'),
  JSON.stringify({ actions, catalogActions }, null, 2),
);
fs.writeFileSync(
  path.join(out, 'conditions.json'),
  JSON.stringify(names('conditions', 'COMBAT_CONDITION_KINDS'), null, 2),
);
console.log(
  Object.keys(records).length,
  'structs,',
  Object.keys(unions).length,
  'enums,',
  Object.keys(enums).length,
  'index tables,',
  Object.keys(actions).length,
  'actions from game-data-contract',
);
