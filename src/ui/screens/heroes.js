// The Heroes screen. As in the original game's Heroes screen, kept to what
// the soldier has and can use: the roster (filtered by army and class), the
// soldier with his badge, his loadout (a card for each thing he carries; one
// line to add more of a kind only while he has points to spare), what he is
// nearest to opening, and the battle. Choosing gear, the badge, the tank, the
// uniform and the ribbons open in windows (gear.js, kit.js, ribbons.js), and
// the battle in battle.js. Its own state: the roster filter, kept while the
// menus are open.
import { FACTIONS, LOADOUT_SLOTS, CLASS_POINTS, pointsOf, loadoutPoints } from '../../weapons/defs.js';
import { BADGES, BADGE_SLOTS, badgeOf } from '../../game/badges.js';
import { RIBBON_XP, ribbonInfo, ribbonLevel, carriable } from '../../game/ribbons.js';
import { ribbonSvg } from '../ribbonArt.js';
import { badgeSvg } from '../badgeArt.js';
import { upgradesOf, upgradedDef } from '../../weapons/upgrades.js';
import { picksOf } from '../../game/armory.js';
import { emblem, classIcon, rankBadge, ICONS } from '../icons.js';
import { selected, select, recruit, dismiss, rename, NAME_MAX, rankOf, rankTitle, randomName, CLASS_NAMES, CLASS_NOTES, MAX_SOLDIERS } from '../roster.js';
import { canPromote, promote } from '../../war/warStore.js';
import { el, fmt } from './common.js';
import { SLOT_LABELS, weaponStats, slotWindow } from './gear.js';
import { badgeWindow, vehicleWindow, uniformWindow } from './kit.js';
import { opensWith, ribbonKeys, ribbonsWindow, trackWindow } from './ribbons.js';
import { makeReadyBox } from './battle.js';

