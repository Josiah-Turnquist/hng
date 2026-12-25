// The Generals screen: the war. As in the original's strategy game: the war
// map of Europe, the player's assault teams bought with warfunds and set down
// within his command points, sent along the supply lines; battles where they
// meet the enemy, joined by a hero or settled on their own. The other two
// armies have computer generals. The war runs while this screen is open.
// Signed in on the game server it is the shared war: everyone sees it,
// its generals (chosen on the admin page) give orders to the server, and
// the computer leads an army nobody does.
import { FACTIONS } from '../../weapons/defs.js';
import { BattleMap } from '../battleMap.js';
import { emblem, ICONS } from '../icons.js';
import { selected, select, rankOf } from '../roster.js';
import { WarMapView, ARMY_COLORS } from '../warMapView.js';
import { MAP, KIND_NAMES } from '../../war/warMap.js';
import { TEAM_LEVELS, WAR_BONUS } from '../../war/warMapData.js';
import {
  newWar,
  nextWar,
  tick,
  drift,
  buy as buyTeam,
  deploy,
  deployProblem,
  order,
  withdraw,
  upgrade,
  upgradeProblem,
  upgradesFor,
  capitalsOf,
  ownerOf,
  teamOf,
  battleOf,
  teamsAt,
  cpUsed,
  teamLevel,
  fullness,
  refillCost,
  supplied,
  canFly,
  clock,
  TEAMS,
  BUYABLE,
  ARMIES,
  RESOURCE_NAMES,
  WAR_SPEED,
  CAPITALS_TO_WIN,
} from '../../war/war.js';
import { saveWar, commandPoints, generalRank, hireGeneral, mayLead, GENERAL_RANK, HIRE_PRICE } from '../../war/warStore.js';
import { el, esc, fmt } from './common.js';

