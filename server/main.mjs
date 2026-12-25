// The game server (docs/MULTIPLAYER.md): what Railway runs (npm start).
//
//   /         the game (index.html and its files: src/, assets/, three.js)
//   /health   "ok", for Railway's health check
//   /api/config     { online: true, protocol, devNames, progress }: the page asks, to know it can play online
//   /api/auth/...   sign-in, passed on to Neon Auth (src/server/authProxy.js)
//   /api/progress   a signed-in player's soldiers and war, saved in the database (src/server/progress.js)
//   /play     the WebSocket a player's browser plays over
//
// A player's first message says who he is and which soldier he brings:
//   { k: 'h', v: PROTOCOL_VERSION, token: <Neon Auth sign-in token>, soldier: { faction, cls, loadout, badges, upgrades } }
//   (badges and upgrades are only taken from the hello without a database: with
//   one, they are the kept soldier's, src/server/gear.js)
// The server checks the token (src/server/auth.js), puts him in the battle
// (src/server/room.js) and sends him 'w' (welcome), 'r' (who is in it) and
// then snapshots 's'; he sends inputs 'i'. 'x' is a refusal ({ k: 'x', why }),
// 'o' the battle decided. Battles start with their first player and close when
// everyone has gone, so an idle server uses nothing and Railway can put it to
// sleep. A player joins a running battle his army fights in, with a place on
// his side; else a new one opens, up to MAX_BATTLES at once.
//
// Settings (environment variables): PORT (Railway sets it),
// NEON_AUTH_BASE_URL (Neon Auth; the game's own by default), NEON_AUTH_JWKS_URL
// (its public keys; worked out from the base by default), NEON_AUTH_ISSUER (optional),
// ALLOW_DEV_NAMES=1 (sign in with just a name: your own computer only),
// DATABASE_URL (Neon's Postgres, for saved progress; without it progress
// stays in each browser),
// BOT_DIFFICULTY (easy, normal or hard; easy by default), ADMIN_EMAILS (the
// sign-in emails, comma between, that may open the admin page /admin, as
// well as the users made admins in the Neon Console),
// BATTLE_SIZE (bots and players a side; by default the map's own, its
// onlineSize in src/world/maps.js: 30 for the town), MAX_BATTLES (battles
// running at once, default 3), BATTLE_THREADS=0 (every battle in the server's
// own thread rather than each in a thread of its own), WAR_SPEED (how many times faster than real
// time the shared war runs, default 6), WAR_BATTLE_WAIT (minutes a war battle
// waits for players before it settles on its own, default 10).
//
// The shared war (src/server/warService.js) runs here too: the Generals tab
// watches it and its generals give orders over /lobby, and its battles are
// fought on /play (the hello's soldier.war: { number, id }).
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { BattleRoom } from '../src/server/room.js';
import { RoomProxy } from '../src/server/roomProxy.js';
import { MAPS } from '../src/world/maps.js';
import { signInChecker, NEON_AUTH_BASE_URL, NEON_AUTH_ORIGIN } from '../src/server/auth.js';
import { proxyAuth } from '../src/server/authProxy.js';
import { progressHandler, awardStored } from '../src/server/progress.js';
import { adminHandler } from '../src/server/admin.js';
import { cleanZone } from '../src/core/timeZones.js';
import { Social } from '../src/server/social.js';
import { Telemetry } from '../src/server/telemetry.js';
import { WarService } from '../src/server/warService.js';
import { ATT } from '../src/server/battle.js';
import { MAP } from '../src/war/warMap.js';
import { fitLoadout } from '../src/ui/roster.js';
import { tankFor } from '../src/game/ribbons.js';
import { keptGear } from '../src/server/gear.js';
import { openProgressStore } from '../src/server/progressStore.js';
import { PROTOCOL_VERSION } from '../src/net/protocol.js';

// Which copy of the game this is: the commit Railway built it from (so the
// admin page can say whether a change has gone live yet), and since when.
const VERSION = (process.env.RAILWAY_GIT_COMMIT_SHA || '').slice(0, 7) || 'local';
const STARTED = Date.now();

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
// Only the game's own files are handed out.
const PUBLIC = ['index.html', 'admin.html', 'src', 'assets', join('node_modules', 'three')];
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.glb': 'model/gltf-binary' };

