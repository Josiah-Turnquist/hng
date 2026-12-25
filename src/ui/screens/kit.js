// The windows for the rest of his kit: his combat badges, a tank crewman's
// tank, and his uniform.
import { BADGES, badgeOf, badgeTiers, wearable, wornIds } from '../../game/badges.js';
import { RIBBONS, tankRequirement, tankUnlocked } from '../../game/ribbons.js';
import { badgeSvg } from '../badgeArt.js';
import { variantCount } from '../../actors/soldierKit.js';
import { picksOf } from '../../game/armory.js';
import { el, TANKS } from './common.js';
import { lockLine } from './ribbons.js';

// His combat badges: two worn, each with three tiers that open at levels
// of his ribbons. The window fills one slot; choosing the badge worn in
// the other slot swaps the two.
export function badgeWindow(ctx, s, slot) {
  const { openWindow, save } = ctx;
  const W = openWindow(`Combat badge ${slot + 1}`, { sub: 'He wears two; their tiers open with his ribbons', cls: 'hx-wide' });
  const wear = (id) => {
    const ids = wornIds(s);
    const other = ids.indexOf(id);
    if (id && other !== -1 && other !== slot) ids[other] = ids[slot];
    ids[slot] = id;
    s.badges = ids;
    save();
    draw();
  };
  const draw = () => {
    W.body.innerHTML = '';
    const grid = el('div', 'hx-badgegrid');
    const open = wearable(s);
    const worn = badgeOf(s, slot);
    const ids = wornIds(s);
    const none = el('button', `badge-card${worn ? '' : ' on'}`);
    none.innerHTML = '<div class="bdg-head"><b>No badge</b></div>';
    none.addEventListener('click', () => wear(null));
    grid.appendChild(none);
    // The ones he may wear; the rest folded away until asked for.
    const shut = Object.keys(BADGES).filter((id) => !open.includes(id));
    for (const id of [...open, ...(showShut ? shut : [])]) {
      const b = BADGES[id];
      const tiers = badgeTiers(s, id);
      const can = open.includes(id);
      const c = el('button', `badge-card${worn?.id === id ? ' on' : ''}${can ? '' : ' locked'}`);
      const top = tiers.filter((t) => t.open).pop();
      c.innerHTML = `<span class="bdg-pic">${badgeSvg(id, top?.tier || 1, { grey: !can })}</span><div class="bdg-head"><b></b><span class="bdg-tier"></span></div><div class="bdg-does"></div><div class="bdg-tiers"></div>`;
      c.querySelector('b').textContent = b.name;
      const elsewhere = ids.indexOf(id);
      c.querySelector('.bdg-tier').textContent = !top ? 'Locked' : elsewhere !== -1 && elsewhere !== slot ? `Tier ${'I'.repeat(top.tier)} · in badge ${elsewhere + 1}` : `Tier ${'I'.repeat(top.tier)}`;
      c.querySelector('.bdg-does').textContent = b.does;
      const tl = c.querySelector('.bdg-tiers');
      for (const t of tiers) {
        const row = el('span', t.open ? 'open' : '');
        row.textContent = `${'I'.repeat(t.tier)}: ${b.show(t.value)}${t.open ? '' : `, at ${t.alts.map((a) => `${RIBBONS[a.ribbon].name} ${a.level}`).join(' or ')}`}`;
        tl.appendChild(row);
      }
      if (can) c.addEventListener('click', () => wear(id));
      else c.disabled = true;
      grid.appendChild(c);
    }
    W.body.appendChild(grid);
    if (shut.length && !showShut) {
      const more = el('button', 'hx-more', `<span>${shut.length} more open as his ribbons rise</span><span>Show ▸</span>`);
      more.addEventListener('click', () => {
        showShut = true;
        draw();
      });
      W.body.appendChild(more);
    }
  };
  let showShut = false;
  draw();
}

// A tank crewman's tank.
export function vehicleWindow(ctx, s) {
  const { openWindow, save, app } = ctx;
  const W = openWindow('Tank', { sub: 'He goes into battle in it, as its driver' });
  const draw = () => {
    W.body.innerHTML = '';
    // (No tank chosen yet, or one he may not have: his army's first, and kept.)
    if (!TANKS[s.faction].some((t) => t[0] === s.tank) || !tankUnlocked(s, s.tank)) {
      s.tank = TANKS[s.faction][0][0];
      save();
    }
    for (const [id, name, note] of TANKS[s.faction]) {
      const open = tankUnlocked(s, id);
      const c = el('button', `veh-card${id === s.tank ? ' on' : ''}${open ? '' : ' locked'}`);
      c.appendChild(el('b')).textContent = name;
      c.appendChild(el('span')).textContent = note;
      if (open)
        c.addEventListener('click', () => {
          s.tank = id;
          save();
          draw();
        });
      else c.appendChild(el('em')).textContent = lockLine(s, tankRequirement(id));
      W.body.appendChild(c);
    }
    W.body.appendChild(el('div', 'lo-note', `The gunner and the other seats change with ${app.input?.key('seat1') || 'F1'} to ${app.input?.key('seat4') || 'F4'}.`));
  };
  draw();
}

export function uniformWindow(ctx, s) {
  const { openWindow, save, preview } = ctx;
  const W = openWindow('Uniform', { sub: 'The period kit of his army and class' });
  const draw = () => {
    W.body.innerHTML = '';
    const grid = el('div', 'uni-grid');
    for (let v = 0; v < variantCount(s.faction, s.cls); v++) {
      const b = el('button', v === s.variant ? 'on' : '', `Uniform ${v + 1}`);
      b.addEventListener('click', () => {
        s.variant = v;
        save();
        // (His main gun with the upgrades fitted to it, as the Heroes screen shows it.)
        preview?.show({ faction: s.faction, cls: s.cls, seed: s.seed, variant: v, primary: s.loadout[0], picks: picksOf(s, s.loadout[0]), loadout: s.loadout });
        draw();
      });
      grid.appendChild(b);
    }
    W.body.appendChild(grid);
  };
  draw();
}
