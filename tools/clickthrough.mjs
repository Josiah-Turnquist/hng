// Clicks through every menu screen and window in a real browser and fails if
// the page raised an error or the menus vanished. Nothing it presses leaves
// the menus or changes the account for good (no Ready for battle, practice,
// Dismiss, Delete or Sign out; a buy only where it is refused).
// Usage: node tools/clickthrough.mjs [outDir]   (outDir: a screenshot of each
// screen, and notes.json with the messages read along the way)
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';

const require = createRequire(import.meta.url);
const playwright = require('playwright');
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = process.argv[2] ? resolve(process.argv[2]) : null;
if (outDir) mkdirSync(outDir, { recursive: true });

const PORT = await new Promise((ok) => {
  const s = createServer().listen(0, () => {
    const p = s.address().port;
    s.close(() => ok(p));
  });
});
const server = spawn(process.execPath, ['server/main.mjs'], { cwd: root, env: { ...process.env, PORT: String(PORT), ALLOW_DEV_NAMES: '1', DATABASE_URL: '' }, stdio: ['ignore', 'pipe', 'pipe'] });
process.on('exit', () => server.kill()); // (also when something below throws)
let serverLog = '';
server.stdout.on('data', (d) => (serverLog += d));
server.stderr.on('data', (d) => (serverLog += d));
for (let i = 0; i < 100; i++) {
  if (
    await fetch(`http://localhost:${PORT}/api/config`).then(
      (r) => r.ok,
      () => false,
    )
  )
    break;
  await new Promise((r) => setTimeout(r, 200));
}

const browser = await playwright.chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
// The same chance each run (a fresh account's soldiers have random names and
// looks), so that two runs' pictures can be compared.
await page.addInitScript(() => {
  let n = 20261224;
  Math.random = () => (n = (Math.imul(n, 1103515245) + 12345) >>> 0) / 4294967296;
});
const problems = []; // what went wrong, each with the step it happened in
const notes = {}; // messages read along the way, to compare between runs
const masks = {}; // per screenshot: boxes that move by themselves (the 3D soldier, the war map)
let step = 'loading';
// Harmless here: with no database the server has nowhere to keep progress.
const harmless = (m) => /status of 503/.test(m.text()) && /\/api\/progress/.test(m.location()?.url || '');
page.on('pageerror', (e) => problems.push(`${step}: page error: ${e.message}`));
page.on('console', (m) => m.type() === 'error' && !harmless(m) && problems.push(`${step}: console error: ${m.text()} (${m.location()?.url || ''})`));

const wait = (ms = 350) => page.waitForTimeout(ms);
const count = (sel) => page.locator(sel).count();
const has = async (sel) => (await count(sel)) > 0;
const text = async (sel) => ((await has(sel)) ? (await page.locator(sel).first().textContent()).trim() : null);
const press = async (sel, n = 0) => {
  await page.locator(sel).nth(n).click({ timeout: 15000 });
  await wait();
};
const esc = async () => {
  await page.keyboard.press('Escape');
  await wait();
};
let shotN = 0;
const shot = async (name) => {
  if (!outDir) return;
  const file = `${String(++shotN).padStart(2, '0')}-${name}.png`;
  masks[file] = await page.evaluate(() =>
    [...document.querySelectorAll('.fe-stage, .wr-mapbox, .wr-clock, .wr-newslist, .wr-battle')].map((e) => e.getBoundingClientRect()).map((r) => [r.x, r.y, r.width, r.height].map(Math.round)),
  );
  await page.screenshot({ path: join(outDir, file), timeout: 120000 });
};
// The menus are still there, and no window is left behind a step that closed it.
const check = async (what, { window = false, screen = null } = {}) => {
  if (!(await has('.fe .fe-tabs')) || !(await has('.fe-main > *'))) problems.push(`${what}: the menus vanished`);
  if ((await has('.hx-dim')) !== window) problems.push(`${what}: a window was ${window ? 'expected' : 'left open'}`);
  if (screen && !(await has(`.fe-main.fe-${screen}`))) problems.push(`${what}: expected the ${screen} screen, found ${await page.locator('.fe-main').getAttribute('class')}`);
};
// Runs one step: its name for errors, its actions, a check after.
const run = async (name, fn, after = {}) => {
  step = name;
  try {
    await fn();
  } catch (e) {
    problems.push(`${name}: could not do it: ${e.message.split('\n')[0]}`);
    await esc();
  }
  await check(name, after);
};
const tab = (name) => press(`.fe-tabs button[data-screen="${name}"], .fe-icon[data-screen="${name}"]`);
// Opens a window with one press, takes its picture, and closes it with Esc.
const peek = (name, sel, n = 0) =>
  run(name, async () => {
    await press(sel, n);
    await shot(name);
    await esc();
  });

