import { describe, expect, it } from 'vitest';
import type { MechanicDefinitionRef } from '../game-data/gameDataRepository';
import type { ScenarioMechanicsDocument } from '../project/schema';
import {
  compileMechanics,
  MechanicAdapterRegistry,
  type MechanicAdapter,
} from './mechanicCompiler';
import { chainEntry } from '../../test/compiledGraphEntry';

const definition: MechanicDefinitionRef = {
  id: 'seasonTower:test',
  family: 'seasonTower',
  revision: 'table:1',
  parameters: [
    { key: 'stacks', type: 'number', required: true },
    { key: 'enabledBranch', type: 'boolean', required: false, defaultValue: true },
  ],
};

function document(): ScenarioMechanicsDocument {
  return {
    selections: [
      {
        id: 'selection:1',
        mechanicId: definition.id,
        enabled: true,
        parameters: { stacks: 2 },
      },
    ],
  };
}

function adapter(overrides: Partial<MechanicAdapter> = {}): MechanicAdapter {
  return {
    family: 'seasonTower',
    revision: 'adapter:1',
    compile: () => [chainEntry('opening-1', []), chainEntry('opening-2', [])],
    ...overrides,
  };
}

describe('compileMechanics', () => {
  it('resolves defaults and preserves initialization order and source identity', () => {
    let receivedParameters: Readonly<Record<string, boolean | number | string>> | undefined;
    const registry = new MechanicAdapterRegistry([
      adapter({
        compile: input => {
          receivedParameters = input.parameters;
          return adapter().compile(input);
        },
      }),
    ]);

    const result = compileMechanics(document(), { getMechanic: () => definition }, registry);

    expect(receivedParameters).toEqual({ stacks: 2, enabledBranch: true });
    expect(result.sources).toEqual([
      {
        selectionId: 'selection:1',
        mechanicId: definition.id,
        definitionRevision: 'table:1',
        adapterRevision: 'adapter:1',
      },
    ]);
    expect(result.initializations.map(({ key, sequence }) => [key, sequence.callSite])).toEqual([
      ['mechanic:selection:1:0', 'opening-1'],
      ['mechanic:selection:1:1', 'opening-2'],
    ]);
  });

  it('skips disabled selections without invoking their adapter', () => {
    const source = document();
    source.selections[0]!.enabled = false;
    const compile = () => {
      throw new Error('disabled adapter must not run');
    };

    expect(
      compileMechanics(
        source,
        { getMechanic: () => definition },
        new MechanicAdapterRegistry([adapter({ compile })]),
      ),
    ).toEqual({ sources: [], initializations: [] });
  });

  it('rejects unsupported mechanic families and unknown parameters before adapters run', () => {
    expect(() =>
      compileMechanics(
        document(),
        { getMechanic: () => definition },
        new MechanicAdapterRegistry(),
      ),
    ).toThrow("no adapter is registered for mechanic family 'seasonTower'");

    const source = document();
    source.selections[0]!.parameters.unknown = 1;
    expect(() =>
      compileMechanics(
        source,
        { getMechanic: () => definition },
        new MechanicAdapterRegistry([adapter()]),
      ),
    ).toThrow('unknown mechanic parameter');
  });

  it('rejects callbacks in compiled initialization data', () => {
    const invalid = adapter({
      compile: () => [{ ...chainEntry('bad', []), callback: () => undefined }],
    });

    expect(() =>
      compileMechanics(
        document(),
        { getMechanic: () => definition },
        new MechanicAdapterRegistry([invalid]),
      ),
    ).toThrow('initialization must contain data only');
  });
});
