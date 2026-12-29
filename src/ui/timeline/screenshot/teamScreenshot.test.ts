import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { syntheticTeamCards } from '../../../../tests/fixtures/syntheticTeamCards';
import {
  absolute,
  locateCards,
  gearOrigin,
  operatorLevelRect,
  operatorStar,
  readRing,
  readPotential,
  slots,
  traitRect,
  weaponLevelRect,
  weaponStar,
  type Card,
  type Pixels,
} from './cardPixels';
import { readNumber } from './digits';
import templates from './calibratedDigits.json';
import {
  initialChoice,
  resolveMember,
  setGear,
  unequipped,
  type GearChoice,
  type MemberChoice,
} from './teamBuild';
import type { CardReading } from './recognizeTeam';
import { applyTeamBuilds } from '../../../application/editor/operatorBuildPreset';
import { gameDataRepository as data } from '../../../data/gameDataRepository';
import {
  ActiveScenarioEditorSession,
  ProjectEditorSession,
} from '../../../application/editor/projectEditorSession';
import { createProjectDocumentIdAllocator } from '../../../application/editor/projectDocumentIdAllocator';
import { createEmptyProject, createEmptyScenario } from '../../../core/project/createProject';
import { createDefaultOperatorInstance } from '../../../application/editor/loadoutBuildFactory';
import { frameBytes, packAtlas, unpackAtlas } from './artworkAtlas';
import { createReviewCatalog } from './reviewCatalog';
import { readCards } from './readCards';

describe('local recognition catalog', () => {
  it('preserves transparent colors and a partial last row across a lossless WebP round trip', async () => {
    const frames = Array.from({ length: 17 }, (_, n) =>
      Uint8ClampedArray.from({ length: frameBytes }, (_, i) => (i * 31 + n * 7) % 256),
    );
    const { data: pixels, width, height } = packAtlas(frames);
    const encoded = await sharp(pixels, { raw: { width, height, channels: 3 } })
      .webp({ lossless: true })
      .toBuffer();
    const bytes = await sharp(encoded).ensureAlpha().raw().toBuffer();
    const roundTrip = unpackAtlas(new Uint8ClampedArray(bytes), frames.length);
    expect(Buffer.from(roundTrip).equals(Buffer.concat(frames.map(f => Buffer.from(f))))).toBe(
      true,
    );
    expect(() => unpackAtlas(new Uint8ClampedArray(5), 1)).toThrow();
  });
  it('keeps matching available icons when an unrelated reference is missing', async () => {
    const image = {
      width: 1300,
      height: 1300,
      data: new Uint8ClampedArray(1300 * 1300 * 4).fill(125),
    };
    const icon = new Uint8Array(frameBytes).fill(125);
    for (let i = 3; i < icon.length; i += 4) icon[i] = 255;
    const [row] = await readCards({
      image,
      cards: [{ left: 60, top: 0, scale: 1 }],
      templates: [],
      keys: [['available', 'identical']],
      artwork: new Blob([icon]),
      refs: [
        { slug: 'a', key: 'available', group: 'armor' },
        { slug: 'b', key: 'missing', group: 'armor' },
        { slug: 'c', key: 'available', group: 'gloves' },
        { slug: 'copy', key: 'identical', group: 'gloves' },
      ],
    });
    expect(row!.gears.armor.incompleteCatalog).toBe(true);
    expect(row!.gears.armor.art.candidates).toContain('a');
    expect(row!.gears.gloves.art).toEqual({ selected: null, candidates: ['c', 'copy'] });
  });
  it('merges project resources with the review list without duplicating built-ins', () => {
    const builtin = data.getOperators()[0]!;
    const custom = { ...builtin, slug: 'project:operator:1', assetSlug: builtin.slug };
    const catalog = createReviewCatalog(
      { operators: [builtin], weapons: [], gears: [] },
      { ...data, getOperators: () => [builtin, custom] },
    );
    expect(catalog.getOperators().map(o => o.slug)).toEqual([builtin.slug, custom.slug]);
    expect(catalog.getOperator(custom.slug)?.assetSlug).toBe(builtin.slug);
    const portraits = catalog.getArtworkReferences().filter(r => r.group === 'operator');
    expect(portraits.map(r => r.slug)).toEqual([builtin.slug, custom.slug]);
    expect(portraits.map(r => r.key)).toEqual(
      Array(2).fill(`endaxis:operators/${builtin.slug}/avatar`),
    );
  });
});