export function generals(ctx) {
  const { main, roster, lobby, shared, warNow, show, go, openWindow } = ctx;
  if (!shared && !mayLead(roster)) return lockedScreen(ctx);
  let war = warNow();
  if (shared && !war) return waitForWar(ctx);
  if (!war) return newWarScreen(ctx);
  // The army shown: the one he leads, or his soldier's.
  const leading = shared ? lobby.general : war.army;
  const army = leading || selected(roster).faction;
  const leads = () => !shared || lobby.general === army;
  if (!shared) {
    for (const b of war.battles) b.hero = null;
    war.cpLimit[army] = commandPoints(generalRank(roster, army));
  }
  // (Shared: each new copy of the war from the server is shown as it comes.)
  const offWar = shared
    ? lobby.onWar(() => {
        if (lobby.general !== leading) return show('generals');
        war = lobby.war;
        mapView.setWar(war);
        uiT = 1;
      })
    : null;
  // An order: to the server (shared), or made here. done: what to say if it worked.
  const orderIt = (o, local, done) => {
    if (!shared) {
      if (local()) {
        if (done) flash(done);
        saveWar(war);
      }
      return refresh(true);
    }
    lobby.warOrder(o).then((r) => {
      flash(r.ok ? done || 'Done' : r.why || 'That did not work');
      if (r.ok && r.team) sel = { team: r.team };
      refresh(true);
    });
  };
  main.innerHTML = `
    <aside class="fe-panel wr-side wr-army"></aside>
    <div class="wr-mapbox"><canvas class="wr-map"></canvas><div class="wr-top"></div><div class="wr-hint" hidden></div>
      <div class="wr-zoom"><button data-z="1.4" title="Zoom in">+</button><button data-z="0.71" title="Zoom out">&minus;</button><button data-z="fit" title="All of Europe">${ICONS.screen}</button></div>
      <div class="wr-over" hidden></div></div>
    <aside class="fe-panel wr-side wr-detail"></aside>`;
  const armyBox = main.querySelector('.wr-army');
  const detail = main.querySelector('.wr-detail');
  const top = main.querySelector('.wr-top');
  const hint = main.querySelector('.wr-hint');
  const overBox = main.querySelector('.wr-over');
  let paused = false;
  let sel = null;
  let saveT = 0,
    uiT = 1;
  const mine = (t) => t && t.army === army;
  const pick = (p) => {
    const t = sel?.team ? teamOf(war, sel.team) : null;
    // A team of his selected and a point tapped: send it there.
    if (p?.point != null && mine(t) && leads() && t.at !== null && !t.battle) {
      if (shared) return orderIt({ act: 'move', id: t.id, point: p.point }, null, `${TEAMS[t.type].name}: on the way to ${MAP.name(p.point)}`);
      if (order(war, t.id, p.point)) {
        flash(`${TEAMS[t.type].name}: ${t.air ? 'flying' : 'on the way'} to ${MAP.name(p.point)}`);
        return refresh(true);
      }
      return flash(`${TEAMS[t.type].name} can't get to ${MAP.name(p.point)}`);
    }
    sel = p;
    mapView.selected = sel;
    refresh(true);
  };
  const canvas = main.querySelector('.wr-map');
  const mapView = new WarMapView(canvas, {
    army,
    onPick: pick,
    onFrame: (dt) => {
      // (Shared: the server runs the war; here the teams only move on
      // smoothly between its copies.)
      if (shared) {
        if (!war.over) drift(war, dt * (war.speed || 1));
        uiT += dt;
        if (uiT > 0.4) refresh();
        return;
      }
      if (!paused && !war.over) tick(war, dt * WAR_SPEED);
      saveT += dt;
      uiT += dt;
      if (saveT > 3) {
        saveT = 0;
        saveWar(war);
      }
      if (uiT > 0.4) refresh();
    },
  });
  mapView.setWar(war);
  // Start over his own land.
  const home = capitalsOf(war, army);
  if (home.length) {
    mapView.view.x = home.reduce((n, p) => n + MAP.x[p], 0) / home.length;
    mapView.view.y = home.reduce((n, p) => n + MAP.y[p], 0) / home.length;
    mapView.view.s = Math.max(mapView.view.s, 0.09);
  }
  const onResize = () => mapView.resize();
  window.addEventListener('resize', onResize);
  ctx.view = {
    close() {
      mapView.stop();
      offWar?.();
      if (!shared) saveWar(war);
      window.removeEventListener('resize', onResize);
      main.removeEventListener('click', onAct);
      main.removeEventListener('pointerdown', press, true);
      window.removeEventListener('pointerup', release, true);
    },
  };
  main.querySelector('.wr-zoom').addEventListener('click', (e) => {
    const z = e.target.closest('button')?.dataset.z;
    if (z === 'fit') mapView.fit();
    else if (z) mapView.zoom(Number(z));
  });
  let flashT = 0;
  function flash(text) {
    hint.hidden = false;
    hint.textContent = text;
    hint.classList.add('flash');
    flashT = performance.now();
  }

  // The panels, rebuilt only when what they show has changed (so a button
  // is never pulled from under the pointer).
  const last = { army: '', detail: '', top: '' };
  // Not while a press is under way, so the click lands on what was pressed.
  let pressing = false;
  const press = () => (pressing = true);
  const release = () => setTimeout(() => (pressing = false), 0);
  main.addEventListener('pointerdown', press, true);
  window.addEventListener('pointerup', release, true);
  function refresh(now = false) {
    if (!now && (uiT < 0.4 || pressing)) return;
    uiT = 0;
    const put = (box, key, html) => {
      if (last[key] === html) return;
      last[key] = html;
      box.innerHTML = html;
    };
    put(top, 'top', topHtml());
    put(armyBox, 'army', armyHtml());
    put(detail, 'detail', detailHtml());
    const t = sel?.team ? teamOf(war, sel.team) : null;
    if (performance.now() - flashT > 2600) {
      hint.classList.remove('flash');
      hint.hidden = !(mine(t) && leads() && t.at !== null && !t.battle);
      if (!hint.hidden) hint.textContent = `Tap a point to send ${TEAMS[t.type].name} there${canFly(war, t) ? ` · it can fly up to ${Math.round((TEAMS[t.type].airRange * KM) / 10) * 10} km from here` : ''}`;
    }
    overBox.hidden = !war.over;
    if (war.over && shared) {
      const mins = Math.max(1, Math.ceil((war.nextIn || 0) / 60));
      const html = `<div class="wr-overbox"><span>War ${war.number} is over</span><h2>The ${FACTIONS[war.over.winner].army} wins</h2><p>The next war begins in about ${mins} minute${mins > 1 ? 's' : ''}.</p></div>`;
      if (overBox.innerHTML !== html) overBox.innerHTML = html;
    } else if (war.over && !overBox.dataset.done) {
      overBox.dataset.done = '1';
      const won = war.over.winner === army;
      overBox.innerHTML = `<div class="wr-overbox"><span>War ${war.number} is over</span><h2></h2><p></p><button class="ready-btn" data-act="next">Start war ${war.number + 1}</button></div>`;
      overBox.querySelector('h2').textContent = won ? `The ${FACTIONS[army].army} wins` : `The ${FACTIONS[war.over.winner].army} wins`;
      overBox.querySelector('p').textContent = won
        ? `Fifteen capitals held. Your general keeps his warfunds and teams, with ${WAR_BONUS.warfunds} warfunds for each team in the field.`
        : 'Your general keeps his warfunds and teams for the next war.';
    }
  }

  function topHtml() {
    const score = ARMIES.map(
      (a) => `<span class="wr-sc${a === army ? ' me' : ''}" title="${FACTIONS[a].army}: capitals held of ${CAPITALS_TO_WIN} to win">${emblem(a)}<b>${capitalsOf(war, a).length}</b><i>/${CAPITALS_TO_WIN}</i></span>`,
    ).join('');
    const pause = shared ? '' : `<button data-act="pause" title="${paused ? 'Let the war run' : 'Hold the war'}">${paused ? '&#9654;' : '&#10073;&#10073;'}</button>`;
    return `<div class="wr-clock"><b>War ${war.number}</b><span>${clock(war.t)}</span>${pause}</div><div class="wr-score">${score}</div>`;
  }

  function armyHtml() {
    const teams = war.teams.filter((t) => t.army === army);
    const used = cpUsed(war, army);
    const rows = teams
      .map((t) => {
        const on = sel?.team === t.id ? ' on' : '';
        const full = t.at === null ? 0 : fullness(t);
        return `<button class="wr-team${on}${t.at === null ? ' reserve' : ''}${t.battle ? ' fight' : ''}" data-act="team" data-id="${t.id}">${teamSign(t)}<span class="t"><b>${esc(TEAMS[t.type].name)}</b><small>${esc(whereText(t))}</small></span>${t.at === null ? '' : `<span class="str" title="Strength: how much of its men and machines it has">${(full * 100).toFixed(0)}%</span>`}<span class="lv" title="Team level">${teamLevel(t)}</span></button>`;
      })
      .join('');
    const gen = roster.soldiers.filter((x) => x.faction === army && x.general).sort((a, b) => b.xp - a.xp)[0];
    const names = war.leaders?.[army] || [];
    const by = !shared
      ? gen
        ? `Led by General ${esc(gen.name)}`
        : 'You are its general'
      : leads()
        ? `You are its general${names.length > 1 ? `, with ${names.length - 1} more` : ''}`
        : war.humans?.includes(army)
          ? `Led by General ${names.map(esc).join(', General ')}`
          : 'Led by the computer';
    return `<div class="wr-head">${emblem(army)}<div><b>${FACTIONS[army].army}</b><small>${by}</small></div></div>
      <div class="wr-stats"><div title="Warfunds buy and refill assault teams"><span>Warfunds</span><b>${fmt(war.funds[army])}</b></div><div title="Command points: room for teams in the field. More as your soldiers of this army rise in rank (12, 15, 18 to 22)."><span>Command points</span><b>${used} / ${war.cpLimit[army]}</b></div></div>
      <h3>Assault teams</h3><div class="wr-teams">${rows || '<div class="lo-note">No teams yet.</div>'}</div>
      ${leads() ? '<button class="wr-add" data-act="buy">+ Assault team</button>' : '<div class="lo-note">You are watching the war: everyone sees the same one. Generals give the orders; for now the game\'s admins choose them. Your soldiers fight its battles from the Heroes screen.</div>'}`;
  }

  function detailHtml() {
    const t = sel?.team ? teamOf(war, sel.team) : null;
    if (t) return teamHtml(t);
    if (sel?.point != null) return pointHtml(sel.point);
    const mineB = war.battles.filter((b) => b.att === army || b.def === army);
    const battles = mineB.map((b) => battleRow(b)).join('');
    const news = war.log
      .slice(0, 14)
      .map((l) => `<div class="wr-news${l.army ? ` a-${l.army}` : ''}"><time>${clock(l.t).replace('Day ', 'D')}</time><span>${esc(l.text)}</span></div>`)
      .join('');
    return `<h3>${leads() ? 'Your battles' : `Battles of the ${FACTIONS[army].army}`}</h3>${battles || '<div class="lo-note">None now. Battles start where your teams meet the enemy, or the enemy comes for your capitals.</div>'}
      <h3 class="wr-gap">War news</h3><div class="wr-newslist">${news}</div>`;
  }

  function battleRow(b) {
    const att = b.att === army;
    const foe = att ? b.def : b.att;
    const left = Math.max(0, Math.ceil((b.ends - war.t) / 60));
    const hero = heroFor();
    const n = war.fights?.[b.id];
    const when = shared ? (n ? `${n} player${n > 1 ? 's' : ''} fighting now` : b.hero ? 'Being fought now' : `${Math.max(0, Math.ceil((b.ends - war.t) / 60 / (war.speed || 1)))} min to join`) : `${left} min left`;
    return `<div class="wr-battle"><div class="k">${b.garrison ? 'Capital assault' : 'Assault'} · ${when}</div><b>${esc(MAP.name(b.point))}</b><small>${att ? 'Attacking' : 'Defending'} against the ${FACTIONS[foe].army}</small>
      <div class="wr-bbtn"><button data-act="join" data-id="${b.id}" ${hero ? '' : 'disabled'}>${hero ? `Fight as ${esc(hero.name)}` : 'No soldier in this army'}</button><button data-act="look" data-point="${b.point}">Show</button></div></div>`;
  }

  function teamHtml(t) {
    const d = TEAMS[t.type];
    const lv = teamLevel(t);
    const next = TEAM_LEVELS[lv];
    const prev = lv ? TEAM_LEVELS[lv - 1] : 0;
    let h = `<div class="det-kind">${t.army === army ? 'Your assault team' : FACTIONS[t.army].army} · Level ${lv}</div><h2>${esc(d.name)}</h2><div class="wr-where">${esc(whereText(t))}</div>`;
    if (t.army !== army) {
      return `${h}<div class="lo-note">About ${fmt(Object.entries(t.men).reduce((n, [r, c]) => n + (r in RESOURCE_NAMES ? c : 0), 0))} men and machines, morale ${Math.round(t.morale)}.</div>`;
    }
    const made = Object.entries(d.made)
      .map(([r, n]) => {
        const have = t.at === null ? t.men[r] || 0 : Math.min(n, t.men[r] || 0);
        return `<div class="wr-res"><span>${RESOURCE_NAMES[r]}</span><b>${have} / ${n}</b><i><u style="width:${((have / n) * 100).toFixed(0)}%"></u></i></div>`;
      })
      .join('');
    h += `<div class="wr-resl">${made}<div class="wr-res"><span>Morale</span><b>${Math.round(t.morale)}</b><i><u class="m" style="width:${t.morale.toFixed(0)}%"></u></i></div>
      <div class="wr-res"><span>Team XP</span><b>${fmt(t.xp)}${next ? ` / ${fmt(next)}` : ''}</b><i><u class="x" style="width:${next ? (((t.xp - prev) / (next - prev)) * 100).toFixed(0) : 100}%"></u></i></div></div>`;
    const pace = d.speed / TEAMS.guard.speed;
    h += `<div class="wr-facts">${d.cp} command point${d.cp > 1 ? 's' : ''} · ${pace === 1 ? "marches at a Guard's pace" : `${pace.toFixed(1)} times a Guard's pace`}${d.airSpeed ? ', far faster in the air' : ''} · earns ${d.joinFunds ? `${fmt(d.joinFunds)} warfunds a battle and ` : ''}${fmt(d.winFunds)} for a win</div>`;
    if (!leads()) return h;
    if (t.at === null) {
      const caps = capitalsOf(war, army);
      const why = deployProblem(war, t, null);
      h += `<h3 class="wr-gap">Set it down at</h3>${why ? `<div class="lo-note warn">${esc(why)}</div>` : `<div class="lo-note">Costs ${fmt(refillCost(t))} warfunds to bring it to full strength.</div>`}
        <div class="wr-caps">${caps.map((p) => `<button data-act="deploy" data-point="${p}" ${why ? 'disabled' : ''}>${esc(MAP.name(p))}</button>`).join('')}</div>`;
    } else if (!t.battle) {
      h += `<div class="wr-acts">${t.path.length || t.hold > 0 ? '<button data-act="stop">Stop here</button>' : ''}<button data-act="withdraw" ${supplied(war, army)[t.at] ? '' : 'disabled title="Only from your own land joined to a capital"'}>Back to reserve</button></div>`;
    } else {
      const b = battleOf(war, t.battle);
      if (b) h += battleRow(b);
    }
    const ups = upgradesFor(t);
    if (ups.length) {
      h += `<h3 class="wr-gap">Upgrade</h3>${ups
        .map((u) => {
          const why = upgradeProblem(war, t, u.id);
          return `<button class="wr-up" data-act="upgrade" data-type="${u.id}" ${why ? 'disabled' : ''}><b>${esc(u.name)}</b><span>${fmt(u.price)} warfunds</span><small>${esc(why || madeText(u))}</small></button>`;
        })
        .join('')}`;
    }
    return h;
  }

  function pointHtml(p) {
    const who = ownerOf(war, p);
    const kind = MAP.isCapital(p) ? 'Capital' : KIND_NAMES[MAP.kind[p]];
    const here = teamsAt(war, p);
    const b = war.battles.find((x) => x.point === p);
    let h = `<div class="det-kind">${kind}</div><h2>${esc(MAP.name(p))}</h2><div class="wr-where">${who ? `${emblem(who)}<span>Held by the ${FACTIONS[who].army}</span>` : '<span>Neutral</span>'}</div>`;
    if (b) h += battleRow(b);
    if (here.length)
      h += `<h3 class="wr-gap">Here</h3>${here.map((t) => `<button class="wr-team" data-act="team" data-id="${t.id}">${teamSign(t)}<span class="t"><b>${esc(TEAMS[t.type].name)}</b><small>${FACTIONS[t.army].army}</small></span></button>`).join('')}`;
    if (MAP.isCapital(p))
      h += `<div class="lo-note">Capitals win the war: ${CAPITALS_TO_WIN} of the 23. A capital held by an army is defended by its garrison when no team stands in it; a neutral one takes two hours to take.</div>`;
    return h;
  }

  // Clicks in the panels and on the map's top bar.
  const onAct = (e) => {
    const b = e.target.closest('[data-act]');
    if (!b || b.disabled) return;
    const act = b.dataset.act;
    const t = sel?.team ? teamOf(war, sel.team) : null;
    if (act === 'pause') paused = !paused;
    if (act === 'team') {
      sel = { team: Number(b.dataset.id) };
      const tt = teamOf(war, sel.team);
      if (tt?.at != null) {
        const [x, y] = mapView.teamXY(tt);
        mapView.view.x = x;
        mapView.view.y = y;
      }
    }
    if (act === 'look') {
      sel = { point: Number(b.dataset.point) };
      mapView.focus(sel.point, Math.max(mapView.view.s, 0.25));
    }
    if (act === 'buy') return buyWindow();
    if (act === 'deploy' && t) {
      const at = Number(b.dataset.point);
      mapView.focus(at);
      return orderIt({ act: 'deploy', id: t.id, point: at }, () => deploy(war, t.id, at), `${TEAMS[t.type].name} set down at ${MAP.name(at)}`);
    }
    if (act === 'stop' && t) return orderIt({ act: 'stop', id: t.id }, () => Object.assign(t, { path: [], leg: 0, hold: 0 }), `${TEAMS[t.type].name} stops here`);
    if (act === 'withdraw' && t) return orderIt({ act: 'withdraw', id: t.id }, () => withdraw(war, t.id), `${TEAMS[t.type].name} goes back to the reserve`);
    if (act === 'upgrade' && t) return orderIt({ act: 'upgrade', id: t.id, to: b.dataset.type }, () => upgrade(war, t.id, b.dataset.type), `Upgraded to ${TEAMS[b.dataset.type].name}`);
    if (act === 'join') {
      const bt = battleOf(war, Number(b.dataset.id));
      const hero = heroFor();
      if (bt && hero) {
        select(roster, hero.id);
        return go(bt, war);
      }
    }
    if (act === 'next') {
      war = nextWar(war);
      saveWar(war);
      return show('generals');
    }
    mapView.selected = sel;
    refresh(true);
  };
  main.addEventListener('click', onAct);

  // His hero for a battle: the soldier picked on the Heroes screen if he
  // is of this army, else his best soldier who is.
  function heroFor() {
    const s = selected(roster);
    if (s.faction === army) return s;
    return roster.soldiers.filter((x) => x.faction === army).sort((a, b) => b.xp - a.xp)[0] || null;
  }

  function whereText(t) {
    if (t.at === null) return 'In reserve';
    if (t.battle) return `In battle at ${MAP.name(t.at)}`;
    if (t.hold > 0) return `Taking ${MAP.name(t.at)} · ${Math.ceil(t.hold / 60)} min`;
    if (t.path.length) return `${t.air ? 'Flying' : 'Marching'} to ${MAP.name(t.path[t.path.length - 1])}${t.air ? '' : ` · ${t.path.length} point${t.path.length > 1 ? 's' : ''}`}`;
    return `At ${MAP.name(t.at)}`;
  }

  // Buying a team: the four the original sold outright (the rest are
  // upgrades of these).
  function buyWindow() {
    const W = openWindow('New assault team', { sub: 'Bought with warfunds, then set down at one of your capitals' });
    const draw = () => {
      W.body.innerHTML = '';
      for (const id of BUYABLE) {
        const d = TEAMS[id];
        const c = el('button', `wr-buy${war.funds[army] < d.price ? ' locked' : ''}`);
        c.innerHTML = `${teamSign({ type: id, army })}<span class="t"><b></b><small></small></span><span class="p"><b>${fmt(d.price)}</b><small>warfunds · ${d.cp} CP</small></span>`;
        c.querySelector('b').textContent = d.name;
        c.querySelector('small').textContent = madeText(d) + (d.airRange ? ' · flies from airfields and capitals' : '');
        c.disabled = war.funds[army] < d.price;
        c.addEventListener('click', () => {
          // (Only the window goes: drawing the screen again would load the
          // war as saved, before this purchase, and lose the team.)
          W.shut();
          if (shared) return orderIt({ act: 'buy', type: id }, null, `${d.name} bought: set it down at one of your capitals`);
          const t = buyTeam(war, army, id);
          if (!t) return refresh(true);
          sel = { team: t.id };
          saveWar(war);
          refresh(true);
        });
        W.body.appendChild(c);
      }
      W.body.appendChild(
        el(
          'div',
          'lo-note',
          `You have ${fmt(war.funds[army])} warfunds. Teams rise in level as they fight, which opens their upgrades (Guard to Motorized Guard or Infantry, Light Armor to Medium Armor or tank destroyers, and so on).`,
        ),
      );
    };
    draw();
  }

  refresh(true);
  mapView.start();
}

