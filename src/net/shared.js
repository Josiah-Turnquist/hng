// One way to share a list between the game server and the browsers. A fact
// both sides must agree on (who is in the battle, the scoreboard, the weapons
// on the ground, the enemies a side has marked) is declared once: the server
// says how to make it, the browser says what to do with it, and this module
// does the rest. Each check the server makes the list, and sends it to those
// it is for only when it differs from what each of them was last sent. A
// player joining or coming back is sent every list at once.
//
// On the server (room.js):
//   const lists = new SharedLists({ send, game: () => g, audience: () => [[client, team], ...] })
//   lists.add(key, { make(game, team) -> the message, per: 'all' | 'team', every: steps between checks, hint })
//     (key: the message's k; make: what goes in it; per 'team': each side gets
//     its own, made for it. hint(game, team): a short text that changes
//     whenever the list needs sending again, for a list that is dearer to make
//     than to tell apart, or whose message has a clock in it: with a hint, the
//     list is made only when the hint has changed, and is then sent)
//   lists.check(tick)          // each step: the lists due a check
//   lists.check(tick, true)    // every list now (someone joined or left)
//   lists.welcome(client, team)  // every list, to a player joining or back
//   lists.forget(client)       // gone
//
// In the browser (online.js):
//   const lists = new ListReader();
//   lists.on(key, (message) => ...)   // each time that list comes (and at once,
//                                     // if it came before anyone asked for it)
//   lists.take(message) -> true if it was a list someone asked for
//   lists.keep(message)        // one nobody asked for yet: kept for on()

// The messages that are not lists (net/protocol.js): no list may take their key.
const NOT_LISTS = new Set(['w', 's', 'a', 'n', 't', 'g', 'x', 'o', 'i', 'h', 'l']);

export class SharedLists {
  constructor({ send, game, audience }) {
    this.send = send;
    this.game = game;
    this.audience = audience;
    this.lists = [];
    this.sent = new Map(); // client -> Map(key -> what he was last sent: the text, or the hint)
  }

  add(key, { make, per = 'all', every = 6, hint = null }) {
    if (typeof key !== 'string' || NOT_LISTS.has(key) || this.lists.some((l) => l.key === key)) throw new Error(`A list can't be called ${key}`);
    if (per !== 'all' && per !== 'team') throw new Error(`A list is for 'all' or 'team', not ${per}`);
    this.lists.push({ key, make, per, every: Math.max(1, every | 0), hint });
    return this;
  }

  // The message of a list for one side (team: null for a list for everyone), as text.
  _text(l, team) {
    return JSON.stringify({ ...l.make(this.game(), team), k: l.key });
  }

  // What tells two versions of a list apart: its hint, or else the text itself.
  _mark(l, team) {
    return l.hint ? 'h' + l.hint(this.game(), team) : this._text(l, team);
  }

  check(tick, all = false) {
    for (const l of this.lists) {
      if (!all && tick % l.every !== 0) continue;
      // Made once for each side (or once for everyone), and only when someone has to have it.
      const made = new Map(); // team -> { mark, text }
      for (const [client, team] of this.audience()) {
        const side = l.per === 'team' ? team : null;
        let m = made.get(side);
        if (!m) made.set(side, (m = { mark: this._mark(l, side), text: null }));
        const sent = this._sentTo(client);
        if (sent.get(l.key) === m.mark) continue;
        m.text ??= l.hint ? this._text(l, side) : m.mark;
        sent.set(l.key, m.mark);
        this.send(client, m.text);
      }
    }
  }

  welcome(client, team) {
    const sent = new Map();
    this.sent.set(client, sent);
    for (const l of this.lists) {
      const side = l.per === 'team' ? team : null;
      const mark = this._mark(l, side);
      sent.set(l.key, mark);
      this.send(client, l.hint ? this._text(l, side) : mark);
    }
  }

  forget(client) {
    this.sent.delete(client);
  }

  _sentTo(client) {
    let s = this.sent.get(client);
    if (!s) this.sent.set(client, (s = new Map()));
    return s;
  }
}

export class ListReader {
  constructor() {
    this.handlers = new Map();
    this.waiting = new Map(); // key -> the latest message nobody had asked for yet
  }

  on(key, handler) {
    this.handlers.set(key, handler);
    const m = this.waiting.get(key);
    if (m) {
      this.waiting.delete(key);
      handler(m);
    }
    return this;
  }

  take(m) {
    const h = m && this.handlers.get(m.k);
    if (!h) return false;
    h(m);
    return true;
  }

  keep(m) {
    if (m && typeof m.k === 'string' && !NOT_LISTS.has(m.k)) this.waiting.set(m.k, m);
  }
}
