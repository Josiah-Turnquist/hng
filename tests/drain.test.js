// A new version of the game going up must not cut off the battles being
// fought: the old copy of the server plays them to their end, while the war,
// the menus and every new battle go to the new copy.
import test from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';
import { startServer } from '../server/main.mjs';
import { signInChecker } from '../src/server/auth.js';
import { PROTOCOL_VERSION } from '../src/net/protocol.js';
import { WarService } from '../src/server/warService.js';

const check = signInChecker({ jwksUrl: null, allowDevNames: true });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const hello = (name) => ({ k: 'h', v: PROTOCOL_VERSION, dev: name, soldier: { faction: 'US', cls: 'infantry' } });

const open = [];
function connect(port, path = '/play') {
  const ws = new WebSocket(`ws://localhost:${port}${path}`);
  open.push(ws);
  const inbox = [];
  ws.on('error', () => {});
  ws.on('message', (d) => inbox.push(JSON.parse(String(d))));
  const next = async (want, ms = 60000) => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(20)) {
      const i = inbox.findIndex(want);
      if (i >= 0) return inbox.splice(i, 1)[0];
    }
    throw new Error('no such message');
  };
  const closed = new Promise((ok) => ws.on('close', (code) => ok(code)));
  return new Promise((ok) => ws.on('open', () => ok({ ws, inbox, next, send: (m) => ws.send(JSON.stringify(m)), closed })));
}

test('a server told to make way plays its battles on, and takes nobody new', async () => {
  const srv = await startServer({ threads: false, port: 0, battleSize: 4, check, log: () => {} });
  try {
    const a = await connect(srv.port);
    a.send(hello('Able'));
    await a.next((m) => m.k === 'w');
    const menus = await connect(srv.port, '/lobby');
    menus.send({ k: 'h', v: PROTOCOL_VERSION, dev: 'Able' });
    await wait(200);

    let done = false;
    const drained = srv.drain(20000).then(() => (done = true));
    // His menu connection is closed (his browser opens it again, on the new copy)...
    assert.equal(await menus.closed, 4002);
    // ...and one that turns up here all the same is sent on its way.
    const late = await connect(srv.port, '/lobby');
    assert.equal(await late.closed, 4002);
    // Nobody new gets into a battle here.
    const b = await connect(srv.port);
    b.send(hello('Baker'));
    const x = await b.next((m) => m.k === 'x', 5000);
    assert.match(x.why, /being updated/);
    // The battle being fought goes on: snapshots keep coming, a second later too.
    a.inbox.length = 0;
    await wait(1000);
    const snaps = a.inbox.filter((m) => m.k === 's').length;
    assert.ok(snaps > 15, `the battle goes on (${snaps} snapshots in a second)`);
    assert.equal(done, false, 'the server waits while a battle is being fought');
    assert.equal(srv.rooms().length, 1);

    // When its last battle has closed, the server is done.
    srv.rooms()[0].close();
    await drained;
    assert.equal(done, true);
  } finally {
    for (const ws of open.splice(0)) ws.terminate();
    await srv.close();
  }
});

test('a server told to make way stops waiting when its time is up', async () => {
  const srv = await startServer({ threads: false, port: 0, battleSize: 4, check, log: () => {} });
  try {
    const a = await connect(srv.port);
    a.send(hello('Able'));
    await a.next((m) => m.k === 'w');
    const t0 = Date.now();
    await srv.drain(1500);
    assert.ok(Date.now() - t0 >= 1400 && Date.now() - t0 < 6000);
    assert.equal(srv.rooms().length, 1, 'the battle is still there, to have its rewards kept');
    await srv.finish();
    assert.equal(srv.rooms().length, 0);
  } finally {
    for (const ws of open.splice(0)) ws.terminate();
    await srv.close();
  }
});

test('a war let go to a newer copy of the server is never saved over it', async () => {
  let saves = 0;
  const store = { loadWar: async () => null, saveWar: async () => void saves++, generals: async () => [] };
  const w = new WarService({ store, log: () => {} });
  await w.start();
  await w.save();
  assert.equal(saves, 1);
  w.letGo();
  await w.save();
  await w.stop();
  assert.equal(saves, 1, 'no save after it was let go');
});