export function startServer({ port = Number(process.env.PORT || 8080), battleSize = Number(process.env.BATTLE_SIZE) || null, devNames = process.env.ALLOW_DEV_NAMES === '1', check = signInChecker({ allowDevNames: devNames }), authBase = NEON_AUTH_BASE_URL, authOrigin = NEON_AUTH_ORIGIN, databaseUrl = process.env.DATABASE_URL, maxBattles = Number(process.env.MAX_BATTLES || 3), admins = String(process.env.ADMIN_EMAILS || '').split(','), log = console.log, store = databaseUrl ? openProgressStore(databaseUrl, { log }) : null, warSpeed = Number(process.env.WAR_SPEED) || 6, warBattleWait = Number(process.env.WAR_BATTLE_WAIT) || 10, beatEvery = 30000, threads = process.env.BATTLE_THREADS !== '0', sendAll = process.env.SEND_ALL === '1' } = {}) {
  // Each battle in its own thread, a processor core to itself (roomProxy.js);
  // threads: false keeps them in this one (tests that look inside a battle).
  // sendAll (SEND_ALL=1): the keeper's emergency switch, every soldier sent to
  // every player, should choosing whom each may know about go wrong
  // (src/server/sending.js).
  const Room = threads ? RoomProxy : BattleRoom;
  const rooms = new Set();
  const warRooms = new Map(); // war battle id -> its online battle (or the battle being made)
  const war = new WarService({ store, log, speed: warSpeed, battleWait: warBattleWait });
  const warReady = war.start().catch((e) => log(`war: ${e.message}`));
  const progress = progressHandler({ store, check, log });
  // Who has the game open now (its menus or a battle): socket -> { id, name, since, tz }.
  const playing = new Map();
  const admin = adminHandler({ store, check, admins, log, war, playing: () => [...playing.values()] });
  const social = new Social({ store, log, war });
  const telemetry = new Telemetry({ store, log });
  const telemetryRoute = telemetry.handler({ check });
  const opening = new Map(); // 'GE-US' -> the battle being made
  let warOpening = 0; // war battles being made
  const inPlay = new Map(); // user id -> { ws, room, soldierId }: the connection he plays over
  const missed = new Map(); // user id -> his battle's result, not yet seen (his connection was down)
  // A newer copy of the server has taken over (drain, below): this one opens no
  // more battles and keeps no menus, and only plays its battles out.
  let draining = false;
  const UPDATING = 'The game is being updated. Try again in a moment.';

  // The game's files, read once and kept, each also squeezed (gzip): the page
  // loads hundreds of small code files, so this makes it much quicker.
  const files = new Map();
  async function fileFor(path) {
    if (files.has(path)) return files.get(path);
    const file = join(root, path);
    const info = await stat(file).catch(() => null);
    if (!info || !info.isFile()) return null;
    const raw = await readFile(file);
    const type = TYPES[extname(file)] || 'application/octet-stream';
    const gz = /^(text|application\/(json|javascript))/.test(type) || type.startsWith('image/svg') ? gzipSync(raw, { level: 9 }) : null;
    const f = { raw, gz, type, etag: `"${createHash('sha1').update(raw).digest('base64url').slice(0, 16)}"` };
    files.set(path, f);
    return f;
  }

  // An online battle's rewards, kept with his soldiers and sent to him
  // ({ k: 'g' }: the result, or null when nothing was earned or kept).
  async function rewardPlayer({ client, userId, name, soldierId, reward, info }) {
    if (info) telemetry.record(userId, 'battle', info);
    let out = null;
    if (store && reward && soldierId) {
      try {
        out = await awardStored(store, userId, name, soldierId, reward);
        if (out) log(`${name}: +${reward.xp} XP`);
      } catch (e) {
        log(`rewards not saved for ${name}: ${e.message}`);
      }
    }
    const text = JSON.stringify(out ? { k: 'g', ...out } : { k: 'g', result: null });
    if (client?.readyState === 1) client.send(text);
    // (His connection is down: kept a few minutes, for when he gets back in.)
    else if (userId) {
      missed.set(userId, text);
      setTimeout(() => missed.get(userId) === text && missed.delete(userId), 5 * 60000).unref?.();
    }
  }

  // The battle a player of this army joins: a running one his army fights in,
  // not yet decided and with a place on his side (the fullest first), else a
  // new one where his army attacks (the Germans against the Americans, the
  // others against the Germans).
  // (party: the battle his party is in, if it has a place for him: that one.)
  async function roomFor(faction, party = null) {
    if (draining) throw new Error(UPDATING);
    const army = ['US', 'GE', 'SU'].includes(faction) ? faction : 'US';
    if (party && !party.closed && !party.isOver && party.sideOf(army) !== null && party.playersOn(party.sideOf(army)) < party.opts.perSide) return party;
    const open = [...rooms].filter((r) => !r.closed && !r.isOver && r.sideOf(army) !== null && r.playersOn(r.sideOf(army)) < r.opts.perSide);
    if (open.length) return open.sort((a, b) => b.players.size - a.players.size)[0];
    for (const [key, p] of opening) if (key.split('-').includes(army)) return p;
    if (rooms.size + opening.size + warOpening >= maxBattles) throw new Error('Every battle is full right now. Try again in a few minutes.');
    const defenders = army === 'GE' ? 'US' : 'GE';
    const key = `${army}-${defenders}`;
    const p = (async () => {
      const r = new Room({ perSide: battleSize || MAPS.town.onlineSize || 24, difficulty: process.env.BOT_DIFFICULTY || 'easy', attackers: army, defenders, sendAll, send: (ws, text) => ws.readyState === 1 && ws.send(text) });
      await r.ready;
      r.onReward = rewardPlayer;
      r.onError = (e) => telemetry.record(null, 'error', { where: 'server', message: String(e?.message || e), place: String(e?.stack || '').split('\n')[1]?.trim() || '' });
      r.onMinute = (x) => telemetry.record(null, 'server', x);
      r.onClose = () => {
        rooms.delete(r);
        log(`battle closed: ${r.opts.attackers} against ${r.opts.defenders}`);
      };
      rooms.add(r);
      log(`battle opened: ${r.opts.attackers} against ${r.opts.defenders}, ${r.opts.perSide} a side (${rooms.size} running)`);
      return r;
    })().finally(() => opening.delete(key));
    opening.set(key, p);
    return p;
  }

  // The online battle for a battle of the shared war: the one open for it if
  // his side has room, else a new one (counted with the others, MAX_BATTLES).
  async function warRoomFor(faction, ask) {
    if (draining) throw new Error(UPDATING);
    const number = Number(ask?.number);
    const id = Number(ask?.id);
    const b = war.battleFor(number, id, faction);
    const have = warRooms.get(id);
    if (have) {
      const r = await have;
      if (r.opts.war.number === number && !r.closed && !r.isOver) {
        if (r.playersOn(r.sideOf(faction)) >= r.opts.perSide) throw new Error('Your side of that battle is full');
        return r;
      }
    }
    if (rooms.size + opening.size + warOpening >= maxBattles) throw new Error('Every battle is full right now. Try again in a few minutes.');
    warOpening++;
    let made = false;
    const built = () => made || ((made = true), warOpening--);
    const p = (async () => {
      const r = new Room({ perSide: battleSize || MAPS.town.onlineSize || 24, difficulty: process.env.BOT_DIFFICULTY || 'easy', attackers: b.att, defenders: b.def, war: { number, id, point: MAP.name(b.point) }, sendAll, send: (ws, text) => ws.readyState === 1 && ws.send(text) });
      await r.ready;
      // (The warfunds his heroes earn the army: 40 a man put down, 250 a point taken.)
      r.onReward = (x) => {
        if (x.info) war.heroFunds(number, x.info.army, (x.info.kills || 0) * 40 + (x.info.captures || 0) * 250);
        return rewardPlayer(x);
      };
      r.onError = (e) => telemetry.record(null, 'error', { where: 'server', message: String(e?.message || e), place: String(e?.stack || '').split('\n')[1]?.trim() || '' });
      r.onMinute = (x) => telemetry.record(null, 'server', x);
      r.onOver = (team) => war.result(number, id, team === ATT);
      r.onClose = () => {
        rooms.delete(r);
        if (warRooms.get(id) === p) warRooms.delete(id);
        if (!r.isOver) war.closedEarly(number, id);
        log(`war battle closed: ${r.opts.war.point}`);
      };
      rooms.add(r);
      built();
      war.opened(number, id, r);
      log(`war battle opened: ${b.att} against ${b.def} at ${r.opts.war.point} (${rooms.size} running)`);
      return r;
    })();
    warRooms.set(id, p);
    p.catch(() => (built(), warRooms.get(id) === p && warRooms.delete(id)));
    return p;
  }

  // What every answer tells the browser, so that a fault in a page can do less
  // harm: files are what they say they are and nothing else; the game is never
  // shown inside another site's page (where a click could be stolen); over a
  // safe connection, it is always asked for over one. And for the pages
  // themselves, PAGE_RULES: code comes from the game's own address only (the
  // one piece written into the page, the list of where its code lives, is let
  // through by its fingerprint), so text that got into a page by mistake, a
  // player's name say, can never run as code.
  const SAFE = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()' };
  const pageRules = new Map();
  async function rulesFor(path) {
    if (pageRules.has(path)) return pageRules.get(path);
    const f = await fileFor(path);
    const inline = [...String(f.raw).matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => `'sha256-${createHash('sha256').update(m[1]).digest('base64')}'`);
    const rules = [
      "default-src 'self'",
      `script-src 'self' ${inline.join(' ')}`.trim(),
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' data: https://fonts.gstatic.com",
      "img-src 'self' data: blob:",
      "media-src 'self' data: blob:",
      "connect-src 'self' ws: wss:",
      "worker-src 'self' blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'",
    ].join('; ');
    pageRules.set(path, rules);
    return rules;
  }

  const http = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://x');
      for (const [k, v] of Object.entries(SAFE)) res.setHeader(k, v);
      if (req.headers['x-forwarded-proto'] === 'https') res.setHeader('Strict-Transport-Security', 'max-age=15552000');
      if (url.pathname === '/health') return res.writeHead(200, { 'Content-Type': 'text/plain' }).end('ok');
      if (url.pathname === '/api/config') return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ online: true, protocol: PROTOCOL_VERSION, devNames, progress: !!store, version: VERSION, started: STARTED }));
      if (url.pathname.startsWith('/api/auth/')) {
        // (How long each sign-in step takes, in the server's log: no names or addresses.)
        const t0 = performance.now();
        const path = url.pathname.slice('/api/auth/'.length);
        await proxyAuth(req, res, path, authBase, { log, origin: authOrigin });
        return log(`sign-in ${req.method} ${path}: ${res.statusCode} in ${Math.round(performance.now() - t0)} ms`);
      }
      if (url.pathname.startsWith('/api/admin/')) return await admin(req, res, url.pathname.slice('/api/admin/'.length));
      if (url.pathname === '/api/telemetry') return await telemetryRoute(req, res);
      if (url.pathname === '/admin') return res.writeHead(302, { Location: '/admin.html' }).end();
      if (url.pathname === '/api/progress') {
        const t0 = performance.now();
        await progress(req, res);
        return log(`progress ${req.method}: ${res.statusCode} in ${Math.round(performance.now() - t0)} ms`);
      }
      let path = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '') || 'index.html';
      if (!PUBLIC.some((p) => path === p || path.startsWith(p + sep) || path.startsWith(p + '/'))) return res.writeHead(404).end('Not found');
      const f = await fileFor(path);
      if (!f) return res.writeHead(404).end('Not found');
      // Squeezed when the browser takes it, and not sent again while unchanged.
      // The page and its code are checked with the server each time (an
      // unchanged file costs a short "not modified"), so a reload always gets
      // the latest game; three.js and the models may be kept a while.
      const fresh = path === 'index.html' || path === 'admin.html' || path.startsWith(`src${sep}`) || path.startsWith('src/');
      const headers = { 'Content-Type': f.type, 'Cache-Control': fresh ? 'no-cache' : 'public, max-age=300', ETag: f.etag, Vary: 'Accept-Encoding' };
      if (f.type.startsWith('text/html')) headers['Content-Security-Policy'] = await rulesFor(path);
      if (req.headers['if-none-match'] === f.etag) return res.writeHead(304, headers).end();
      const gz = f.gz && /\bgzip\b/.test(req.headers['accept-encoding'] || '');
      if (gz) headers['Content-Encoding'] = 'gzip';
      res.writeHead(200, headers);
      res.end(gz ? f.gz : f.raw);
    } catch (e) {
      // (An answer already begun can't be begun again: it is cut short.)
      log(`${req.method} ${String(req.url).slice(0, 80)}: ${e?.message || e}`);
      if (!res.headersSent) res.writeHead(500).end('Server error');
      else res.destroy();
    }
  });

  // Two kinds of connection on one address: /play (a battle) and /lobby (the
  // menus: friends, party, chat).
  const wss = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024, perMessageDeflate: { threshold: 256 } });
  const lobby = new WebSocketServer({ noServer: true, maxPayload: 4 * 1024, perMessageDeflate: { threshold: 1024 } });
  http.on('upgrade', (req, socket, head) => {
    const path = new URL(req.url, 'http://x').pathname;
    const to = path === '/play' ? wss : path === '/lobby' ? lobby : null;
    if (!to) return socket.destroy();
    to.handleUpgrade(req, socket, head, (ws) => to.emit('connection', ws, req));
  });
  // A page that has gone without closing (a laptop shut, the line cut) is
  // dropped within a minute, so its visit ends when it really did: each is
  // pinged every half minute and must have answered the ping before.
  // (A battle's connections too: a player whose line went dead without a
  // word has his soldier held for him, and can get back in, rather than being
  // told for ever that he is already in the battle.)
  const beat = setInterval(() => {
    for (const ws of [...lobby.clients, ...wss.clients]) {
      if (ws.alive === false) ws.terminate();
      else {
        ws.alive = false;
        ws.ping();
      }
    }
  }, beatEvery);
  beat.unref?.();
  lobby.on('close', () => clearInterval(beat));
  lobby.on('connection', (ws) => {
    ws.on('pong', () => (ws.alive = true));
    ws.on('error', () => {});
    // (The menus are the newer copy's now: the browser tries again and finds it.)
    if (draining) return ws.close(4002, 'moved');
    let who = null;
    let since = 0;
    let zone = null;
    let budget = 20; // messages in ten seconds
    const held = [];
    const refill = setInterval(() => (budget = 20), 10000);
    const helloTimer = setTimeout(() => !who && ws.close(4000, 'No sign-in'), 10000);
    ws.on('message', async (data) => {
      if (--budget < 0) return;
      let m;
      try {
        m = JSON.parse(String(data));
      } catch {
        return;
      }
      if (who) return social.message(who.id, m);
      // (Sent right after the hello, while it is being checked: kept till then.)
      if (who === false) return held.length < 10 && held.push(m);
      if (m?.k !== 'h') return;
      who = false;
      clearTimeout(helloTimer);
      try {
        const w = await check(m);
        if (ws.readyState !== 1) return;
        who = w;
        since = Date.now();
        // (Where he is, as near as the game knows: his computer's time zone.)
        zone = cleanZone(m.tz);
        playing.set(ws, { id: who.id, name: who.name, since, tz: zone });
        social.join(ws, who);
        for (const x of held.splice(0)) await social.message(who.id, x);
      } catch {
        ws.close(4000, 'No sign-in');
      }
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      clearInterval(refill);
      if (who) {
        social.leave(ws, who.id);
        playing.delete(ws);
        // (A session: from the menus opening to the page closing.)
        telemetry.record(who.id, 'session', { minutes: (Date.now() - since) / 60000, ...(zone ? { tz: zone } : {}) });
      }
    });
  });
  wss.on('connection', (ws) => {
    ws.on('pong', () => (ws.alive = true));
    let joined = null;
    let player = null;
    // (retry: a passing trouble; the browser tries again on its own.)
    const refuse = (why, retry = false) => {
      if (ws.readyState === 1) ws.send(JSON.stringify(retry ? { k: 'x', why, retry } : { k: 'x', why }));
      ws.close(4000, 'refused');
    };
    const gonePlace = () => {
      if (ws.readyState === 1) ws.send(JSON.stringify({ k: 'x', why: 'Your place in that battle is gone.', gone: true }));
      ws.close(4000, 'refused');
    };
    // Ten seconds to say who you are.
    const helloTimer = setTimeout(() => !joined && refuse('No sign-in'), 10000);
    ws.on('message', async (data) => {
      let m;
      try {
        m = JSON.parse(String(data));
      } catch {
        return refuse('Bad message');
      }
      // (Anything but a message of the game's own kind: "null", a number, a list.)
      if (!m || typeof m !== 'object' || Array.isArray(m)) return refuse('Bad message');
      if (joined) {
        // (Nothing a player sends may stop the server: a message that can't
        // be dealt with is dropped, and said in the log.)
        try {
          if (m.k === 'i') joined.input(ws, m);
          else if (m.k === 't') joined.chat(ws, m.text, !!m.all);
          else if (m.k === 'l') joined.leaving(ws);
        } catch (e) {
          log(`play: a message from ${player?.name || 'a player'} could not be dealt with: ${e?.message || e}`);
        }
        return;
      }
      if (m.k !== 'h' || joined === false) return;
      joined = false; // (one hello)
      clearTimeout(helloTimer);
      // An older copy of the game in his browser: it reloads itself (reload).
      if (m.v !== PROTOCOL_VERSION) {
        if (ws.readyState === 1) ws.send(JSON.stringify({ k: 'x', why: 'The game has been updated. Please refresh the page.', reload: true }));
        return ws.close(4000, 'refused');
      }
      try {
        const who = await check(m);
        const s = m.soldier && typeof m.soldier === 'object' ? m.soldier : {};
        // He is in a battle already, over another connection: one that went
        // dead without a word (his browser is trying to get back in), or
        // another window. That one is let go, as a dropped connection is, so
        // his soldier waits for this one.
        const old = inPlay.get(who.id);
        if (old && old.ws !== ws) {
          inPlay.delete(who.id);
          old.room.gone(old.ws);
          if (old.ws.readyState === 1) old.ws.send(JSON.stringify({ k: 'x', why: 'You are playing in another window now.', gone: true }));
          old.ws.close(4001, 'replaced');
        }
        // His connection dropped a moment ago and his soldier is waiting for
        // him: straight back in (from the battle reconnecting by itself, or
        // from the menus with the same soldier). Another soldier: that place
        // is given up and he joins as usual. (A battle decided while he was
        // away is no place to come back to from the menus.)
        const held = old?.room ?? [...rooms].find((r) => r.holding?.(who.id) != null);
        const heldId = held ? (held.heldSoldier(who.id) ?? old?.soldierId ?? null) : null;
        if (held && (s.rejoin || (s.id === heldId && !held.isOver && !held.closed))) {
          if (ws.readyState !== 1) return;
          const back = await held.rejoin(ws, who.id);
          // (Gone again while that was looked up: his soldier goes on waiting.)
          if (ws.readyState !== 1) return back != null && held.gone(ws);
          if (back != null) {
            joined = held;
            player = who;
            inPlay.set(who.id, { ws, room: held, soldierId: heldId });
            social.inBattle(who.id, who.name, held);
            telemetry.record(who.id, 'rejoin', {});
            // (What the battle earned him, if it was decided while he was away.)
            const text = missed.get(who.id);
            if (text) {
              missed.delete(who.id);
              ws.send(text);
            }
            return log(`${who.name} came back`);
          }
          if (s.rejoin) return gonePlace();
        } else if (held) held.release(who.id);
        if (s.rejoin) return gonePlace();
        missed.delete(who.id);
        // (Without a database, his badges and upgrades as his browser says, checked
        // to be real ones before he fights with them: room.js, gear.js.)
        let me = { faction: s.faction, cls: s.cls, loadout: s.loadout, tank: s.tank, badges: s.badges, upgrades: s.upgrades, soldierId: typeof s.id === 'string' ? s.id.slice(0, 64) : null };
        // Soldiers kept here: his army, class and what he may carry are the
        // kept soldier's, not what the browser says; so are the upgrades fitted
        // to his guns and the badges he wears (gear.js keptGear).
        if (store) {
          // (A save on its way may land a moment after the hello: looked for again.)
          let kept = null;
          for (let i = 0; i < 3 && !kept; i++) {
            if (i) await new Promise((r) => setTimeout(r, 600));
            try {
              const row = await store.get(who.id);
              kept = row?.roster?.soldiers?.find((x) => x && x.id === me.soldierId) || null;
            } catch (e) {
              log(`progress: ${e.message}`);
            }
          }
          if (ws.readyState !== 1) return;
          if (!kept) return refuse('Your soldier could not be loaded. Try again in a moment.', true);
          const loadout = fitLoadout(kept, s.loadout);
          me = { ...me, faction: kept.faction, cls: kept.cls, loadout, tank: kept.cls === 'tanker' ? tankFor(kept, s.tank) : null, ...keptGear(kept, loadout) };
        }
        const r = s.war ? (await warReady, await warRoomFor(me.faction, s.war)) : await roomFor(me.faction, social.partyRoom(who.id));
        if (ws.readyState !== 1) return;
        await r.join(ws, { userId: who.id, name: who.name, ...me });
        if (ws.readyState !== 1) return r.leave(ws);
        joined = r;
        player = who;
        inPlay.set(who.id, { ws, room: r, soldierId: me.soldierId });
        social.inBattle(who.id, who.name, r);
        log(`${who.name} joined`);
      } catch (e) {
        refuse(e?.message || 'Could not join');
      }
    });
    ws.on('close', () => {
      clearTimeout(helloTimer);
      if (joined) joined.gone(ws);
      // (Unless he plays on over a newer connection.)
      if (player && inPlay.get(player.id)?.ws === ws) {
        inPlay.delete(player.id);
        social.inBattle(player.id, player.name, null);
      }
    });
    ws.on('error', () => {});
  });

  // A new version of the game has gone up beside this one and takes every new
  // visitor from now on. This copy lets the war and the menus go to it (the
  // browsers' menu connections are closed and come back on the new copy), opens
  // no more battles, and plays the ones it has to their end: a battle is not
  // cut off because the game was updated. Resolves when the last battle has
  // closed, or after limitMs, whichever is first.
  async function drain(limitMs = 0) {
    if (draining) return;
    draining = true;
    log(`a newer copy has taken over: ${rooms.size + opening.size + warOpening} battle(s) play on here to their end (${Math.round(limitMs / 60000)} minutes at most)`);
    war.letGo();
    for (const ws of lobby.clients) ws.close(4002, 'moved');
    const end = Date.now() + limitMs;
    while (rooms.size + opening.size + warOpening > 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 250));
    log(rooms.size ? `${rooms.size} battle(s) still going when the time ran out: what their players earned so far is kept` : 'every battle here has ended');
  }

  return new Promise((ok) =>
    http.listen(port, () => {
      log(`Game server on port ${http.address().port}`);
      ok({ http, wss, war, warReady, port: http.address().port, room: () => [...rooms].at(-1) ?? null, rooms: () => [...rooms], drain, finish: () => Promise.all([...rooms].map((r) => r.finish())).then(() => Promise.all([telemetry.stop(), war.stop()])), close: () => new Promise((done) => { for (const r of rooms) r.close(); telemetry.stop(); war.stop(); wss.close(); lobby.close(); store?.close().catch(() => {}); http.close(done); }) });
    }),
  );
}