// The shared war not here yet (just signed in): shown when it comes.
function waitForWar(ctx) {
  const { main, lobby, show } = ctx;
  main.innerHTML = '<div class="wr-new fe-panel"><div class="det-kind">The war</div><h2>Loading the war...</h2><p>The war is run on the game server and is the same for everyone.</p></div>';
  const off = lobby.onWar(() => show('generals'));
  ctx.view = { close: () => off() };
}

// Not a General yet: how to become one (a soldier at rank 18 promoted, or
// a General hired with credits).
function lockedScreen(ctx) {
  const { main, roster, save, show } = ctx;
  const best = roster.soldiers.reduce((a, b) => (b.xp > a.xp ? b : a));
  const r = rankOf(best.xp).rank;
  main.innerHTML = `<div class="wr-new fe-panel"><div class="det-kind">The war</div><h2>Become a General</h2><p>Generals lead the war: they buy assault teams and send them across Europe. Reach rank ${GENERAL_RANK} with one of your soldiers and promote him (he keeps fighting), or hire a General.</p><p class="wr-lockline"></p><div class="wr-acts"><button class="ready-btn wr-hire"></button></div></div>`;
  main.querySelector('.wr-lockline').textContent = `Your highest soldier, ${best.name}, is rank ${r} of ${GENERAL_RANK}.`;
  const hb = main.querySelector('.wr-hire');
  hb.textContent = `Hire a General · ${fmt(HIRE_PRICE)} credits`;
  hb.disabled = (roster.credits || 0) < HIRE_PRICE;
  hb.addEventListener('click', () => {
    if (!hireGeneral(roster)) return;
    save();
    show('generals');
  });
}

