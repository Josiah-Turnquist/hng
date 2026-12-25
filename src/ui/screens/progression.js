// The Progression screen: the player's level, each soldier's rank and record,
// and the ranks of the chosen soldier's army.
import { FACTIONS } from '../../weapons/defs.js';
import { emblem, rankBadge } from '../icons.js';
import { selected, select, rankOf, rankTitle, playerLevel, RANK_XP, RANK_TITLES } from '../roster.js';
import { el, fmt } from './common.js';

export function progression(ctx) {
  const { main, roster, save, show } = ctx;
  const s = selected(roster);
  const lv = playerLevel(roster);
  main.innerHTML = `
    <div class="fe-panel prog-level"><div class="pl-badge"><b>${lv.level}</b><span>Level</span></div><div class="pl-text"><h2>Player level ${lv.level}</h2><p></p><div class="xp"><i style="width:${(lv.progress * 100).toFixed(1)}%"></i></div></div></div>
    <div class="fe-panel prog-soldiers"><h3>Your soldiers</h3><div class="ps-table"></div></div>
    <div class="fe-panel prog-ranks"><h3></h3><div class="rank-list"></div></div>`;
  main.querySelector('.pl-text p').textContent =
    `${fmt(lv.xp)} XP from all your soldiers together. Battles give experience: for fighting, for every enemy you put out of the fight, for every point you take or hold, and more for a win.`;
  const t = main.querySelector('.ps-table');
  t.innerHTML = '<div class="ps-row head"><span>Soldier</span><span>Rank</span><span>XP</span><span>Battles</span><span>Won</span><span>Kills</span><span>Deaths</span><span>Points</span></div>';
  for (const x of roster.soldiers) {
    const r = rankOf(x.xp);
    const row = el('button', `ps-row${x.id === s.id ? ' on' : ''}`);
    row.innerHTML = `<span class="ps-name">${emblem(x.faction)}<b></b></span><span class="ps-rank">${rankBadge(r.rank)}<em></em></span><span>${fmt(x.xp)}</span><span>${x.stats.battles}</span><span>${x.stats.wins}</span><span>${x.stats.kills}</span><span>${x.stats.deaths}</span><span>${x.stats.captures}</span>`;
    row.querySelector('b').textContent = x.name;
    row.querySelector('em').textContent = `${r.rank} ${rankTitle(x.faction, r.rank)}`;
    row.addEventListener('click', () => {
      select(roster, x.id);
      save();
      show('progression');
    });
    t.appendChild(row);
  }
  const r = rankOf(s.xp);
  main.querySelector('.prog-ranks h3').textContent = `Ranks of the ${FACTIONS[s.faction].army}`;
  const rl = main.querySelector('.rank-list');
  RANK_TITLES[s.faction].forEach((title, i) => {
    const it = el('div', `rank-item${i === r.rank ? ' on' : i < r.rank ? ' done' : ''}`);
    it.innerHTML = `${rankBadge(i)}<span class="ri-n">${i}</span><span class="ri-t"></span><span class="ri-xp">${fmt(RANK_XP[i])} XP</span>`;
    it.querySelector('.ri-t').textContent = title;
    rl.appendChild(it);
  });
  rl.appendChild(el('div', 'note', 'Rank XP from the original game. From rank 18 its soldiers could become generals; here they keep fighting.'));
}