// Returns the function that draws the screen.
export function heroesScreen(ctx) {
  const { main, roster, save, preview, show } = ctx;
  const readyBox = makeReadyBox(ctx);
  const filter = { armies: new Set(['US', 'GE', 'SU']), cls: '' };
  function heroes() {
    const s = selected(roster);
    main.innerHTML = `
    <aside class="fe-roster hx-col"><div class="hx-filter"></div><div class="roster-list"></div></aside>
    <div class="fe-stage hx-stage"><div class="fe-nameplate"></div><div class="hx-badges"></div></div>
    <section class="hx-col hx-load"><div class="hx-head"><div class="hx-icons"></div><div class="hx-pts"></div></div><div class="hx-slots"></div></section>
    <aside class="hx-col hx-right"><div class="fe-panel hx-next"></div><div class="fe-ready"></div></aside>`;
    // Roster, filtered by army and class.
    const fl = main.querySelector('.hx-filter');
    for (const f of ['US', 'GE', 'SU']) {
      const b = el('button', filter.armies.has(f) ? 'on' : '', emblem(f));
      b.title = FACTIONS[f].army;
      b.addEventListener('click', () => {
        if (filter.armies.has(f) && filter.armies.size > 1) filter.armies.delete(f);
        else filter.armies.add(f);
        show('heroes');
      });
      fl.appendChild(b);
    }
    const sel = el('select', 'hx-select');
    sel.innerHTML = `<option value="">All soldiers</option>${Object.entries(CLASS_NAMES)
      .map(([k, n]) => `<option value="${k}"${filter.cls === k ? ' selected' : ''}>${n}</option>`)
      .join('')}`;
    sel.addEventListener('change', () => {
      filter.cls = sel.value;
      show('heroes');
    });
    fl.appendChild(sel);
    const list = main.querySelector('.roster-list');
    for (const x of roster.soldiers) {
      if (x.id !== s.id && (!filter.armies.has(x.faction) || (filter.cls && x.cls !== filter.cls))) continue;
      const r = rankOf(x.xp);
      const card = el('button', `soldier-card${x.id === s.id ? ' on' : ''}`);
      card.innerHTML = `<span class="sc-emb">${emblem(x.faction)}</span><span class="sc-text"><b></b><small></small></span><span class="sc-rank">${rankBadge(r.rank)}<i>${r.rank}</i></span><span class="sc-class" title="${CLASS_NAMES[x.cls]}">${classIcon(x.cls)}</span>`;
      card.querySelector('b').textContent = x.name;
      card.querySelector('small').textContent = `${rankTitle(x.faction, r.rank)} · ${CLASS_NAMES[x.cls]}`;
      card.addEventListener('click', () => {
        select(roster, x.id);
        save();
        show('heroes');
      });
      list.appendChild(card);
    }
    const add = el('button', 'soldier-card recruit', `<span class="sc-emb">${ICONS.plus}</span><span class="sc-text"><b>Recruit a soldier</b><small>${roster.soldiers.length} of ${MAX_SOLDIERS}</small></span>`);
    add.disabled = roster.soldiers.length >= MAX_SOLDIERS;
    add.addEventListener('click', () => recruitPanel());
    list.appendChild(add);
    // Send the chosen soldier home (asked once more first; the last one stays).
    if (roster.soldiers.length > 1) {
      const foot = el('div', 'roster-foot');
      const ask = () => {
        foot.innerHTML = '';
        const b = foot.appendChild(el('button', 'dismiss'));
        b.textContent = `Dismiss ${s.name}`;
        b.addEventListener('click', () => {
          foot.innerHTML = '<span></span><button class="yes">Dismiss</button><button class="no">Keep</button>';
          foot.querySelector('span').textContent = `Send ${s.name} home? His rank and record go with him.`;
          foot.querySelector('.yes').addEventListener('click', () => {
            dismiss(roster, s.id);
            save();
            show('heroes');
          });
          foot.querySelector('.no').addEventListener('click', ask);
        });
      };
      ask();
      main.querySelector('.fe-roster').appendChild(foot);
    }
    // The soldier in 3D, his name plate, and his two badges under him.
    const stage = main.querySelector('.fe-stage');
    if (preview) {
      // (His main gun with the upgrades fitted to it: a scope shows on it.)
      preview.show({ faction: s.faction, cls: s.cls, seed: s.seed, variant: s.variant, primary: s.loadout[0], picks: picksOf(s, s.loadout[0]), loadout: s.loadout });
      preview.frame(stage);
      if (!stage.dataset.drag) {
        preview.enableDrag(stage);
        stage.dataset.drag = '1';
      }
    }
    const r = rankOf(s.xp);
    const plate = main.querySelector('.fe-nameplate');
    plate.innerHTML = `<span class="np-rank">${rankBadge(r.rank)}</span><div class="np-text"><h2></h2><div class="np-sub"></div><div class="xp"><i style="width:${(r.progress * 100).toFixed(1)}%"></i></div><div class="np-xp"></div></div>`;
    plate.querySelector('h2').textContent = s.name;
    // Rename him: the pencil turns the name into a box; Enter keeps, Esc doesn't.
    const pen = el('button', 'np-pen', ICONS.pen);
    pen.title = 'Rename';
    pen.addEventListener('click', () => {
      const h = plate.querySelector('h2');
      const box = el('input', 'np-name');
      box.value = s.name;
      box.maxLength = NAME_MAX;
      box.spellcheck = false;
      h.replaceWith(box);
      pen.hidden = true;
      box.focus();
      box.select();
      let done = false;
      const end = (keep) => {
        if (done) return;
        done = true;
        if (keep && rename(roster, s.id, box.value)) save();
        show('heroes');
      };
      box.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') end(true);
        else if (e.key === 'Escape') end(false);
      });
      box.addEventListener('blur', () => end(true));
    });
    plate.querySelector('h2').after(pen);
    // A General (rank 18 and promoted): marked by his name; he keeps fighting.
    if (s.general) plate.querySelector('h2').insertAdjacentHTML('beforeend', '<span class="np-gen">General</span>');
    else if (canPromote(s)) {
      const pb = el('button', 'np-promote', 'Promote to General');
      pb.title = 'He can lead the war on the Generals side, and still fights';
      pb.addEventListener('click', () => {
        promote(roster, s.id);
        save();
        show('heroes');
      });
      plate.querySelector('.np-text').appendChild(pb);
    }
    plate.querySelector('.np-sub').textContent = `Rank ${r.rank} · ${rankTitle(s.faction, r.rank)} · ${CLASS_NAMES[s.cls]}`;
    plate.querySelector('.np-xp').textContent = r.next === null ? `${fmt(s.xp)} XP: the highest rank` : `${fmt(s.xp)} / ${fmt(r.next)} XP`;
    // Each like a loadout card: its label, the badge, its name.
    for (let slot = 0; slot < BADGE_SLOTS; slot++) {
      const worn = badgeOf(s, slot);
      const bd = el(
        'button',
        'hx-badge',
        `<span class="lab">Badge ${slot + 1}</span>${worn ? badgeSvg(worn.id, worn.tier) : shield('<path d="M27 22v18M18 31h18" stroke="rgba(255,255,255,0.45)" stroke-width="3"/>')}<b></b>`,
      );
      bd.querySelector('b').textContent = worn ? `${BADGES[worn.id].name} ${'I'.repeat(worn.tier)}` : 'Choose one';
      bd.title = worn ? BADGES[worn.id].does : 'Choose a combat badge';
      bd.addEventListener('click', () => badgeWindow(ctx, s, slot));
      main.querySelector('.hx-badges').appendChild(bd);
    }
    loadoutColumn(s);
    nextUp(s, main.querySelector('.hx-next'));
    readyBox(main.querySelector('.fe-ready'), s);
  }

  const shield = (inner) =>
    `<svg viewBox="0 0 54 62" aria-hidden="true"><path d="M27 2 L51 10 V30 C51 45 40 55 27 60 C14 55 3 45 3 30 V10 Z" fill="rgba(255,255,255,0.05)" stroke="rgba(255,255,255,0.4)" stroke-width="2"/>${inner}</svg>`;

  // His loadout: buttons for his tank, badge and uniform, his equipment
  // points as dots, a card for each thing he carries.
  function loadoutColumn(s) {
    const icons = main.querySelector('.hx-icons');
    const tabs = [
      [ICONS.rifle || '', 'Weapons', null],
      ...(s.cls === 'tanker' ? [[ICONS.tank || '', 'Tank', () => vehicleWindow(ctx, s)]] : []),
      [ICONS.shield || '', 'Badges', () => badgeWindow(ctx, s, 0)],
      [ICONS.shirt || '', 'Uniform', () => uniformWindow(ctx, s)],
    ];
    for (const [icon, label, open] of tabs) {
      const b = el('button', open ? '' : 'on', icon);
      b.title = label;
      if (open) b.addEventListener('click', open);
      icons.appendChild(b);
    }
    const budget = CLASS_POINTS[s.cls];
    const used = loadoutPoints(s.loadout);
    const pts = main.querySelector('.hx-pts');
    pts.title = `${used} of ${budget} equipment points`;
    for (let k = 0; k < budget; k++) pts.appendChild(el('i', k < used ? 'on' : ''));
    const slots = main.querySelector('.hx-slots');
    const room = budget - used;
    const shown = new Set();
    s.loadout.forEach((id, i) => {
      const kind = LOADOUT_SLOTS[i];
      if (!id) {
        // One line to add a thing of a kind, while he has points for it.
        if (room < 1 || shown.has(kind) || !carriable(s, kind).length) return;
        shown.add(kind);
        const b = el('button', 'hx-slot empty', `<span>+ ${SLOT_LABELS[i]}</span><span class="left">${room} point${room > 1 ? 's' : ''} left</span>`);
        b.addEventListener('click', () => slotWindow(ctx, s, i));
        slots.appendChild(b);
        return;
      }
      const w = upgradedDef(id, picksOf(s, id));
      const pic = preview?.gunPicture(id, 240, 70, picksOf(s, id)) || '';
      const n = Object.keys(picksOf(s, id)).length;
      const ups = upgradesOf(id).length ? `<span class="mods" title="${n} of 5 upgrade slots fitted">${[0, 1, 2, 3, 4].map((k) => `<i class="${k < n ? 'on' : ''}"></i>`).join('')}</span>` : '';
      const b = el('button', `hx-slot${i === 0 ? ' main' : ''}`, `<span class="lab">${SLOT_LABELS[i]}</span><span class="pt">${pointsOf(id)} pt</span>${pic ? `<img alt="" src="${pic}">` : ''}<b></b>${ups}`);
      b.querySelector('b').textContent = w.name;
      b.title = weaponStats(w);
      b.addEventListener('click', () => slotWindow(ctx, s, i));
      slots.appendChild(b);
    });
  }

  // The three things he is nearest to opening, and the way to his ribbons.
  function nextUp(s, box) {
    box.innerHTML = '<h3>Next up</h3>';
    const all = [];
    for (const k of ribbonKeys(s)) {
      const pts = s.ribbons?.[k] || 0;
      const L = ribbonLevel(pts);
      for (const o of opensWith(s, k)) if (o.level > L.level) all.push({ ...o, k, need: RIBBON_XP[o.level] - pts, done: (pts - RIBBON_XP[L.level]) / (RIBBON_XP[o.level] - RIBBON_XP[L.level]) });
    }
    all.sort((a, b) => a.need - b.need);
    for (const o of all.slice(0, 3)) {
      const row = el('button', 'hx-nx', `${ribbonSvg(o.k, o.level, { grey: false })}<span><b></b><small></small><i><em style="width:${Math.max(4, o.done * 100).toFixed(0)}%"></em></i></span>`);
      row.querySelector('b').textContent = o.name;
      row.querySelector('small').textContent = `${ribbonInfo(o.k).name} ${o.level} · ${fmt(o.need)} points to go`;
      row.addEventListener('click', () => trackWindow(ctx, s, o.k, o.level));
      box.appendChild(row);
    }
    const top = ribbonKeys(s).sort((a, b) => (s.ribbons?.[b] || 0) - (s.ribbons?.[a] || 0))[0];
    const b = el('button', 'hx-ribbons', `${ribbonSvg(top, ribbonLevel(s.ribbons?.[top]).level)}<span>Ribbons</span>`);
    b.addEventListener('click', () => ribbonsWindow(ctx, s));
    box.appendChild(b);
  }

  function recruitPanel() {
    const pick = { faction: selected(roster).faction, cls: 'infantry' };
    let name = randomName(pick.faction);
    const panel = el('div', 'fe-modal');
    const draw = () => {
      panel.innerHTML = `<div class="fe-panel modal-box"><h3>Recruit a soldier</h3>
      <label>Army</label><div class="choice-row armies"></div>
      <label>Class</label><div class="choice-row classes"></div><div class="note cls-note"></div>
      <label for="recruit-name">Name</label><div class="name-row"><input id="recruit-name" maxlength="40"><button class="reroll" title="Another name">${ICONS.turn}</button></div>
      <div class="modal-actions"><button class="cancel">Cancel</button><button class="ok">Recruit</button></div></div>`;
      const armies = panel.querySelector('.armies');
      for (const f of ['US', 'GE', 'SU']) {
        const b = el('button', f === pick.faction ? 'on' : '', `${emblem(f)}<span>${FACTIONS[f].army}</span>`);
        b.addEventListener('click', () => {
          if (pick.faction !== f) name = randomName(f);
          pick.faction = f;
          draw();
        });
        armies.appendChild(b);
      }
      const classes = panel.querySelector('.classes');
      for (const c of Object.keys(CLASS_NAMES)) {
        const b = el('button', c === pick.cls ? 'on' : '', `${classIcon(c)}<span>${CLASS_NAMES[c]}</span>`);
        b.addEventListener('click', () => {
          pick.cls = c;
          draw();
        });
        classes.appendChild(b);
      }
      panel.querySelector('.cls-note').textContent = CLASS_NOTES[pick.cls];
      const inp = panel.querySelector('input');
      inp.value = name;
      inp.addEventListener('input', () => (name = inp.value));
      panel.querySelector('.reroll').addEventListener('click', () => {
        name = randomName(pick.faction);
        inp.value = name;
      });
      panel.querySelector('.cancel').addEventListener('click', () => panel.remove());
      panel.querySelector('.ok').addEventListener('click', () => {
        recruit(roster, { ...pick, name: name.trim() || randomName(pick.faction) });
        save();
        panel.remove();
        show('heroes');
      });
    };
    draw();
    main.appendChild(panel);
  }

  return heroes;
}
