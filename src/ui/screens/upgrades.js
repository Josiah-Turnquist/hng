// The upgrade window for a gun (opened from its card in the gear window).
import { WEAPONS } from '../../weapons/defs.js';
import { ribbonInfo, ribbonLevel } from '../../game/ribbons.js';
import { UPGRADE_SLOTS, SLOT_NAMES, AMMO_TYPES, GUN_UPGRADES, upgradesOf, upgradedDef, upgradeOpen, specialistKey, punch, paceOf, SCOPE_FAMILIES } from '../../weapons/upgrades.js';
import { ownsUpgrade, canBuyUpgrade, buyUpgrade, picksOf, fit } from '../../game/armory.js';
import { ICONS } from '../icons.js';
import { tooSoon } from '../confirmClick.js';
import { el, fmt } from './common.js';

// The bars of the customization screen: each a score where the gun as
// issued is 1 and higher is better. They show what is felt in battle: how
// hard a hit lands near and far (the round, the parts and the bullet's
// speed together), and the rate of fire only where the gun sets it.
const kickOf = (d) => d.recoil?.rise ?? 1;
const hipOf = (d) => d.hipError * (d.hipStance?.stand ?? 1);
const METRICS = [
  ['Damage', (d, b) => punch(d, b, 20)],
  ['Range', (d, b) => punch(d, b, 200)],
  ['Bullet speed', (d, b) => d.mv / b.mv],
  ['Accuracy', (d, b) => b.accuracy / d.accuracy],
  ['Fire rate', (d, b) => paceOf(d, b)],
  ['Control', (d, b) => kickOf(b) / kickOf(d)],
  ['Recovery', (d) => d.recoilSettle ?? 1],
  ['Hip fire', (d, b) => hipOf(b) / hipOf(d)],
];

// One line on what an upgrade does to the gun as issued, from its biggest
// changes: [how much better (worse below zero), said when better, when worse].
function summary(gun, u) {
  const b = WEAPONS[gun];
  const d = upgradedDef(gun, { [u.slot]: u.id });
  const near = punch(d, b, 20);
  const facts = [
    [near - 1, 'hits harder', 'hits softer'],
    [punch(d, b, 200) / near - 1, 'keeps its punch further out', 'loses its punch sooner'],
    [d.mv / b.mv - 1, 'faster, flatter bullet', 'slower bullet'],
    [b.accuracy / d.accuracy - 1, 'more accurate', 'less accurate'],
    [paceOf(d, b) - 1, 'quicker between shots', 'slower between shots'],
    [kickOf(b) / kickOf(d) - 1, 'kicks less', 'kicks more'],
    [(d.recoilSettle ?? 1) - 1, 'back on aim sooner', 'slower back on aim'],
    [hipOf(b) / hipOf(d) - 1, 'steadier from the hip', 'wilder from the hip'],
  ];
  const out = facts
    .filter(([v]) => Math.abs(v) >= 0.02)
    .sort((x, y) => Math.abs(y[0]) - Math.abs(x[0]))
    .slice(0, 3)
    .map(([v, up, down]) => (v > 0 ? up : down));
  if (u.family) return `${SCOPE_FAMILIES[u.family].name} telescopic sight, ${u.name.match(/\((.*)\)/)?.[1] || 'its own'} reticle.`;
  if (!out.length) return 'Little change.';
  const t = out.join(', ');
  return `${t[0].toUpperCase()}${t.slice(1)}.`;
}

