import { describe, it, expect } from 'vitest';
import {
  CITY_PORTAL_CLOSED_EXITS,
  getCityPortalExitHandles,
  getCityPortalExits,
  isAllowedHandleForZone,
  isCityPortalToPortal,
  isCityPortalZone,
} from '../src/portalExits.js';
import { CITY_PORTAL_PAIRS, ZONE_BY_ID } from '../src/zones.js';
import { getHandleFacing } from '../src/handles.js';

describe('city portal exits', () => {
  it('covers every city portal zone, and each is in the catalogue', () => {
    expect([...CITY_PORTAL_CLOSED_EXITS.keys()].sort()).toEqual([...CITY_PORTAL_PAIRS.values()].sort());
    for (const id of CITY_PORTAL_CLOSED_EXITS.keys()) expect(ZONE_BY_ID.has(id)).toBe(true);
  });

  it('matches the in-game signposts', () => {
    expect(getCityPortalExits('thetford-portal')).toEqual(['n', 'ne', 'e', 'se', 's', 'sw', 'nw']);
    expect(getCityPortalExits('fort-sterling-portal')).toEqual(['ne', 'e', 'se', 's', 'sw', 'w', 'nw']);
    expect(getCityPortalExits('lymhurst-portal')).toEqual(['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw']);
    expect(getCityPortalExits('bridgewatch-portal')).toEqual(['n', 'ne', 'e', 'se', 'sw', 'w', 'nw']);
    expect(getCityPortalExits('martlock-portal')).toEqual(['n', 'ne', 'e', 'se', 'sw', 'w', 'nw']);
  });

  it('has no exits for other zones', () => {
    expect(isCityPortalZone('thetford')).toBe(false);
    expect(getCityPortalExits('thetford')).toEqual([]);
    expect(getCityPortalExitHandles('thetford')).toEqual([]);
  });

  it('places each exit handle so its facing matches its compass id', () => {
    const handles = getCityPortalExitHandles('lymhurst-portal');
    expect(handles).toHaveLength(8);
    for (const h of handles) expect(getHandleFacing(h.left, h.top)).toBe(h.id);
  });

  it('flags a road between two city portal zones', () => {
    expect(isCityPortalToPortal('thetford-portal', 'bridgewatch-portal')).toBe(true);
    expect(isCityPortalToPortal('thetford-portal', 'thetford')).toBe(false);
    expect(isCityPortalToPortal('thetford-portal', 'widemoor-shore')).toBe(false);
  });

  describe('isAllowedHandleForZone', () => {
    it('allows open exits and the centre on a portal zone', () => {
      expect(isAllowedHandleForZone('thetford-portal', 'nw')).toBe(true);
      expect(isAllowedHandleForZone('thetford-portal', 'center')).toBe(true);
      expect(isAllowedHandleForZone('thetford-portal', undefined)).toBe(true);
    });

    it('rejects closed or unknown exits on a portal zone', () => {
      expect(isAllowedHandleForZone('thetford-portal', 'w')).toBe(false);
      expect(isAllowedHandleForZone('martlock-portal', 's')).toBe(false);
      expect(isAllowedHandleForZone('martlock-portal', 'x-p1')).toBe(false);
    });

    it('does not restrict other zones', () => {
      expect(isAllowedHandleForZone('thetford', 'anything')).toBe(true);
    });
  });
});
