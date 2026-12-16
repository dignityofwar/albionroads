import mapsData from '../data/maps.json' with { type: 'json' };
import type { GameMap, Zone, ZoneType } from './types.js';
import { isCityPortalToPortal } from './portalExits.js';

const isRoadsHome = (name: string) => /^[^-\s]+-[^-\s]+-[^-\s]+$/.test(name);


export const THETFORD_PORTAL_MAPS = new Set([
  'Widemoor Shore', 'Widemoor Hills', 'Widemoor Pool', 'Widemoor End', 'Willowshade Pools', 'Willowshade Wetlands', 'Widemoor Woods', 'Widemoor Flats', 'Widemoor Estuary', 'Widemoor Delta'
]);

export const MARTLOCK_PORTAL_MAPS = new Set([
  'Windgrass Coast', 'Windgrass Precipice', 'Windgrass Gully', 'Frostbite Mountain', 'Windgrass Border', 'Bleachskull Steppe', 'Windgrass Fields', 'Windgrass Rill', 'Windgrass Terrace', 'Mudfoot Sump', 'Mudfoot Mounds'
]);

export const BRIDGEWATCH_PORTAL_MAPS = new Set([
  'Farshore Cape', 'Farshore Bay', 'Stonelake Fields', 'Sandrift Prairie', 'Sandrift Dunes', 'Sandrift Steppe', 'Springsump Melt', 'Sandrift Expanse', 'Sandrift Coast', 'Sandrift Shore', 'Sandrift Fringe'
]);

export const LYMHURST_PORTAL_MAPS = new Set([
  'Thunderrock Rapids', 'Hightree Lake', 'Hightree Hillock', 'Hightree Pass', 'Hightree Steep', 'Hightree Strand', 'Hightree Levee', 'Hightree Enclave', 'Hightree Cliffs', 'Hightree Glade', 'Hightree Dale', 'Hightree Isle', 'Watchwood Grove', 'Watchwood Bluffs', 'Watchwood Precipice', 'Watchwood Lakeside', 'Skullmarsh Lower', 'Munten Rise'
]);

export const FORT_STERLING_PORTAL_MAPS = new Set([
  'Whitebank Shore', 'Frostpeak Vista', 'Frostpeak Ascent', 'Deepwood Dell', 'Deepwood Gorge', 'Whitebank Cross', 'Whitebank Wall', 'Whitebank Stream', 'Whitebank Ridge', 'Whitebank Descent', 'Meltwater Delta'
]);

// Red zones ringing Caerleon. Listed explicitly because most of their names also
// match another city's keyword regex below, so this has to win.
export const CAERLEON_RC_MAPS = new Set([
  'Malag Crevasse', 'Creag Morr', 'Domhain Chasm', 'Longtimber Glen', 'Nightbloom Forest',
  'Wyre Forest', 'Deadvein Gully', 'Roastcorpse Steppe', 'Mardale', 'Birken Fell', 'Murkweald'
]);

// Each royal capital's portal leads to its own Outlands portal zone. These pairs
// are the one exception to the Royal Continent <-> Outlands block, so a route
// can run city -> city portal -> Outlands.
export const CITY_PORTAL_PAIRS: ReadonlyMap<string, string> = new Map([
  ['bridgewatch', 'bridgewatch-portal'],
  ['fort-sterling', 'fort-sterling-portal'],
  ['lymhurst', 'lymhurst-portal'],
  ['martlock', 'martlock-portal'],
  ['thetford', 'thetford-portal'],
]);

const PORTAL_TO_CITY: ReadonlyMap<string, string> = new Map(
  [...CITY_PORTAL_PAIRS].map(([city, portal]) => [portal, city]),
);

/** True when the two zones are a royal city and its own Outlands portal zone. */
export function isCityPortalPair(a: string, b: string): boolean {
  return CITY_PORTAL_PAIRS.get(a) === b || PORTAL_TO_CITY.get(a) === b;
}

const CITY_IDS: ReadonlySet<string> = new Set(CITY_PORTAL_PAIRS.keys());
const CITY_PORTAL_IDS: ReadonlySet<string> = new Set(CITY_PORTAL_PAIRS.values());

const isRoyalType = (type: string) => type.startsWith('royal');
const isRoadsType = (type: string) => type === 'roads' || type === 'roadsHideout';

/**
 * Why two zones can never be linked directly, or null when they can. One
 * source of truth for the Add Connection form and drag-to-connect on the map.
 *
 * - Royal Continent <-> Outlands/other: blocked, except a city and its own portal.
 * - Roads <-> a royal city or a city portal: blocked. A road reaches a city
 *   portal through an ordinary Outlands zone, never directly.
 * - City portal <-> another city portal: blocked.
 */
