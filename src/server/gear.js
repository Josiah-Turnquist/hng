// What a player brings into an online battle beyond his loadout: the upgrades
// fitted to his guns (weapons/upgrades.js) and the combat badges he wears
// (game/badges.js). The game server fights with them, so they are checked
// here, never taken further than they can be trusted:
//
// - With the database (the live server), both come from his saved soldier
//   (keptGear): only upgrades he has bought, opened by his ribbons and fitted,
//   on guns in the loadout he brings; only badges he has earned, at the tier
//   his ribbons have opened.
// - Without one (a developer's own computer, the tests), from his hello: only
//   real upgrades of the guns he carries, in their own slots, and real badges
//   at one of their real values (cleanUpgrades, cleanBadges).
//
// Both are plain data ({ gun: { slot: id } } and [{ id, tier, value }]), so
// they cross to a battle's own thread as they are (roomProxy.js).
//
//   keptGear(kept, loadout)          // { upgrades, badges } from his saved soldier
//   cleanUpgrades(upgrades, loadout) // { gun: { slot: id } }: real upgrades of guns he carries
//   cleanBadges(badges)              // [{ id, tier, value }]: real badges at real values
import { BADGES, BADGE_SLOTS, badgesOf } from '../game/badges.js';
import { upgradesOf, upgradeOpen, UPGRADE_SLOTS } from '../weapons/upgrades.js';
import { WEAPONS } from '../weapons/defs.js';

const isObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

export function cleanUpgrades(upgrades, loadout) {
  const out = {};
  if (!isObject(upgrades) || !Array.isArray(loadout)) return out;
  for (const gun of new Set(loadout)) {
    if (typeof gun !== 'string' || !Object.hasOwn(WEAPONS, gun) || !Object.hasOwn(upgrades, gun) || !isObject(upgrades[gun])) continue;
    const list = upgradesOf(gun);
    const picks = {};
    for (const slot of UPGRADE_SLOTS) {
      const id = Object.hasOwn(upgrades[gun], slot) ? upgrades[gun][slot] : null;
      if (typeof id === 'string' && list.some((u) => u.id === id && u.slot === slot)) picks[slot] = id;
    }
    if (Object.keys(picks).length) out[gun] = picks;
  }
  return out;
}

export function cleanBadges(badges) {
  const out = [];
  if (!Array.isArray(badges)) return out;
  for (const b of badges) {
    if (out.length >= BADGE_SLOTS) break;
    if (!isObject(b) || typeof b.id !== 'string' || !Object.hasOwn(BADGES, b.id) || out.some((x) => x.id === b.id)) continue;
    // (The Mechanic's tiers open by either of two ribbons; each tier has one value.)
    const i = BADGES[b.id].tiers.findIndex((t) => t.value === b.value);
    if (i < 0) continue;
    out.push({ id: b.id, tier: (i % 3) + 1, value: b.value });
  }
  return out;
}

// From his saved soldier: what he has bought and fitted to each gun of his
// loadout (and still has open), and the badges he has earned and wears.
export function keptGear(kept, loadout) {
  const fitted = {};
  for (const gun of Array.isArray(loadout) ? loadout : []) {
    const a = typeof gun === 'string' && isObject(kept?.armory) && Object.hasOwn(kept.armory, gun) ? kept.armory[gun] : null;
    if (!isObject(a) || !isObject(a.picks) || !Array.isArray(a.bought)) continue;
    const picks = {};
    for (const slot of UPGRADE_SLOTS) {
      const id = a.picks[slot];
      if (typeof id === 'string' && a.bought.includes(id) && upgradeOpen(kept, gun, id)) picks[slot] = id;
    }
    fitted[gun] = picks;
  }
  return { upgrades: cleanUpgrades(fitted, loadout), badges: cleanBadges(badgesOf(kept || {})) };
}
