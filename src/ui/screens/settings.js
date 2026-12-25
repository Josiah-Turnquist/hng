// The Settings screen: the settings pages (settingsView.js), which Esc goes
// back through (ctx.view.back).
import { SettingsView } from '../settingsView.js';
import { el } from './common.js';

export function settings(ctx) {
  const { main, app } = ctx;
  const p = el('div', 'fe-panel fe-settings-box');
  main.appendChild(p);
  ctx.view = new SettingsView(p, app, { root: 'home' });
}