describe('result card reader', () => {
  it('小号等级允许笔画中间变灰，断掉一位或只有灰色轮廓时不猜等级', () => {
    const card: Card = { left: 0, top: 0, scale: 1 };
    const width = 28,
      height = 17;
    const image = { width, height, data: new Uint8Array(width * height * 4) };
    const read = () => readNumber(image, card, [0, 0, width, height], templates);
    for (const [i, digit] of [9, 0].entries()) {
      const { shape } = templates.find(t => t.digit === digit)!;
      for (let n = 0; n < shape.length; n++) {
        if (shape[n] !== '1') continue;
        const x = 1 + 14 * i + (n % 12),
          y = Math.floor(n / 12);
        const value = y === 7 || y === 8 ? 190 : 255;
        image.data.set([value, value, value, 255], 4 * (y * width + x));
      }
    }
    expect(read()).toBe(90);
    const original = image.data.slice();
    for (const y of [7, 8]) image.data.fill(0, (y * width + 14) * 4, (y + 1) * width * 4);
    expect(read()).toBeNull();
    image.data = original.map(v => Math.min(v, 190));
    expect(read()).toBeNull();
  });
  it('accepts small compression gaps but rejects a missing lower boundary', async () => {
    const { info, data } = await syntheticTeamCards(1920)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const image = { ...info, data };
    for (let y = 766; y < 786; y++) {
      for (let i = 0; i < 4; i++) {
        data.set([26, 20, 19, 255], (y * info.width + 960 + i * 236 + 100) * 4);
      }
    }
    expect(locateCards(image)).toHaveLength(4);
    for (let y = 766; y < 786; y++)
      data.fill(85, (y * info.width + 960) * 4, (y * info.width + 1162) * 4);
    expect(locateCards(image)).toEqual([]);
  });
  it.each([2, 4])('%i 张卡片的上黑边断开时用短线定位，拒绝同宽色块和缺失的下黑边', async broken => {
    const { info, data } = await syntheticTeamCards(1920)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const image = { ...info, data };
    const paint = (x: number, y: number, w: number, h: number, value: number) => {
      for (let row = y; row < y + h; row++)
        data.fill(value, (row * info.width + x) * 4, (row * info.width + x + w) * 4);
    };
    for (let i = 0; i < 4; i++) {
      const left = 960 + i * 236;
      if (i < broken) paint(left + 100, 610, 1, 26, 35);
      // 重压缩小图的四条短线可能都只剩一行灰色像素。
      if (broken === 4) paint(left - 11, 757, 53, 1, 88);
      else paint(left - 11, 755, 53, 4, 160);
    }
    const cards = locateCards(image);
    expect(cards).toHaveLength(4);
    for (const [i, card] of cards.entries()) {
      expect(Math.abs(card.left - (960 + i * 236))).toBeLessThan(1);
      expect(Math.abs(absolute(card, weaponLevelRect)[1] - 725)).toBeLessThan(2);
    }
    paint(949, 735, 53, 22, 160);
    expect(locateCards(image)).toEqual([]);
    paint(949, 735, 53, 22, 85);
    paint(960, 766, 202, 20, 85);
    expect(locateCards(image)).toEqual([]);
  });
  it.each([1920, 2420])('locates four generated cards at width %i', async width => {
    const jpeg = await syntheticTeamCards(width).jpeg().toBuffer();
    const { info, data } = await sharp(jpeg)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const cards = locateCards({ ...info, data });
    expect(cards).toHaveLength(4);
    for (const [index, card] of cards.entries()) {
      expect(Math.abs(card.left - (Math.round(width / 2) + index * 236))).toBeLessThan(3);
    }
  });
  for (const [file, height, quality] of [
    ['result.webp', 450, 45],
    ['wide-result.jpg', 945, 72],
  ] as const) {
    const localSample = resolve('.local/team-screenshot', file);
    it.skipIf(!existsSync(localSample))(
      `重压缩 ${file} 到 ${height} 像素高后，仍能对准干员等级和底部装备`,
      async () => {
        const jpeg = await sharp(localSample).resize({ height }).jpeg({ quality }).toBuffer();
        const { info, data } = await sharp(jpeg)
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const image = { ...info, data };
        const cards = locateCards(image);
        expect(cards).toHaveLength(4);
        for (const card of cards) {
          expect(readNumber(image, card, operatorLevelRect, templates)).toBe(90);
          expect(readRing(image, card, 'accessory2')).toBe('full');
        }
      },
    );
  }
  for (const { file, height, operators, weapons, thirdTraits } of [
    {
      file: 'result.webp',
      height: 1341,
      operators: [1, 5, 4, 2],
      weapons: [2, 5, 1, 5],
      thirdTraits: [6, 9, 5, 9],
    },
    {
      file: 'result.webp',
      height: 1080,
      operators: [1, 5, 4, 2],
      weapons: [2, 5, 1, 5],
      thirdTraits: [6, 9, 5, 9],
    },
    {
      file: 'wide-result.jpg',
      height: 1289,
      operators: [5, 2, 1, 1],
      weapons: [5, 0, 0, 0],
      thirdTraits: [9, 4, 4, 4],
    },
  ]) {
    const localSample = resolve('.local/team-screenshot', file);
    it.skipIf(!existsSync(localSample))(
      `reads four cards in local ${file} at height ${height}`,
      async () => {
        const { info, data: rgba } = await sharp(localSample)
          .resize({ height })
          .ensureAlpha()
          .raw()
          .toBuffer({ resolveWithObject: true });
        const image = { ...info, data: rgba };
        const cards = locateCards(image);
        expect(cards).toHaveLength(4);
        for (const [i, card] of cards.entries()) {
          expect(readNumber(image, card, operatorLevelRect, templates)).toBe(90);
          expect(readNumber(image, card, weaponLevelRect, templates)).toBe(90);
          expect(
            [0, 1, 2].map(j => readNumber(image, card, traitRect(j), templates, true)),
          ).toEqual([9, 9, thirdTraits[i]]);
          expect(readPotential(image, card, operatorStar)).toBe(operators[i]);
          expect(readPotential(image, card, weaponStar)).toBe(weapons[i]);
          const accessory1 = file === 'wide-result.jpg' && i === 2 ? 'base' : 'full';
          expect(slots.map(s => readRing(image, card, s))).toEqual([
            'full',
            'full',
            accessory1,
            'full',
          ]);
        }
      },
    );
  }
  it('distinguishes a mixed ring from base, maximum, and an obscured badge', () => {
    const card: Card = { left: 0, top: -990, scale: 1 };
    const image: Pixels = { width: 80, height: 60, data: new Uint8Array(80 * 60 * 4) };
    const o = gearOrigin('armor');
    const [cx, cy] = absolute(card, [o.x + 20, o.y + 17, 1, 1]);
    for (const expected of ['full', 'base', 'partial', 'unknown']) {
      for (let y = 0; y < 60; y++)
        for (let x = 0; x < 80; x++) {
          const radius = Math.hypot(x - cx, y - cy);
          const badge = radius >= 5 && radius <= 11;
          const blue = expected === 'full' || (expected === 'partial' && x < cx);
          image.data.set(
            badge && expected !== 'unknown'
              ? blue
                ? [20, 180, 245, 255]
                : [127, 127, 127, 255]
              : [23, 23, 23, 255],
            4 * (y * 80 + x),
          );
        }
      expect(readRing(image, card, 'armor')).toBe(expected);
    }
    expect(locateCards(image)).toEqual([]);
  });
});
describe('team build import', () => {
  const scenario = createEmptyScenario('team-import', 'Team');
  const operator = data.getOperators()[0]!;
  const emptySlot = (): GearChoice => ({ slug: unequipped, ring: 'unknown', levels: [] });
  const choice: MemberChoice = {
    operator: operator.slug,
    level: 90,
    potential: 1,
    weapon: unequipped,
    weaponLevel: null,
    weaponPotential: null,
    traits: [],
    tuned: true,
    promoted: true,
    gears: {
      armor: emptySlot(),
      gloves: emptySlot(),
      accessory1: emptySlot(),
      accessory2: emptySlot(),
    },
  };
  it('requires an explicit node for an intermediate level and explicit levels on mixed gear', () => {
    const g = data.getGears().find(g => g.traits.some(t => t.levelCount > 1))!;
    const gear: GearChoice = { slug: null, levels: [], ring: 'partial' };
    setGear(gear, g.slug, g);
    expect(gear.levels).toContain(null);
    const missing = { selected: null, candidates: [] };
    const partial = { art: missing, ring: 'partial' as const, crop: '', incompleteCatalog: false };
    const reading: CardReading = {
      operator: { selected: operator.slug, candidates: [operator.slug] },
      weapon: missing,
      operatorPotential: 1,
      weaponPotential: null,
      portrait: '',
      weaponCrop: '',
      operatorLevel: 75,
      weaponLevel: null,
      traits: [],
      gears: { armor: partial, gloves: partial, accessory1: partial, accessory2: partial },
    };
    expect(initialChoice(reading, null, data).level).toBeNull();
    expect(resolveMember({ ...choice, level: null }, null, data)).toBeNull();
    gear.ring = 'full';
    setGear(gear, g.slug, g);
    expect(gear.levels).toEqual(g.traits.map(t => t.levelCount - 1));
  });
  it('手动补全整队后只产生一步历史，缺项与只读方案均不写入', () => {
    const initial = createEmptyProject({ createdWith: 'test' });
    const access = { readOnly: true };
    const session = new ProjectEditorSession(initial, { historyLimit: 2, access });
    const active = new ActiveScenarioEditorSession(session);
    const ids = createProjectDocumentIdAllocator(() => session.snapshot.project);
    const members = data
      .getOperators()
      .slice(0, 4)
      .map(op => resolveMember({ ...choice, operator: op.slug }, null, data));
    const run = (builds: typeof members) =>
      active.commit('importTeamScreenshot', s => applyTeamBuilds(s, builds, data, ids.batch()));
    expect(run(members)).toBe(false);
    expect(session.snapshot.project).toBe(initial);
    access.readOnly = false;
    expect(() => run([members[0]!, members[1]!, members[2]!, null])).toThrow();
    expect(active.canUndo).toBe(false);
    expect(run(members)).toBe(true);
    expect(active.snapshot.scenario.tracks.map(tr => tr?.operator?.operatorSlug)).toEqual(
      members.map(m => m?.operator.operatorSlug),
    );
    expect(active.undo()).toBe(true);
    expect(session.snapshot.project).toBe(initial);
    expect(active.canUndo).toBe(false);
    active.dispose();
  });

  it('keeps matching tracks and rejects an incomplete fourth member atomically', () => {
    const track = {
      id: 'original',
      operator: { ...createDefaultOperatorInstance(operator), trustLevel: 1 },
      weapon: null,
      gears: { armor: null, gloves: null, accessory1: null, accessory2: null },
      skillCasts: [
        {
          id: 'existing-cast',
          source: { kind: 'operatorSkill' as const, skillGroupKey: 'skill', skillKey: 'skill' },
          placement: { startFrame: 30 },
        },
      ],
      initialState: { ultimateEnergy: 1 },
    };
    const initial: typeof scenario = {
      ...scenario,
      tracks: [track, null, null, null],
      markers: [
        {
          id: 'item',
          kind: 'consumableUse',
          consumableId: 'item',
          frame: 1,
          owner: { scope: 'operator', trackId: track.id },
        },
        {
          id: 'hit',
          kind: 'operatorHit',
          frame: 2,
          owner: { scope: 'operator', trackId: track.id },
        },
      ],
    };
    let next = 0;
    const build = resolveMember(choice, track, data);
    const result = applyTeamBuilds(initial, Array(4).fill(build), data, {
      allocate: () => String(++next),
    });
    expect(result.tracks[0]?.id).toBe('original');
    expect(result.tracks[0]?.operator?.trustLevel).toBe(1);
    expect(result.tracks[0]?.skillCasts).toEqual(track.skillCasts);
    expect(result.markers).toEqual(initial.markers);
    const other = data.getOperators().find(o => o.slug !== operator.slug)!;
    const replaced = applyTeamBuilds(
      initial,
      [resolveMember({ ...choice, operator: other.slug }, track, data), build, build, build],
      data,
      { allocate: () => String(++next) },
    );
    expect(replaced.tracks[0]?.initialState).toEqual({ ultimateEnergy: 0 });
    expect(replaced.markers).toEqual([
      { ...initial.markers[1], owner: { scope: 'operator', trackId: replaced.tracks[0]!.id } },
    ]);
    expect(initial.markers).toHaveLength(2);
    expect(() =>
      applyTeamBuilds(
        initial,
        [build, build, build, resolveMember({ ...choice, potential: null }, null, data)],
        data,
        { allocate: () => String(++next) },
      ),
    ).toThrow();
    expect(initial.tracks[1]).toBeNull();
  });
});