// The shop for a gun's upgrades, as in the original game, in a window over
// the screen: the gun's five upgrade slots down the side, the parts for
// the chosen slot as pictures, and the one picked out in detail: what it
// does to the gun, as bars against what is fitted now, and its price or
// the level that opens it.
export function customize(ctx, s, gun) {
  const { openWindow, roster, save, preview, topBar } = ctx;
  const def = WEAPONS[gun];
  const entry = GUN_UPGRADES[gun] || GUN_UPGRADES[def.base];
  const w = openWindow(def.name, { cls: 'hx-shop' });
  w.foot.querySelector('.ok').textContent = 'Done';
  const ov = w.body;
  ov.classList.add('cust');
  let slot = UPGRADE_SLOTS.find((k) => upgradesOf(gun).some((u) => u.slot === k)) || 'ammo';
  let chosen; // the part picked out: an upgrade id, or null for the gun's own
  let asking = false; // waiting for the second click to buy
  let askedAt = 0; // when it started waiting
  const gunPic = preview?.gunPicture(gun, 360, 120) || '';
  const pic = (id, w, h) => (id ? preview?.partPicture?.(gun, id, w, h) : '') || '';
  const standard = (k) => (k === 'ammo' ? AMMO_TYPES[entry?.ammo]?.name || 'Service round' : k === 'sight' ? (def.scope ? def.scope.name : 'Iron sights') : 'Standard');
  const short = (u) => (u ? u.name.replace(/\s*\(.*\)$/, '') : '');
  const sub = (u) => (u?.family ? u.name.match(/\((.*)\)/)?.[1] || '' : u?.cartridge || '');

  const draw = () => {
    const picks = picksOf(s, gun);
    // The gun as fitted now, at the top; and in his hands behind, when it is his main gun.
    const fittedPic = preview?.gunPicture(gun, 360, 120, picks) || gunPic;
    if (preview && gun === s.loadout[0]) preview.show({ faction: s.faction, cls: s.cls, seed: s.seed, variant: s.variant, primary: gun, picks, loadout: s.loadout });
    const list = upgradesOf(gun)
      .filter((u) => u.slot === slot)
      .sort((a, b) => a.level - b.level || a.credits - b.credits);
    if (chosen === undefined || (chosen && !list.some((u) => u.id === chosen))) chosen = picks[slot] || null;
    const key = specialistKey(gun);
    const lv = key ? ribbonLevel(s.ribbons?.[key]).level : null;
    ov.innerHTML = `<div class="cust-head"><span class="cust-gun">${fittedPic ? `<img alt="" src="${fittedPic}">` : ''}</span></div>
      <div class="cust-body"><nav class="cust-slots"></nav><div class="cust-grid"></div><aside class="cust-detail"></aside></div>`;
    w.box.querySelector('.hx-sub').textContent = key ? `${ribbonInfo(key).name} · level ${lv} of 12` : 'All upgrades open';
    // The five slots, each with what is fitted.
    const nav = ov.querySelector('.cust-slots');
    for (const k of UPGRADE_SLOTS) {
      const n = upgradesOf(gun).filter((u) => u.slot === k).length;
      const fitted = picks[k] ? upgradesOf(gun).find((u) => u.id === picks[k]) : null;
      const b = el('button', `cs-slot${k === slot ? ' on' : ''}${n ? '' : ' none'}`);
      const p = pic(picks[k], 96, 66);
      b.innerHTML = `<span class="cs-pic">${p ? `<img alt="" src="${p}">` : ICONS.wrench}</span><span class="cs-text"><b></b><small></small></span>`;
      b.querySelector('b').textContent = SLOT_NAMES[k];
      b.querySelector('small').textContent = n ? (fitted ? short(fitted) : standard(k)) : 'No upgrades';
      if (n)
        b.addEventListener('click', () => {
          slot = k;
          chosen = undefined;
          asking = false;
          draw();
        });
      else b.disabled = true;
      nav.appendChild(b);
    }
    // The parts for this slot.
    const grid = ov.querySelector('.cust-grid');
    const tile = (u) => {
      const id = u?.id || null;
      const have = !u || ownsUpgrade(s, gun, id);
      const open = !u || upgradeOpen(s, gun, id);
      const fitted = (picks[slot] || null) === id;
      const t = el('button', `ctile${id === chosen ? ' sel' : ''}${fitted ? ' fitted' : ''}${open ? '' : ' locked'}`);
      const p = u ? pic(id, 160, 110) : slot === 'ammo' ? pic(entry?.ammo, 160, 110) : gunPic;
      t.innerHTML = `<span class="ct-pic">${p ? `<img alt="" src="${p}">` : ''}</span><b></b><span class="ct-sub"></span><span class="ct-tag"></span>`;
      t.querySelector('b').textContent = u ? short(u) : standard(slot);
      t.querySelector('.ct-sub').textContent = u ? sub(u) : 'As issued';
      t.querySelector('.ct-tag').innerHTML = fitted ? '✓ Fitted' : have ? 'Owned' : !open ? `Level ${u.level}` : `${ICONS.coin}${fmt(u.credits)}`;
      t.addEventListener('click', () => {
        chosen = id;
        asking = false;
        draw();
      });
      return t;
    };
    grid.appendChild(tile(null));
    for (const u of list) grid.appendChild(tile(u));
    detail(ov.querySelector('.cust-detail'), picks, list.find((u) => u.id === chosen) || null);
  };

  // The part picked out: picture, one line on what it does, bars against
  // what is fitted now, and the button to buy or fit it.
  const detail = (box, picks, u) => {
    const id = u?.id || null;
    const now = upgradedDef(gun, picks);
    const next = upgradedDef(gun, { ...picks, [slot]: id || undefined });
    const p = u ? pic(id, 320, 200) : slot === 'ammo' ? pic(entry?.ammo, 320, 200) || gunPic : gunPic;
    box.innerHTML = `<div class="cd-pic">${p ? `<img alt="" src="${p}">` : ''}</div><h3></h3><div class="cd-sub"></div><p class="cd-line"></p><div class="cd-bars"></div><button class="cd-act"></button>`;
    box.querySelector('h3').textContent = u ? short(u) : standard(slot);
    box.querySelector('.cd-sub').textContent = u ? [SLOT_NAMES[slot], sub(u)].filter(Boolean).join(' · ') : `${SLOT_NAMES[slot]} · as issued`;
    box.querySelector('.cd-line').textContent = u ? summary(gun, u) : 'The gun as it left the factory.';
    const bars = box.querySelector('.cd-bars');
    for (const [label, val] of METRICS) {
      const a = val(now, def),
        b = val(next, def);
      const row = el('div', 'cd-bar');
      // The part both share, then what this one adds (green) or takes away (red).
      const pos = (x) => Math.max(2, Math.min(100, x * 50));
      const lo = pos(Math.min(a, b)),
        hi = pos(Math.max(a, b));
      const diff = Math.round((b / a - 1) * 100);
      row.innerHTML = `<span class="cb-l"></span><span class="cb-track"><i class="cb-now" style="width:${lo.toFixed(1)}%"></i><i class="cb-diff ${b > a ? 'up' : 'down'}" style="left:${lo.toFixed(1)}%;width:${(hi - lo).toFixed(1)}%"></i></span><span class="cb-v">${diff ? `${diff > 0 ? '+' : ''}${diff}%` : ''}</span>`;
      row.querySelector('.cb-l').textContent = label;
      if (diff) row.classList.add(diff > 0 ? 'good' : 'bad');
      bars.appendChild(row);
    }
    if (next.scope && !now.scope) box.querySelector('.cd-line').textContent += ` ${next.scope.mag}x, ranges from ${next.sight.ranges[0]} to ${next.sight.ranges.at(-1)} ${next.sight.unit}.`;
    const act = box.querySelector('.cd-act');
    const have = !u || ownsUpgrade(s, gun, id);
    const fitted = (picks[slot] || null) === id;
    if (fitted) {
      act.textContent = 'Fitted';
      act.disabled = true;
    } else if (have) {
      act.textContent = 'Fit';
      act.addEventListener('click', () => {
        fit(s, gun, slot, id);
        save();
        draw();
      });
    } else if (!upgradeOpen(s, gun, id)) {
      act.textContent = `Opens at Specialist level ${u.level}`;
      act.disabled = true;
    } else {
      const can = canBuyUpgrade(roster, s, gun, id);
      act.innerHTML = can.ok ? (asking ? `Buy for ${fmt(u.credits)}? Click again` : `${ICONS.coin} Buy · ${fmt(u.credits)}`) : `${ICONS.coin} ${fmt(u.credits)} · ${fmt(u.credits - (roster.credits || 0))} short`;
      act.classList.add('buy');
      if (!can.ok) act.disabled = true;
      else
        act.addEventListener('click', (e) => {
          if (!asking) {
            asking = true;
            askedAt = performance.now();
            draw();
            return;
          }
          if (tooSoon(e, askedAt)) return;
          asking = false;
          buyUpgrade(roster, s, gun, id);
          fit(s, gun, slot, id);
          save();
          topBar();
          draw();
        });
    }
  };
  draw();
}
