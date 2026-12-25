// His ribbons: what each opens at each level, the overview window of all of
// them, and one ribbon's twelve levels.
import { WEAPONS, weaponsFor, LOADOUT_SLOTS } from '../../weapons/defs.js';
import { BADGES, badgeTiers } from '../../game/badges.js';
import { RIBBON_XP, ribbonInfo, ribbonLevel, ribbonsFor, requirement, requirementText, tankRequirement } from '../../game/ribbons.js';
import { ribbonSvg, RIBBON_GROUPS } from '../ribbonArt.js';
import { badgeSvg } from '../badgeArt.js';
import { upgradesOf } from '../../weapons/upgrades.js';
import { ICONS } from '../icons.js';
import { el, fmt, TANKS } from './common.js';

// What a ribbon opens for this soldier, by level: guns and items, tanks,
// badge tiers, and on a gun's Specialist ribbon its upgrades (and, for
// another army's gun, leave to carry it at level 9).
export function opensWith(s, key) {
  const out = [];
  if (key.startsWith('spec:')) {
    const gun = key.slice(5);
    for (const u of upgradesOf(gun)) out.push({ level: u.level, name: u.name, kind: 'upgrade', id: u.id, gun });
    if (WEAPONS[gun]?.faction !== s.faction) out.push({ level: 9, name: `${WEAPONS[gun].name}: may carry it`, kind: 'gun', id: gun });
  } else {
    for (const slot of new Set(LOADOUT_SLOTS))
      for (const w of weaponsFor(s.faction, s.cls, slot)) {
        const r = requirement(w.id, s.cls, s.faction);
        if (r?.ribbon === key && !w.base) out.push({ level: r.level, name: w.name, kind: 'gun', id: w.id });
      }
    if (s.cls === 'tanker')
      for (const [id, name] of TANKS[s.faction]) {
        const r = tankRequirement(id);
        if (r?.ribbon === key) out.push({ level: r.level, name, kind: 'tank', id });
      }
  }
  for (const [id, b] of Object.entries(BADGES))
    for (const t of badgeTiers(s, id)) for (const a of t.alts) if (a.ribbon === key) out.push({ level: a.level, name: `${b.name} ${'I'.repeat(t.tier)}`, kind: 'badge', id, tier: t.tier });
  return out.sort((a, b) => a.level - b.level);
}
// The ribbons this soldier works on: his class's, and each gun he has used.
export const ribbonKeys = (s) => ribbonsFor(s.cls).concat(Object.keys(s.ribbons || {}).filter((k) => k.startsWith('spec:')));
// A picture of what a level opens.
function opensPicture(preview, o, w = 150, h = 56) {
  if (o.kind === 'badge') return badgeSvg(o.id, o.tier);
  if (o.kind === 'tank') return `<span class="hx-tankpic">${ICONS.tank || ''}</span>`;
  const src = o.kind === 'upgrade' ? preview?.partPicture?.(o.gun, o.id, w, Math.round(h * 1.4)) : preview?.gunPicture(o.id, w, h);
  return src ? `<img alt="" src="${src}">` : '';
}

// All his ribbons, grouped as the original's overview: each as its
// ribbon with the stars of its level and how far to the next; the one
// picked out large, with what earns it.
export function ribbonsWindow(ctx, s, pickKey = null) {
  const { openWindow } = ctx;
  const W = openWindow('Ribbons overview', { cls: 'hx-wide' });
  const keys = ribbonKeys(s);
  let k0 = pickKey && keys.includes(pickKey) ? pickKey : keys.slice().sort((a, b) => (s.ribbons?.[b] || 0) - (s.ribbons?.[a] || 0))[0];
  const draw = () => {
    W.body.innerHTML = '<div class="hx-ovb"><div class="hx-sel"></div><div class="hx-groups"></div></div>';
    const L = ribbonLevel(s.ribbons?.[k0]);
    const info = ribbonInfo(k0);
    const selBox = W.body.querySelector('.hx-sel');
    selBox.innerHTML = `<h3></h3>${ribbonSvg(k0, L.level)}<div class="bar"><i style="width:${(L.progress * 100).toFixed(1)}%"></i></div><div class="pts"></div><p></p><button>View progression</button>`;
    selBox.querySelector('h3').textContent = info.name;
    selBox.querySelector('.pts').textContent = L.next === null ? `${fmt(s.ribbons?.[k0] || 0)}: the highest level` : `Level ${L.level} · ${fmt(s.ribbons?.[k0] || 0)} / ${fmt(L.next)}`;
    selBox.querySelector('p').textContent = `${info.note}.`;
    selBox.querySelector('button').addEventListener('click', () => trackWindow(ctx, s, k0));
    const groups = W.body.querySelector('.hx-groups');
    const specs = keys.filter((k) => k.startsWith('spec:'));
    for (const g of [...RIBBON_GROUPS, { name: 'Specialist', keys: specs }]) {
      const ks = g.keys.filter((k) => keys.includes(k));
      if (!ks.length) continue;
      const box = el('div', 'hx-grp', `<h4>${g.name}</h4>`);
      const tiles = el('div', 'hx-tiles');
      for (const k of ks) {
        const l = ribbonLevel(s.ribbons?.[k]);
        const t = el('button', `hx-tile${k === k0 ? ' on' : ''}`, `${ribbonSvg(k, l.level)}<div class="bar"><i style="width:${(l.progress * 100).toFixed(0)}%"></i></div><span></span>`);
        t.querySelector('span').textContent = ribbonInfo(k).name.replace(' Specialist', '');
        t.title = `${ribbonInfo(k).name}: level ${l.level} of 12`;
        t.addEventListener('click', () => {
          k0 = k;
          draw();
        });
        tiles.appendChild(t);
      }
      box.appendChild(tiles);
      groups.appendChild(box);
    }
  };
  draw();
}