// The first war: which army the player leads as its general.
function newWarScreen(ctx) {
  const { main, roster, show } = ctx;
  main.innerHTML = `<div class="wr-new fe-panel"><div class="det-kind">The war</div><h2>Choose your army</h2><p>Three armies fight over Europe on the original game's war map. You lead one as its general; the other two have computer generals. Your soldiers of that army fight its battles as heroes. The army that holds 15 capitals wins the war.</p><div class="wr-armies"></div></div>`;
  const box = main.querySelector('.wr-armies');
  const sNow = selected(roster);
  for (const a of ARMIES) {
    const n = roster.soldiers.filter((s) => s.faction === a).length;
    const caps = MAP.capitals.filter((c) => c.start === a).map((c) => MAP.name(c.point));
    const c = el('button', `wr-pick${a === sNow.faction ? ' on' : ''}`);
    c.innerHTML = `${emblem(a)}<b></b><small></small><em></em>`;
    c.querySelector('b').textContent = FACTIONS[a].army;
    c.querySelector('small').textContent = `Starts with ${caps.join(', ')}`;
    c.querySelector('em').textContent = n ? `${n} of your soldiers` : 'None of your soldiers yet';
    c.addEventListener('click', () => {
      saveWar(newWar({ army: a }));
      show('generals');
    });
    box.appendChild(c);
  }
}

