// write a resolved theme onto <html> — CSS custom properties + the `dark` class.
import { cssVars, type ResolvedTheme } from './resolve.ts';

let applied = new Set<string>();

export function applyTheme(theme: ResolvedTheme, root: HTMLElement = document.documentElement) {
  const vars = cssVars(theme);
  for (const v of applied) if (!(v in vars)) root.style.removeProperty(v);
  for (const [k, v] of Object.entries(vars)) root.style.setProperty(k, v);
  applied = new Set(Object.keys(vars));
  const dark = theme.appearance === 'dark';
  if (root.classList.contains('dark') === dark) return;
  root.classList.toggle('dark', dark);
  // macOS sometimes leaves a layer of system glass in the old appearance. Reading the layout between the two lines
  // drops every layer, so that new ones are built before the next frame.
  root.dataset.reglaze = '';
  void root.offsetHeight;
  delete root.dataset.reglaze;
}
