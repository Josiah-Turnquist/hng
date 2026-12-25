// The shared lists a game server sends one player (net/shared.js), for tests
// that stand in for the server with a battle of their own: the same lists as
// a room declares (server/room.js battleLists), for one player on `team`.
//
//   const lists = playerLists(srv, team, (message) => ...)
//   lists.first()      // every list, as a player joining gets them: [message, ...]
//   lists.check(tick)  // after each step: those that changed go to the callback
import { SharedLists } from '../../src/net/shared.js';
import { battleLists } from '../../src/server/room.js';

export function playerLists(srv, team, deliver) {
  let to = deliver;
  const lists = battleLists(new SharedLists({ send: (_, text) => to(JSON.parse(text)), game: () => srv, audience: () => [[0, team]] }));
  return {
    first() {
      const out = [];
      to = (m) => out.push(m);
      lists.welcome(0, team);
      to = deliver;
      return out;
    },
    check: (tick) => lists.check(tick),
  };
}