const t0 = Date.now();
await page.goto(`http://localhost:${PORT}/?dev=Clicker&audio=0`, { timeout: 300000 });
await page.waitForSelector('.fe-tabs', { timeout: 300000 });
await wait(3000);
console.log(`menus up in ${((Date.now() - t0) / 1000).toFixed(0)} s`);

// --- Heroes ---
await run('heroes', () => shot('heroes'));
const slots = await count('.hx-slots .hx-slot');
for (let i = 0; i < slots; i++) {
  await run(`slot ${i + 1}`, async () => {
    await press('.hx-slots .hx-slot', i);
    await shot(`slot-${i + 1}`);
    // The shop: each thing for sale, pressed once (a fresh account has no credits: refused).
    const sale = await count('.hx-win .hx-card.shop');
    for (let k = 0; k < Math.min(sale, 3); k++) {
      await press('.hx-win .hx-card.shop', k);
      (notes[`slot ${i + 1} shop`] ||= []).push(await page.locator('.hx-win .hx-card.shop .price').nth(k).textContent());
    }
    if (await has('.hx-win .hx-more')) {
      await press('.hx-win .hx-more');
      await shot(`slot-${i + 1}-locked`);
    }
    // The upgrade window for the gun he carries, with a few of its parts.
    if (await has('.hx-win .hx-cust')) {
      await press('.hx-win .hx-cust');
      await shot(`slot-${i + 1}-upgrades`);
      const parts = await count('.cs-slot:not([disabled])');
      for (let k = 0; k < parts; k++) {
        await press('.cs-slot:not([disabled])', k);
        const tiles = await count('.ctile');
        for (let j = 0; j < Math.min(tiles, 3); j++) {
          await press('.ctile', j);
          (notes[`slot ${i + 1} upgrades`] ||= []).push(await text('.cd-act'));
        }
      }
      await shot(`slot-${i + 1}-upgrades-last`);
    }
    // Closed three ways in turn: Esc, the cross, a click outside the window.
    const how = i % 3;
    if (how === 0) await esc();
    else if (how === 1) await press('.hx-win .x');
    else
      await page
        .locator('.hx-dim')
        .click({ position: { x: 4, y: 4 } })
        .then(() => wait());
  });
}
const badges = await count('.hx-badges .hx-badge');
for (let i = 0; i < badges; i++)
  await run(`badge ${i + 1}`, async () => {
    await press('.hx-badges .hx-badge', i);
    if (await has('.hx-win .hx-more')) await press('.hx-win .hx-more');
    await shot(`badge-${i + 1}`);
    await esc();
  });
// Windows opened with one press, pictured, and closed with Esc; one not
// offered is passed by (the tank is a tank crewman's only).
const WINDOWS = [
  ['tank', '.hx-icons button[title="Tank"]'],
  ['badges', '.hx-icons button[title="Badges"]'],
  ['uniform', '.hx-icons button[title="Uniform"]'],
  ['battle picker', '.ready-mission button'],
];
for (const [name, sel] of WINDOWS) if (await has(sel)) await peek(name, sel);
await run('next up and ribbons', async () => {
  if (await has('.hx-nx')) {
    await press('.hx-nx');
    await shot('track');
    await press('.hx-lv', 0);
    await press('.hx-win footer .hx-empty'); // back to all ribbons
  } else await press('.hx-ribbons');
  await shot('ribbons');
  await press('.hx-tile', (await count('.hx-tile')) - 1);
  await press('.hx-sel button'); // View progression
  await shot('ribbon-track');
  await press('.hx-win .ok');
});
await run('recruit panel', async () => {
  await press('.soldier-card.recruit');
  await press('.fe-modal .classes button', 1);
  await shot('recruit');
  await esc();
  await press('.soldier-card.recruit');
  await press('.fe-modal .cancel');
  if (await has('.fe-modal')) problems.push('recruit panel: still open after Cancel');
});
await run('rename, then Esc', async () => {
  const before = await text('.fe-nameplate h2');
  await press('.np-pen');
  await page.keyboard.type('X');
  await esc();
  if ((await text('.fe-nameplate h2')) !== before) problems.push('rename: Esc kept the change');
});
await run('roster filter', async () => {
  await press('.hx-filter button', 2);
  await press('.hx-filter button', 2);
});

