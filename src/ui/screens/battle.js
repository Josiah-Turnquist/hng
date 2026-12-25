// The battle he goes to: the Ready box on the Heroes screen (what he will
// join, and Ready for battle) and the window for choosing it.
import { MAPS } from '../../world/maps.js';
import { FACTIONS } from '../../weapons/defs.js';
import { MAP } from '../../war/warMap.js';
import { battleOf } from '../../war/war.js';
import { loadWar } from '../../war/warStore.js';
import { emblem } from '../icons.js';
import { el, enemyOf } from './common.js';

const MISSIONS = [
  {
    id: 'town',
    kind: 'Assault',
    title: MAPS.town.name,
    line: 'Take, or hold, the police station and the church.',
    note: 'Five lines of capture points (A to E) lead to the two objectives, taken in order. The attackers have 30 seconds per point, the defenders the clock.',
  },
  {
    id: 'range',
    kind: 'Practice',
    title: MAPS.range.name,
    line: 'Firing lanes from 25 to 800 m and a motor pool with every vehicle.',
    note: 'No enemies: zero your sights, try every gun against paper, steel and armor, and drive the tanks, jeeps and bikes.',
  },
];

// The battle he goes to: a battle of the war, if one was chosen and is
// still on and he is of the army the player leads, else a staged battle.
// Its own state: whether the online battle was chosen for him yet, once each
// time the menus open.
export function makeReadyBox(ctx) {
  const { app, roster, save, lobby, shared, warNow, go } = ctx;
  let onlineChosen = false;
  function readyBox(box, s) {
    const m = roster.mission;
    // (His party sees which army he has chosen.)
    lobby?.army(s.faction);
    const war = m.war ? warNow() : null;
    const fights = (b) => b && (b.att === s.faction || b.def === s.faction);
    const wb = !war || war.over ? null : shared ? (fights(battleOf(war, m.war)) ? battleOf(war, m.war) : null) : war.army === s.faction && !m.online ? battleOf(war, m.war) : null;
    const mi = MISSIONS.find((x) => x.id === m.map) || MISSIONS[0];
    const enemy = enemyOf(s.faction, m.enemy);
    // Signed in: the online battle, each time the menus open. Battles on
    // this computer against bots are a quiet link away (practice).
    if (app.account && !onlineChosen) {
      onlineChosen = true;
      if (!m.online) {
        m.online = true;
        m.war = null;
        save();
      }
    }
    box.innerHTML = `<div class="ready-mission"><span class="rm-kind"></span><b></b><small></small><button class="rm-change">Change battle</button></div><button class="ready-btn">Ready for battle</button>`;
    if (wb && shared) {
      const att = wb.att === s.faction;
      const n = war.fights?.[wb.id];
      box.querySelector('.rm-kind').textContent = 'War battle · Online';
      box.querySelector('b').textContent = MAP.name(wb.point);
      box.querySelector('small').textContent = `${att ? 'Attacking' : 'Defending'} against the ${FACTIONS[att ? wb.def : wb.att].army}${n ? ` · ${n} player${n > 1 ? 's' : ''} fighting now` : ''}`;
    } else if (m.online && app.account) {
      const ch = box.querySelector('.rm-change');
      ch.textContent = 'Practice offline';
      ch.className = 'rm-practice';
      box.querySelector('.rm-kind').textContent = 'Online battle';
      box.querySelector('b').textContent = 'Town';
      box.querySelector('small').textContent = 'Against other players, with bots filling both sides';
    } else if (wb) {
      const att = wb.att === s.faction;
      box.querySelector('.rm-kind').textContent = 'War battle';
      box.querySelector('b').textContent = MAP.name(wb.point);
      box.querySelector('small').textContent = `${att ? 'Attacking' : 'Defending'} against the ${FACTIONS[att ? wb.def : wb.att].army} · ${Math.max(0, Math.ceil((wb.ends - war.t) / 60))} min left`;
    } else {
      box.querySelector('.rm-kind').textContent = mi.kind;
      box.querySelector('b').textContent = mi.title;
      box.querySelector('small').textContent = m.map === 'town' ? `${m.side === 'attack' ? 'Attacking' : 'Defending'} against the ${FACTIONS[enemy].army} · ${m.bots} per side · ${m.minutes} min` : 'Practice, no enemies';
    }
    box.querySelector('.ready-mission button').addEventListener('click', () => battleWindow(ctx, s));
    if (app.account && !m.online) {
      const back = el('button', 'rm-online', 'Back to online battle');
      back.addEventListener('click', () => {
        m.online = true;
        m.war = null;
        save();
        readyBox(box, s);
      });
      box.querySelector('.ready-mission').appendChild(back);
    }
    box.querySelector('.ready-btn').addEventListener('click', () => (wb ? go(wb, war) : go()));
  }
  return readyBox;
}