// One ribbon's twelve levels: those reached in color, a marker under each
// level that opens something, and the level picked out below with what it
// opens.
export function trackWindow(ctx, s, k, pickLevel = null) {
  const { openWindow, preview } = ctx;
  const info = ribbonInfo(k);
  const W = openWindow(info.name, { cls: 'hx-wide' });
  const pts = s.ribbons?.[k] || 0;
  const L = ribbonLevel(pts);
  const all = opensWith(s, k);
  let sel = pickLevel || Math.min(12, L.level + 1);
  const back = el('button', 'hx-empty', '‹ All ribbons');
  back.addEventListener('click', () => ribbonsWindow(ctx, s, k));
  W.foot.prepend(back);
  const draw = () => {
    W.body.innerHTML = `<p class="hx-note"></p><div class="hx-track"></div><div class="hx-detail"></div>`;
    W.body.querySelector('.hx-note').textContent = `${info.note}.`;
    const tr = W.body.querySelector('.hx-track');
    for (let n = 1; n <= 12; n++) {
      const got = n <= L.level;
      const has = all.filter((o) => o.level === n);
      const fillW = got ? 100 : n === L.level + 1 ? L.progress * 100 : 0;
      const b = el(
        'button',
        `hx-lv${n === sel ? ' on' : ''}`,
        `<span>${n}</span>${ribbonSvg(k, n, { grey: !got })}<span class="hx-line"><i style="width:${fillW.toFixed(0)}%"></i></span>${has.length ? `<span class="hx-mark${got ? ' got' : ''}">${has.length}</span>` : '<span class="hx-mark none"></span>'}`,
      );
      b.title = has.length ? has.map((o) => o.name).join(', ') : `Level ${n}`;
      b.addEventListener('click', () => {
        sel = n;
        draw();
      });
      tr.appendChild(b);
    }
    if (L.level < 12) {
      const cur = el('div', 'hx-cur', `Level ${L.level + 1}<b>${fmt(pts)} / ${fmt(L.next)}</b>`);
      cur.style.left = `${((L.level + 0.5) / 12) * 100}%`;
      tr.appendChild(cur);
    }
    const det = W.body.querySelector('.hx-detail');
    const here = all.filter((o) => o.level === sel);
    det.innerHTML = `<div>${ribbonSvg(k, sel, { grey: sel > L.level })}</div><div><h3>Level ${sel}</h3><div class="hx-dsub"></div><div class="hx-opens"></div></div>`;
    det.querySelector('.hx-dsub').textContent = sel <= L.level ? 'Reached.' : `${fmt(RIBBON_XP[sel] - pts)} points to go.${here.length ? ' Opens:' : ''}`;
    const op = det.querySelector('.hx-opens');
    for (const o of here) {
      const d = el('div', '', `${opensPicture(preview, o)}<span></span>`);
      d.querySelector('span').textContent = o.name;
      op.appendChild(d);
    }
    if (!here.length) op.appendChild(el('div', 'hx-none', 'Nothing new at this level.'));
  };
  draw();
}

export function lockLine(s, req) {
  return `Opens at ${requirementText(req)} (now level ${ribbonLevel(s.ribbons?.[req.ribbon]).level})`;
}
