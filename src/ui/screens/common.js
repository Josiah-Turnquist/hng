// What the menu screens share that is not state: the tanks each army's crewmen
// may take, the page helpers, and the army a staged battle is fought against.
import { FACTIONS } from '../../weapons/defs.js';

export const TANKS = {
  US: [
    ['m5a1_stuart', 'M5A1 Stuart', 'Light tank, 37 mm gun, fast. Four crew.'],
    ['m4a1_sherman', 'M4A1 Sherman', 'Medium tank, 75 mm gun, gyrostabilized. Five crew.'],
  ],
  GE: [
    ['panzer4_h', 'Panzer IV Ausf. H', 'Medium tank, long 75 mm gun, 80 mm front. Five crew.'],
    ['tiger1', 'Tiger I', 'Heavy tank, 88 mm gun, 100 mm front, slow to turn. Five crew.'],
  ],
  SU: [
    ['t34_76', 'T-34/76', 'Medium tank, 76 mm gun, sloped armor, wide tracks. Four crew.'],
    ['t34_85', 'T-34-85', 'Medium tank, 85 mm gun in a three-man turret. Five crew.'],
  ],
};

export const el = (tag, cls, html) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html !== undefined) e.innerHTML = html;
  return e;
};
export const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const fmt = (n) => Math.round(n).toLocaleString('en-US');

export const enemyOf = (f, chosen) => (chosen && chosen !== f && FACTIONS[chosen] ? chosen : f === 'GE' ? 'US' : 'GE');
