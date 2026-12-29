import {
  gearOrigin,
  operatorLevelRect,
  weaponLevelRect,
  operatorStar,
  weaponStar,
  readPotential,
  readRing,
  slots,
  traitRect,
  type Slot,
  type Card,
  type Pixels,
  type Ring,
} from './cardPixels';
import { chooseArtwork, rankArtwork, type ArtMatch, type Artwork } from './matchArtwork';
import { readNumber, type DigitTemplate } from './digits';
import { frameBytes, referenceSize } from './artworkAtlas';

export interface Reference {
  slug: string;
  key: string | undefined;
  group: string;
  weaponType?: string;
}
export interface ScanRequest {
  image: Pixels;
  cards: Card[];
  templates: DigitTemplate[];
  refs: Reference[];
  keys: readonly (readonly string[])[];
  artwork?: Blob;
}
export interface GearResult {
  art: ArtMatch;
  incompleteCatalog: boolean;
  ring: Ring;
}
export interface CardResult {
  operator: ArtMatch;
  weapon: ArtMatch;
  operatorLevel: number | null;
  weaponLevel: number | null;
  operatorPotential: number | null;
  weaponPotential: number | null;
  traits: (number | null)[];
  gears: Record<Slot, GearResult>;
}

async function unpack({ artwork, keys }: ScanRequest) {
  const images = new Map<string, Pixels>();
  if (!artwork) return images;
  const bytes = new Uint8Array(await artwork.arrayBuffer());
  keys.forEach((names, i) => {
    const frame = {
      width: referenceSize,
      height: referenceSize,
      data: bytes.subarray(i * frameBytes, (i + 1) * frameBytes),
    };
    for (const name of names) images.set(name, frame);
  });
  return images;
}

/** Only compact identity fields and pixel buffers cross the worker boundary. */
export async function readCards(request: ScanRequest, signal?: AbortSignal): Promise<CardResult[]> {
  const { image, refs, templates, cards } = request;
  const images = await unpack(request);
  const icons: (Artwork & { group: string })[] = [];
  const incomplete = new Set<string>();
  for (const { group, slug, key } of refs) {
    const frame = key ? images.get(key) : undefined;
    if (frame) icons.push({ slug, group, image: frame });
    else incomplete.add(group);
  }
  const rows: CardResult[] = [];
  for (const card of cards) {
    // If workers are unavailable, yield between cards so cancel and repaint still work.
    if (signal) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
    }
    const ranked = rankArtwork(
      image,
      card,
      'operator',
      icons.filter(i => i.group === 'operator'),
    );
    const operator = chooseArtwork(ranked, 'operator');
    const weaponType = refs.find(
      r => r.group === 'operator' && r.slug === operator.selected,
    )?.weaponType;
    const weapon = chooseArtwork(
      rankArtwork(
        image,
        card,
        'weapon',
        icons.filter(i =>
          weaponType ? i.group === 'weapon/' + weaponType : i.group.startsWith('weapon/'),
        ),
      ),
      'weapon',
    );
    const gears = {} as Record<Slot, GearResult>;
    for (const slot of slots) {
      const group = slot === 'armor' || slot === 'gloves' ? slot : 'accessory';
      const art = chooseArtwork(
        rankArtwork(
          image,
          card,
          'gear',
          icons.filter(i => i.group === group),
          gearOrigin(slot),
        ),
        'gear',
      );
      gears[slot] = {
        art,
        incompleteCatalog: incomplete.has(group),
        ring: readRing(image, card, slot),
      };
    }
    rows.push({
      operator,
      weapon,
      gears,
      operatorLevel: readNumber(image, card, operatorLevelRect, templates),
      weaponLevel: readNumber(image, card, weaponLevelRect, templates),
      operatorPotential: readPotential(image, card, operatorStar),
      weaponPotential: readPotential(image, card, weaponStar),
      traits: [0, 1, 2].map(i => readNumber(image, card, traitRect(i), templates, true)),
    });
  }
  return rows;
}
