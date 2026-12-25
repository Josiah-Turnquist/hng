// The gear window: choosing what goes in a loadout slot, with the shop for
// what he has opened but not bought. The upgrades of a gun are upgrades.js.
import { WEAPONS, baseOf, LOADOUT_SLOTS, CLASS_POINTS, pointsOf, loadoutPoints } from '../../weapons/defs.js';
import { RIBBONS, ribbonInfo, requirement, unlocked, carriable } from '../../game/ribbons.js';
import { ribbonSvg } from '../ribbonArt.js';
import { AMMO } from '../../weapons/ammo.js';
import { upgradesOf } from '../../weapons/upgrades.js';
import { priceOf, owns, canBuy, buy } from '../../game/armory.js';
import { emblem, ICONS } from '../icons.js';
import { tooSoon } from '../confirmClick.js';
import { el, fmt } from './common.js';
import { customize } from './upgrades.js';

export const SLOT_LABELS = ['Primary', 'Sidearm', 'Equipment', 'Equipment', 'Equipment', 'Close combat', 'Binoculars'];

// A line on a gun or item: its round, speed, rate, magazine, scope and weight.
export function weaponStats(w) {
  if (w.type === 'melee' || !w.ammo) return `${w.length ? `${Math.round(w.length * 100)} cm · ` : ''}${w.mass.toFixed(2)} kg`;
  const am = AMMO[w.ammo];
  if (w.type === 'grenade') return [am?.name || w.name, am?.fuseTime ? `${am.fuseTime} s fuse` : '', `${w.mass.toFixed(2)} kg`].filter(Boolean).join(' · ');
  const parts = [am?.name || w.ammo, `${Math.round(w.mv)} m/s`];
  if (w.rpm && w.modes.some((m) => m === 'auto')) parts.push(`${w.rpm} rounds/min`);
  if (w.capacity > 1) parts.push(`${w.capacity} rounds`);
  if (w.scope) parts.push(`${w.scope.mag}x scope`);
  parts.push(`${w.mass.toFixed(1)} kg`);
  return parts.join(' · ');
}