// --- The old bugs: a window open while the tab changes; Esc after it has gone ---
await run(
  'window open, then another tab',
  async () => {
    await press('.hx-badges .hx-badge', 0);
    await tab('progression');
    await esc();
  },
  { window: false, screen: 'progression' },
);
await run(
  'a window closed, then Esc',
  async () => {
    await tab('heroes');
    await press('.hx-icons button[title="Uniform"]');
    await press('.hx-win .x');
    await esc();
    await esc();
  },
  { window: false, screen: 'heroes' },
);

// --- Generals: the shared war, as a watcher and (nudged in the page) as a general ---
await run(
  'generals',
  async () => {
    await tab('generals');
    await page.waitForSelector('.wr-map, .wr-new', { timeout: 30000 });
    await wait(1500);
    await shot('generals');
    if (await has('.wr-zoom button')) await press('.wr-zoom button[data-z="fit"]');
  },
  { screen: 'generals' },
);
await run(
  'generals: buy window',
  async () => {
    await tab('progression');
    // (Only the admins make generals, which needs a database: this page is told it is one.)
    await page.evaluate(() => Object.defineProperty(window.__app.lobby, 'general', { get: () => 'US', set() {}, configurable: true }));
    await tab('generals');
    await page.waitForSelector('.wr-add', { timeout: 30000 });
    await press('.wr-add');
    await shot('generals-buy');
    await esc();
    await press('.wr-add');
    if (await has('.wr-buy:not([disabled])')) {
      await press('.wr-buy:not([disabled])');
      await wait(1500);
      notes['generals buy'] = await text('.wr-hint');
    } else await esc();
  },
  { screen: 'generals' },
);

// --- Progression, settings and its pages, about, friends, account ---
await run(
  'progression',
  async () => {
    await tab('progression');
    await shot('progression');
    await press('.ps-row.on');
  },
  { screen: 'progression' },
);
await run(
  'settings',
  async () => {
    await tab('settings');
    await shot('settings');
    const pages = await count('.set-link');
    for (let i = 0; i < pages; i++) {
      await press('.set-link', i);
      const page1 = await text('.set-trail .here');
      await shot(`settings-${page1}`);
      const below = await count('.set-link');
      for (let k = 0; k < below; k++) {
        await press('.set-link', k);
        await shot(`settings-${page1}-${await text('.set-trail .here')}`);
        await esc();
      }
      await esc();
    }
  },
  { screen: 'settings' },
);
await run(
  'about',
  async () => {
    await tab('about');
    await shot('about');
  },
  { screen: 'about' },
);
if (await page.locator('.fe-friends').isVisible()) await peek('friends', '.fe-friends');
if (await page.locator('.fe-account').isVisible())
  await run('account (pressed once: it only asks)', async () => {
    await press('.fe-account');
    notes.account = await text('.fe-account');
    await shot('account');
    await wait(3300);
  });
await run(
  'back to heroes',
  async () => {
    await tab('heroes');
    await shot('heroes-again');
  },
  { screen: 'heroes' },
);

if (outDir) writeFileSync(join(outDir, 'notes.json'), JSON.stringify({ notes, masks }, null, 1));
await browser.close();
server.kill();
console.log(`${shotN} screenshots${outDir ? ` in ${outDir}` : ''}`);
if (problems.length) {
  console.log(`\n${problems.length} problem${problems.length > 1 ? 's' : ''}:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  if (process.env.SHOW_SERVER_LOG) console.log(serverLog);
  process.exit(1);
}
console.log('No page errors; the menus stayed up throughout.');