// Run as the game server. When Railway puts a new version up, it starts the
// new copy, sends every new visitor to it, and only then tells this one to stop
// (SIGTERM), giving it RAILWAY_DEPLOYMENT_DRAINING_SECONDS before it is cut
// off. Battles being fought here are played to their end in that time (drain,
// above); any still going when it runs out have what their players earned so
// far kept, as before.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Whatever goes wrong in one player's request or one battle, the server
  // stays up for everyone else: it is said in the log and the game goes on.
  process.on('unhandledRejection', (e) => console.error('Something went wrong (the server carries on):', e));
  process.on('uncaughtException', (e) => console.error('Something went wrong (the server carries on):', e));
  const server = await startServer();
  // (Ten seconds are kept back for saving what the players earned.)
  const allowed = Number(process.env.RAILWAY_DEPLOYMENT_DRAINING_SECONDS) || 0;
  let stopping = false;
  for (const sig of ['SIGTERM', 'SIGINT']) {
    process.on(sig, async () => {
      if (stopping) return;
      stopping = true;
      console.log(`${sig}: stopping (${allowed} seconds allowed)`);
      // (Ctrl+C on your own computer stops at once.)
      if (sig === 'SIGTERM' && allowed > 20) await server.drain((allowed - 10) * 1000);
      await Promise.race([server.finish(), new Promise((r) => setTimeout(r, 8000))]);
      process.exit(0);
    });
  }
}
