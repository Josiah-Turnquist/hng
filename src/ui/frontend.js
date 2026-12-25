// The front end, laid out like the original game's main interface: a top bar with
// the Heroes, Generals and Progression tabs and, at the right, the player's level,
// the army of the chosen soldier, settings, full screen and about.
//   Heroes: the soldier roster (recruit more, any army and class), the chosen
//     soldier standing in 3D with his badge, his loadout, what he is nearest
//     to opening, and Ready for battle with the battle he will join; gear,
//     badge, tank, uniform and ribbons in windows.
//   Generals: the battles to join, the battlefield's map and the battle's details.
//   Progression: the player's level, each soldier's rank and record, the ranks.
// Resolves with the battle options when the player goes into battle.
//
// Each screen and window lives in its own file under screens/ and keeps its
// own state there. What they truly share is the context made here (ctx):
//   app, root, main          the game, the menus' page and the box a screen fills
//   roster, save             the player's soldiers, and saving them
//   lobby, shared, warNow    friends and party online; whether the war is the
//                            shared one on the game server; the war as it is now
//   preview                  the soldier standing in 3D (null if it could not start)
//   show(name), go(b, war)   draw a screen; go into battle (ends the menus)
//   topBar()                 draw the top bar again
//   openWindow(title, opts)  a window over the screen (screens/window.js)
//   screen, view, shutWindow the screen shown, its part that needs closing
//                            (settings pages, the war map), the open window's shut
import { MAP } from '../war/warMap.js';
import { badgesOf } from '../game/badges.js';
import { loadoutUpgrades } from '../game/armory.js';
import { loadRoster, saveRoster, ROSTER_KEY, selected, select } from './roster.js';
import { SoldierPreview } from './soldierPreview.js';
import { BATTLE_TIME } from '../war/war.js';
import { loadWar, saveWar } from '../war/warStore.js';
import { el, TANKS, enemyOf } from './screens/common.js';
import { openWindow } from './screens/window.js';
import { topBarHtml, topBar, accountButton, fullScreenButton } from './screens/topBar.js';
import { friendsWindow } from './screens/friends.js';
import { heroesScreen } from './screens/heroes.js';
import { generals } from './screens/generals.js';
import { progression } from './screens/progression.js';
import { settings } from './screens/settings.js';
import { about } from './screens/about.js';

