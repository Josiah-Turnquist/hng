import { ICONS } from '../icons.js';
import { el } from './common.js';

// A window over the screen: { box, body, foot, close, shut }. Esc or the cross
// closes it, and the screen behind is drawn afresh.
// Only one at a time: opening one shuts the last (ctx.shutWindow).
export function openWindow(ctx, title, { sub = '', cls = '' } = {}) {
  const { main } = ctx;
  ctx.shutWindow?.();
  main.querySelector('.hx-dim')?.remove();
  const dim = el('div', 'hx-dim');
  dim.innerHTML = `<div class="hx-win ${cls}"><header><h2></h2><span class="hx-sub"></span><button class="x" title="Close">${ICONS.close}</button></header><div class="hx-wb"></div><footer><button class="ok">OK</button></footer></div>`;
  dim.querySelector('h2').textContent = title;
  dim.querySelector('.hx-sub').textContent = sub;
  dim.style.setProperty('--at', `${main.scrollTop}px`);
  main.appendChild(dim);
  const onKey = (e) => {
    // (The window is gone, taken away with the screen: its key goes too.)
    if (!dim.isConnected) return shut();
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  };
  // Takes the window and its Esc key away, without drawing the screen again.
  const shut = () => {
    window.removeEventListener('keydown', onKey, true);
    dim.remove();
    if (ctx.shutWindow === shut) ctx.shutWindow = null;
  };
  const close = () => {
    shut();
    ctx.show(ctx.screen);
  };
  ctx.shutWindow = shut;
  window.addEventListener('keydown', onKey, true);
  dim.querySelector('.x').addEventListener('click', close);
  dim.querySelector('.ok').addEventListener('click', close);
  dim.addEventListener('click', (e) => e.target === dim && close());
  return { box: dim.querySelector('.hx-win'), body: dim.querySelector('.hx-wb'), foot: dim.querySelector('footer'), close, shut, title: (t) => (dim.querySelector('h2').textContent = t) };
}