// A team's staff-map sign, in its army's colour.
function teamSign(t) {
  const br = TEAMS[t.type].branch;
  const inner = {
    infantry: '<path d="M4 4l22 12M26 4L4 16"/>',
    paratrooper: '<path d="M4 4l22 12M26 4L4 16"/><path d="M8 10q3.5-6 7 0q3.5-6 7 0"/>',
    tanker: '<ellipse cx="15" cy="10" rx="9" ry="5"/>',
    recon: '<path d="M4 16L26 4"/>',
  }[br];
  return `<svg class="wr-sign" viewBox="0 0 30 20" aria-hidden="true"><rect x="1" y="1" width="28" height="18" fill="${ARMY_COLORS[t.army]}" stroke="#f3eedd" stroke-width="1.2"/><g fill="none" stroke="#f3eedd" stroke-width="1.5">${inner}</g></svg>`;
}

// Map units to kilometres: London to Warsaw is about 1,450 km on the ground.
const KM = 1450 / 6177;

function madeText(d) {
  return Object.entries(d.made)
    .map(([r, n]) => `${n} ${RESOURCE_NAMES[r]}`)
    .join(', ');
}

// The battlefield's map, drawn from the map's plan (no terrain yet); drawn
// again when the window changes size.
function drawMap(canvas, def, team) {
  requestAnimationFrame(() => {
    if (!canvas.isConnected) return;
    const map = new BattleMap(canvas, def, {});
    map.draw({ team });
    const onResize = () => {
      if (!canvas.isConnected) return window.removeEventListener('resize', onResize);
      clearTimeout(canvas._resizeT);
      canvas._resizeT = setTimeout(() => map.resize(), 150);
    };
    window.addEventListener('resize', onResize);
  });
}
void drawMap;