export function showFrontEnd(app) {
  return new Promise((resolve) => {
    const roster = loadRoster();
    const save = () => saveRoster(roster);
    const root = el('div', 'fe');
    root.innerHTML = `
      ${topBarHtml()}
      <main class="fe-main"></main>
      <div class="fe-touch" hidden>This game needs a keyboard and a mouse (or touchpad). Open it on a computer to play.</div>`;
    app.root.appendChild(root);
    const main = root.querySelector('.fe-main');
    const ctx = { app, root, main, roster, save, screen: 'heroes', view: null, shutWindow: null, preview: null };
    accountButton(ctx);
    // Friends and party (signed in, on the game server): the button, with a
    // count of requests and invites waiting; called into battle by the leader.
    const lobby = app.lobby || null;
    let offLobby = null;
    if (lobby) {
      const fb = root.querySelector('.fe-friends');
      fb.hidden = false;
      const badge = () => {
        const n = lobby.state.friends.filter((x) => x.status === 'asks').length + lobby.state.invites.length;
        fb.querySelector('i').textContent = n ? String(n) : '';
        fb.classList.toggle('party', !!lobby.state.party);
      };
      offLobby = lobby.on(badge);
      badge();
      fb.addEventListener('click', () => friendsWindow(ctx));
      lobby.onGo = () => partyGo();
    }
    // Signed in on the game server: the war is the shared one, run there and
    // the same for everyone (src/server/warService.js), watched while the
    // menus are open. Offline (the claude.ai copy): his own war, in this browser.
    const shared = !!lobby;
    lobby?.watchWar(true);
    const warNow = () => (shared ? lobby.war : loadWar());
    root.querySelector('.fe-touch').hidden = !matchMedia('(hover: none) and (pointer: coarse)').matches;
    let preview = null;
    try {
      preview = new SoldierPreview(app.renderer, { quality: () => app.settings?.quality });
      // The backdrop behind him: Mist (the others kept to compare, by
      // ?backdrop=dark|smoke|mist|dusk|pale|night).
      const bd = app.params?.get?.('backdrop') || 'mist';
      preview.setBackdrop(bd);
      root.dataset.backdrop = bd;
    } catch (e) {
      console.warn('No soldier preview', e);
    }

    // Into battle: the staged battle chosen, or a battle of the war (b) that
    // this soldier joins as a hero.
    const go = (b = null, war = null) => {
      const s = selected(roster);
      const m = roster.mission;
      // (A battle of the shared war, fought online: it has no player army.)
      const sharedB = !!b && !war.army;
      if (b && !sharedB) {
        b.hero = s.id;
        saveWar(war);
      }
      const att = b ? b.att === s.faction : m.side === 'attack';
      // Online (signed in): the game server's battle; the server says which side.
      const online = sharedB || (!b && !!m.online && !!app.account);
      // His party follows him in.
      if (online && !sharedB && lobby?.leading) lobby.go();
      lobby?.watchWar(false);
      offLobby?.();
      if (lobby) lobby.onGo = null;
      save();
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('storage', onStorage);
      ctx.shutWindow?.();
      ctx.view?.close();
      preview?.dispose();
      root.remove();
      resolve({
        online,
        map: b || online ? 'town' : m.map,
        mode: 'auto',
        faction: s.faction,
        side: att ? 'attack' : 'defend',
        enemy: b ? (att ? b.def : b.att) : enemyOf(s.faction, m.enemy),
        cls: s.cls,
        tank: s.cls === 'tanker' ? s.tank || TANKS[s.faction][0][0] : null,
        loadout: [...s.loadout],
        badges: badgesOf(s),
        upgrades: loadoutUpgrades(s, s.loadout),
        bots: m.bots,
        minutes: b && !sharedB ? BATTLE_TIME / 60 : m.minutes,
        soldier: { id: s.id, name: s.name, seed: s.seed, variant: s.variant },
        war: b && !sharedB ? { number: war.number, battle: b.id, point: MAP.name(b.point) } : null,
        warBattle: sharedB ? { number: war.number, id: b.id } : null,
      });
    };

    // Called into battle by his party's leader: with a soldier of the leader's
    // army if he has one (so they fight side by side), into the online battle.
    const partyGo = () => {
      const m = roster.mission;
      m.online = true;
      m.war = null;
      const army = lobby?.leaderArmy;
      if (army && selected(roster).faction !== army) {
        const same = roster.soldiers.find((x) => x.faction === army);
        if (same) select(roster, same.id);
      }
      save();
      show('heroes');
      main.querySelector('.ready-btn')?.click();
    };

    const show = (name) => {
      ctx.screen = name;
      ctx.shutWindow?.();
      ctx.view?.close();
      ctx.view = null;
      main.innerHTML = '';
      main.className = `fe-main fe-${name}`;
      root.classList.toggle('stage', name === 'heroes' && !!preview);
      screens[name]();
      ctx.topBar();
      // The soldier stands in 3D on the Heroes screen only.
      if (name === 'heroes') preview?.start();
      else preview?.stop();
    };

    Object.assign(ctx, { lobby, shared, warNow, preview, show, go, topBar: () => topBar(ctx), openWindow: (title, opts) => openWindow(ctx, title, opts) });
    const screens = { heroes: heroesScreen(ctx), generals: () => generals(ctx), progression: () => progression(ctx), settings: () => settings(ctx), about: () => about(ctx) };

    // Top bar buttons.
    root.querySelectorAll('.fe-tabs button, .fe-icon[data-screen]').forEach((b) => b.addEventListener('click', () => show(b.dataset.screen)));
    fullScreenButton(root);
    // Esc: back a page in the settings, out of the recruit panel.
    const onKey = (e) => {
      if (e.code !== 'Escape' || e.repeat) return;
      const modal = main.querySelector('.fe-modal');
      if (modal) modal.remove();
      // (The Generals screen's view has no pages to go back through.)
      else ctx.view?.back?.();
    };
    window.addEventListener('keydown', onKey);
    // Offline, another tab of the game may save the soldiers too (a battle's
    // rewards): take its copy and draw the screen again, so that this tab's
    // next save does not undo it. (Signed in, the game server keeps them.)
    const onStorage = (e) => {
      if (e.key !== ROSTER_KEY || !e.newValue) return;
      const fresh = loadRoster();
      for (const k of Object.keys(roster)) delete roster[k];
      Object.assign(roster, fresh);
      show(ctx.screen);
    };
    if (!app.account) window.addEventListener('storage', onStorage);
    show('heroes');
  });
}
