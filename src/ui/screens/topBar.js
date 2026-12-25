// The top bar of the menus: the tabs, and at the right the player's credits,
// level, the army of the chosen soldier, friends, the account, settings, full
// screen and about. Drawn again (topBar) whenever what it shows may change.
import { FACTIONS } from '../../weapons/defs.js';
import { emblem, ICONS } from '../icons.js';
import { selected, playerLevel } from '../roster.js';
import { signOut } from '../../net/auth.js';
import { GAME_NAME, GAME_TAGLINE } from '../../core/brand.js';
import { tooSoon } from '../confirmClick.js';
import { esc, fmt } from './common.js';

// Its page text, at the top of the menus.
export const topBarHtml = () => `<header class="fe-top">
        <div class="fe-brand">${esc(GAME_NAME)}<span>${esc(GAME_TAGLINE)}</span></div>
        <nav class="fe-tabs">
          <button data-screen="heroes">Heroes</button>
          <button data-screen="generals">Generals</button>
          <button data-screen="progression">Progression</button>
        </nav>
        <div class="fe-status">
          <div class="fe-credits"></div>
          <div class="fe-level" title="Player level"></div>
          <div class="fe-army"></div>
          <button class="fe-friends" hidden title="Friends and party">Friends<i></i></button>
          <button class="fe-account" hidden></button>
          <button class="fe-icon" data-screen="settings" title="Settings">${ICONS.gear}</button>
          <button class="fe-icon fe-fs" title="Full screen">${ICONS.screen}</button>
          <button class="fe-icon" data-screen="about" title="About">${ICONS.info}</button>
        </div>
      </header>`;

export function topBar(ctx) {
  const { root, roster } = ctx;
  const s = selected(roster);
  const lv = playerLevel(roster);
  root.querySelector('.fe-level').innerHTML = `<b>${lv.level}</b><span>Level</span><i style="--p:${lv.progress.toFixed(3)}"></i>`;
  root.querySelector('.fe-level').title = `Player level ${lv.level}: ${fmt(lv.xp)} XP from all your soldiers`;
  const cr = root.querySelector('.fe-credits');
  cr.innerHTML = `${ICONS.coin || ''}<b>${fmt(roster.credits || 0)}</b><span>Credits</span>`;
  cr.title = 'Credits, shared by all your soldiers: earned in battle, spent on guns and upgrades';
  root.querySelector('.fe-army').innerHTML = `${emblem(s.faction)}<span>${FACTIONS[s.faction].army}</span>`;
  root.querySelectorAll('.fe-tabs button, .fe-icon[data-screen]').forEach((b) => b.classList.toggle('on', b.dataset.screen === ctx.screen));
}

// Signed in (online): the account's name; press twice to sign out.
export function accountButton(ctx) {
  const { root, app } = ctx;
  const acct = root.querySelector('.fe-account');
  if (app.account) {
    acct.hidden = false;
    acct.textContent = app.account.user.name || app.account.user.email;
    acct.title = `Signed in as ${app.account.user.email}. Press to sign out.`;
    let askedAt = 0;
    acct.addEventListener('click', async (e) => {
      if (!acct.classList.contains('sure')) {
        askedAt = performance.now();
        acct.classList.add('sure');
        acct.textContent = 'Sign out?';
        setTimeout(() => {
          acct.classList.remove('sure');
          acct.textContent = app.account.user.name || app.account.user.email;
        }, 3000);
        return;
      }
      // (Not the second half of a double-click.)
      if (tooSoon(e, askedAt)) return;
      await signOut();
      location.reload();
    });
  }
}

// Full screen, where the browser allows it.
export function fullScreenButton(root) {
  const fs = root.querySelector('.fe-fs');
  fs.hidden = !document.fullscreenEnabled;
  fs.addEventListener('click', () => {
    try {
      if (document.fullscreenElement) document.exitFullscreen?.()?.catch?.(() => {});
      else document.documentElement.requestFullscreen?.()?.catch?.(() => {});
    } catch {
      /* not allowed here */
    }
  });
}