// Choosing a battle for the Heroes screen: a battle of the war for a soldier
// of the army the player leads, or a staged battle.
export function battleWindow(ctx, s) {
  const { app, openWindow, roster, save, lobby, shared } = ctx;
  const W = openWindow('Choose a battle', { sub: shared ? 'Online, a battle of the war, or practice offline' : 'A battle of your war, or a staged one', cls: 'hx-wide' });
  const m = roster.mission;
  const draw = () => {
    W.body.innerHTML = '';
    const war = loadWar();
    // Signed in: the online battle, against other players.
    if (app.account) {
      W.body.appendChild(el('h3', 'wr-gap', 'Online'));
      const c = el('button', `mission-card${m.online && !(shared && m.war) ? ' on' : ''}`);
      c.innerHTML = '<span class="mc-kind">Online battle</span><b>Town</b><small>Against other players, with bots filling both sides.</small>';
      c.addEventListener('click', () => {
        m.online = true;
        m.war = null;
        save();
        draw();
      });
      W.body.appendChild(c);
    }
    if (shared) {
      // The shared war: its battles that his soldier's army fights, online.
      W.body.appendChild(el('h3', 'wr-gap', 'The war'));
      const sw = lobby.war;
      const list = sw && !sw.over ? sw.battles.filter((b) => b.att === s.faction || b.def === s.faction) : [];
      if (!sw) W.body.appendChild(el('div', 'lo-note', 'The war is loading...'));
      else if (!list.length) W.body.appendChild(el('div', 'lo-note', `No battles for the ${FACTIONS[s.faction].army} right now. They start where the armies meet on the Generals screen.`));
      for (const b of list) {
        const att = b.att === s.faction;
        const n = sw.fights?.[b.id];
        const c = el('button', `mission-card${m.war === b.id ? ' on' : ''}`);
        c.innerHTML = '<span class="mc-kind"></span><b></b><small></small>';
        c.querySelector('.mc-kind').textContent = n ? `War battle · ${n} player${n > 1 ? 's' : ''} fighting now` : `War battle · ${Math.max(0, Math.ceil((b.ends - sw.t) / 60 / (sw.speed || 1)))} min to join`;
        c.querySelector('b').textContent = MAP.name(b.point);
        c.querySelector('small').textContent = `${att ? 'Attacking' : 'Defending'} against the ${FACTIONS[att ? b.def : b.att].army} · online, on the Town map`;
        c.addEventListener('click', () => {
          m.war = b.id;
          m.online = true;
          save();
          draw();
        });
        W.body.appendChild(c);
      }
    }
    if (!shared) W.body.appendChild(el('h3', 'wr-gap', 'Your war'));
    if (shared) {
      /* (above) */
    } else if (!war) W.body.appendChild(el('div', 'lo-note', 'No war yet: start one on the Generals screen.'));
    else if (war.army !== s.faction) W.body.appendChild(el('div', 'lo-note', `Your war is fought by the ${FACTIONS[war.army].army}; ${s.name} is in the ${FACTIONS[s.faction].army}.`));
    else {
      const list = war.battles.filter((b) => b.att === war.army || b.def === war.army);
      if (!list.length) W.body.appendChild(el('div', 'lo-note', 'No battles right now. Send your assault teams to meet the enemy on the Generals screen.'));
      for (const b of list) {
        const att = b.att === war.army;
        const c = el('button', `mission-card${m.war === b.id ? ' on' : ''}`);
        c.innerHTML = '<span class="mc-kind"></span><b></b><small></small>';
        c.querySelector('.mc-kind').textContent = `War battle · ${Math.max(0, Math.ceil((b.ends - war.t) / 60))} min left`;
        c.querySelector('b').textContent = MAP.name(b.point);
        c.querySelector('small').textContent = `${att ? 'Attacking' : 'Defending'} against the ${FACTIONS[att ? b.def : b.att].army} · fought on the Town map`;
        c.addEventListener('click', () => {
          m.war = b.id;
          m.online = false;
          save();
          draw();
        });
        W.body.appendChild(c);
      }
    }
    W.body.appendChild(el('h3', 'wr-gap', 'Staged battles'));
    for (const mi of MISSIONS) {
      const c = el('button', `mission-card${!m.war && !m.online && mi.id === m.map ? ' on' : ''}`);
      c.innerHTML = '<span class="mc-kind"></span><b></b><small></small>';
      c.querySelector('.mc-kind').textContent = mi.kind;
      c.querySelector('b').textContent = mi.title;
      c.querySelector('small').textContent = mi.line;
      c.addEventListener('click', () => {
        m.map = mi.id;
        m.war = null;
        m.online = false;
        save();
        draw();
      });
      W.body.appendChild(c);
    }
    if (m.war || m.online || m.map !== 'town') return;
    const d = el('div', 'wr-staged');
    const row = (label, opts, value, set) => {
      const r = el('div', 'det-row');
      r.appendChild(el('label')).textContent = label;
      const c = el('div', 'choice-row');
      for (const [v, text] of opts) {
        const b = el('button', v === value ? 'on' : '');
        b.innerHTML = text;
        b.addEventListener('click', () => {
          set(v);
          save();
          draw();
        });
        c.appendChild(b);
      }
      r.appendChild(c);
      d.appendChild(r);
    };
    row(
      'Your side',
      [
        ['attack', 'Attack'],
        ['defend', 'Defend'],
      ],
      m.side,
      (v) => (m.side = v),
    );
    const foes = ['US', 'GE', 'SU'].filter((f) => f !== s.faction);
    row(
      'Against',
      foes.map((f) => [f, `${emblem(f)}<span>${FACTIONS[f].army}</span>`]),
      enemyOf(s.faction, m.enemy),
      (v) => (m.enemy = v),
    );
    const r = el('div', 'det-row');
    const l = r.appendChild(el('label', '', 'Soldiers per side: <b></b>'));
    l.querySelector('b').textContent = m.bots;
    const inp = el('input');
    inp.type = 'range';
    inp.min = 4;
    inp.max = 32;
    inp.value = m.bots;
    inp.id = l.htmlFor = 'fe-bots';
    inp.addEventListener('input', () => {
      m.bots = Number(inp.value);
      l.querySelector('b').textContent = m.bots;
      save();
    });
    r.appendChild(inp);
    r.appendChild(el('div', 'note', 'The original game fought 18 against 18; bots make up the numbers. Fewer is lighter on slower computers.'));
    d.appendChild(r);
    row(
      'Battle clock',
      [
        [10, '10 min'],
        [20, '20 min'],
        [30, '30 min'],
      ],
      m.minutes,
      (v) => (m.minutes = v),
    );
    W.body.appendChild(d);
  };
  draw();
}