export function zoneLinkBlockedReason(
  a: { id: string; type: string },
  b: { id: string; type: string },
): string | null {
  if (isCityPortalPair(a.id, b.id)) return null;

  if (isCityPortalToPortal(a.id, b.id)) {
    return 'City portal zones can\'t link directly to each other.';
  }

  const cityOrPortal = (z: { id: string }) => CITY_IDS.has(z.id) || CITY_PORTAL_IDS.has(z.id);
  if ((isRoadsType(a.type) && cityOrPortal(b)) || (isRoadsType(b.type) && cityOrPortal(a))) {
    return 'Roads can\'t link directly to a royal city or a city portal. Go through an Outlands zone instead.';
  }

  const outlandsOrOther = (t: string) => t === 'outlands' || t === 'other';
  if ((isRoyalType(a.type) && outlandsOrOther(b.type)) || (isRoyalType(b.type) && outlandsOrOther(a.type))) {
    return 'Royal Continent zones can\'t link directly to the Outlands, except a city to its own portal.';
  }

  return null;
}

export function getZoneCategory(name: string, type: string): string | undefined {
  if (type.startsWith('royal')) {
    if (CAERLEON_RC_MAPS.has(name)) return 'Caerleon RC';

    // Exceptions first
    if (['Pen Fenair', 'Cairn Cloch', 'Cairn Clock', 'Cairn Glascore'].includes(name)) return 'Thetford RC';
    if (['Curlew Fen', 'Slimehag'].includes(name)) return 'Martlock RC';
    if (['Vixen Tor', 'Goffers Knoll', 'Kilmar Tor', 'Saddle Tor', 'Carns Hill', 'Brons Hill', 'Fractured Ground', 'Snapshaft Trough'].includes(name)) return 'Bridgewatch RC';
    if (['Goldshimmer Plain', 'Steelhide Meadow', 'Dryfield Meadow', 'Cracked Earth'].includes(name)) return 'Lymhurst RC';
    if (['Cedar Copse', 'Cedarcopse', 'Larchroad'].includes(name)) return 'Fort Sterling RC';

    // Thetford RC: Fen, Marsh, Swamp, Basin
    if (/(Fen|Marsh|Swamp|Basin)/i.test(name)) return 'Thetford RC';

    // Martlock RC: Quarry, Hill, Tor, Fell
    if (/(Quarry|Hill|Tor|Fell)/i.test(name)) return 'Martlock RC';

    // Bridgewatch RC: Plain, Steppe, Meadow
    if (/(Plain|Steppe|Meadow)/i.test(name)) return 'Bridgewatch RC';

    // Lymhurst RC: Wood, Forest, Ferndell, Birchcopse, Redlake, Stagbourne, Flynsdell, Oakcopse, Glen, Inis Mon
    if (/(Wood|Forest|Ferndell|Birchcopse|Redlake|Stagbourne|Flynsdell|Oakcopse|Glen|Inis Mon)/i.test(name)) return 'Lymhurst RC';

    // Fort Sterling RC: Fissure, Gorge, Camain, Pen, Creag, Cairn
    if (/(Fissure|Gorge|Camain)/i.test(name) || /^(Pen|Creag|Cairn)/i.test(name)) return 'Fort Sterling RC';
  }

  if (name.toLowerCase().endsWith(' portal')) {
    if (name.toLowerCase().startsWith('thetford')) return 'Thetford Portal';
    if (name.toLowerCase().startsWith('fort sterling')) return 'Fort Sterling Portal';
    if (name.toLowerCase().startsWith('lymhurst')) return 'Lymhurst Portal';
    if (name.toLowerCase().startsWith('bridgewatch')) return 'Bridgewatch Portal';
    if (name.toLowerCase().startsWith('martlock')) return 'Martlock Portal';
  }

  if (type === 'outlands') {
    // Specific Portal Zones
    if (THETFORD_PORTAL_MAPS.has(name)) return 'Thetford Portal';
    if (MARTLOCK_PORTAL_MAPS.has(name)) return 'Martlock Portal';
    if (BRIDGEWATCH_PORTAL_MAPS.has(name)) return 'Bridgewatch Portal';
    if (LYMHURST_PORTAL_MAPS.has(name)) return 'Lymhurst Portal';
    if (FORT_STERLING_PORTAL_MAPS.has(name)) return 'Fort Sterling Portal';

    return 'Outlands';
  }

  return undefined;
}

export const ZONES: Zone[] = (mapsData as GameMap[]).map((m) => {
  const type = m.isRoadsHideout ? 'roadsHideout' : m.mapType;
  const zone: Zone = {
    id: m.mapID,
    name: m.mapName,
    type: type as ZoneType,
    tier: m.tier,
    knownFeatures: m.knownFeatures,
    category: m.category ?? getZoneCategory(m.mapName, m.mapType),
    mapShape: m.mapShape,
    proximityTo: m.proximityTo,
  };

  if (m.mapType === 'roads') {
    zone.isRoadsHome = m.isRoadsHideout || isRoadsHome(m.mapName);
  }

  return zone;
});

export const ZONE_BY_ID = new Map(ZONES.map((z) => [z.id, z]));