// Choosing what goes in a slot: what he owns, what is for sale to him, and
// (folded away) what his ribbons will open.
export function slotWindow(ctx, s, i) {
  const { openWindow, save, preview } = ctx;
  const slot = LOADOUT_SLOTS[i];
  const cur = s.loadout[i];
  const budget = CLASS_POINTS[s.cls];
  const room = budget - loadoutPoints(s.loadout) + (cur ? pointsOf(cur) : 0);
  const W = openWindow(SLOT_LABELS[i] === 'Primary' ? 'Primary weapon' : SLOT_LABELS[i], { sub: `${room} of ${budget} points free for this slot`, cls: 'hx-pick' });
  // Everything he may carry here, but not twice (another slot's gun or its scoped kin).
  const taken = s.loadout.filter((id, j) => id && j !== i).map((id) => baseOf(WEAPONS[id]));
  const foreignOk = (w) => w.faction === s.faction || w.anyArmy || w.faction === 'ALL' || unlocked(s, w.id) || (s.ribbons?.[requirement(w.id, s.cls, s.faction)?.ribbon] || 0) > 0;
  const items = carriable(s, slot).filter((w) => !taken.includes(baseOf(w)) && foreignOk(w));
  const pick = (id) => {
    s.loadout[i] = id;
    save();
    W.close();
  };
  const yours = items.filter((w) => unlocked(s, w.id) && owns(s, w.id));
  const sale = items.filter((w) => unlocked(s, w.id) && !owns(s, w.id));
  const locked = items.filter((w) => !unlocked(s, w.id));
  const card = (w) => {
    const c = el('button', `hx-card${w.id === cur ? ' on' : ''}`);
    const pic = preview?.gunPicture(w.id, 300, 90) || '';
    c.innerHTML = `${pic ? `<img class="gun" alt="" src="${pic}">` : ''}<b>${w.faction !== s.faction && !w.anyArmy && w.faction !== 'ALL' ? `<span class="wpn-army">${emblem(w.faction)}</span>` : ''}<span class="wn"></span></b><small></small><span class="tag"></span>`;
    c.querySelector('.wn').textContent = w.name;
    c.querySelector('small').textContent = `${pointsOf(w.id)} point${pointsOf(w.id) > 1 ? 's' : ''}`;
    c.title = weaponStats(w);
    return c;
  };
  const section = (title, list, fill) => {
    if (!list.length) return;
    W.body.appendChild(el('h4', 'hx-ph', title));
    const g = el('div', 'hx-pg');
    for (const w of list) {
      const c = card(w);
      fill(c, w);
      g.appendChild(c);
    }
    W.body.appendChild(g);
  };
  const tooMany = (c, w) => {
    if (pointsOf(w.id) <= room) return false;
    c.classList.add('short');
    c.querySelector('small').textContent = `${pointsOf(w.id)} points: ${pointsOf(w.id) - room} more than he has free`;
    return true;
  };
  section('Yours', yours, (c, w) => {
    const tag = c.querySelector('.tag');
    if (w.id === cur) {
      tag.innerHTML = '<span class="own">✓ Carrying</span>';
      if (upgradesOf(w.id).length) {
        const cu = el('span', 'hx-cust', `${ICONS.wrench} Customize`);
        cu.addEventListener('click', (e) => {
          e.stopPropagation();
          W.close();
          customize(ctx, s, w.id);
        });
        tag.appendChild(cu);
      }
      c.addEventListener('click', () => W.close());
      return;
    }
    tag.innerHTML = '<span class="own">Owned</span>';
    if (!tooMany(c, w)) c.addEventListener('click', () => pick(w.id));
  });
  section('For sale', sale, (c, w) => {
    if (tooMany(c, w)) {
      c.querySelector('.tag').innerHTML = `<span class="price">${ICONS.coin}${fmt(priceOf(w.id))}</span>`;
      return;
    }
    shopCard(ctx, c, s, w.id, () => pick(w.id));
  });
  if (locked.length) {
    const more = el('button', 'hx-more', `<span>${locked.length} more open as his ribbons rise</span><span>Show ▸</span>`);
    W.body.appendChild(more);
    more.addEventListener('click', () => {
      more.remove();
      section('Opens with his ribbons', locked, (c, w) => {
        const r = requirement(w.id, s.cls, s.faction);
        c.classList.add('locked');
        c.disabled = true;
        if (r) {
          c.querySelector('.tag').innerHTML = `<span class="hx-lock">${ribbonSvg(r.ribbon, r.level)}<em></em></span>`;
          c.querySelector('em').textContent = `${RIBBONS[r.ribbon]?.name || ribbonInfo(r.ribbon)?.name} ${r.level}`;
        }
      });
    });
  }
  if (i > 0 && cur) {
    const empty = el('button', 'hx-empty', 'Leave empty');
    empty.addEventListener('click', () => pick(null));
    W.foot.prepend(empty);
  }
  if (!items.length) W.body.appendChild(el('div', 'lo-note', 'Nothing his class may carry here.'));
}

// A gun, sight or item he has opened but not bought: its price, and a
// second click to buy it with the player's credits.
function shopCard(ctx, c, s, id, after) {
  const { roster, save, topBar } = ctx;
  c.classList.add('shop');
  const tag = c.appendChild(el('em', 'price'));
  const price = priceOf(id);
  const idle = () => {
    c.classList.remove('confirm');
    tag.textContent = `${fmt(price)} credits`;
  };
  idle();
  let askedAt = 0;
  c.addEventListener('click', (e) => {
    e.stopPropagation();
    const can = canBuy(roster, s, id);
    if (!can.ok) {
      tag.textContent = can.why === 'credits' ? `${fmt(price)} credits: ${fmt(price - (roster.credits || 0))} more than you have` : 'Not open yet';
      return;
    }
    if (!c.classList.contains('confirm')) {
      askedAt = performance.now();
      c.classList.add('confirm');
      tag.textContent = `Buy for ${fmt(price)} credits? Click again`;
      setTimeout(idle, 4000);
      return;
    }
    if (tooSoon(e, askedAt)) return;
    buy(roster, s, id);
    save();
    topBar();
    after();
  });
}
