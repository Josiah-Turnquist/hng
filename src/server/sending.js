// What each player is sent of the battle, 30 times a second (server/room.js).
// Every player gets his own snapshot (net/protocol.js), and in it only the
// soldiers whose row changed since the last one he was sent: a dead man or a
// bot standing at his post is sent once, not 30 times a second. The
// connection delivers every message, in order, so his browser can fill in
// the ones left out from the snapshot before (net/protocol.js readSnapshot).
// A player joining or coming back has no snapshot before: he gets every row.
//
//   const sending = new Sending(game)
//   sending.begin(tick, { events, sent, full })    // once a snapshot: the parts everyone shares
//   sending.textFor(memory, soldier, ack) -> text  // each player's own; memory: { rows: null } at first,
//                                                  // and again when he joins or comes back
import { soldierRow, vehicleRows, pointRows, clockOf } from '../net/protocol.js';

export class Sending {
  constructor(game) {
    this.g = game;
  }

  begin(tick, { events = [], sent = null, full = true } = {}) {
    const g = this.g;
    // Each soldier's row, as text, made once for everyone.
    this.rows = g.soldiers.map((x) => ({ x, id: x.id, text: JSON.stringify(soldierRow(x)) }));
    this.ids = new Set(this.rows.map((r) => r.id));
    this.head = `{"k":"s","t":${tick},"tm":${Math.round(g.time * 1000)},"s":[`;
    this.tail = `,"v":${JSON.stringify(vehicleRows(g, sent, full))},"p":${JSON.stringify(pointRows(g))},"m":${JSON.stringify(clockOf(g))},"e":${JSON.stringify(events)}${sent ? `,"vf":${full ? 1 : 0}` : ''}`;
  }

  // One player's snapshot: his own row always, and every other row that is
  // not the same as the one he was last sent. memory.rows: what he was last
  // sent of each soldier (null: nothing yet, so every row goes).
  textFor(memory, me, ack) {
    const fresh = !memory.rows;
    const sentRows = (memory.rows ??= new Map());
    const out = [];
    for (const r of this.rows) {
      if (!fresh && r.x !== me && sentRows.get(r.id) === r.text) continue;
      sentRows.set(r.id, r.text);
      out.push(r.text);
    }
    // Soldiers gone from the battle: his browser is told to forget them.
    const gone = [];
    for (const id of sentRows.keys())
      if (!this.ids.has(id)) {
        sentRows.delete(id);
        gone.push(id);
      }
    return `${this.head}${out.join(',')}]${fresh ? '' : ',"sd":1'}${gone.length ? `,"h":[${gone.join(',')}]` : ''}${this.tail},"a":${ack | 0}}`;
  }
}
