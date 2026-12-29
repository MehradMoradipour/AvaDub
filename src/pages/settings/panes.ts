import { text } from '../common/page';
import { byId, PANE_STORAGE_KEY } from '../common/ui';

const PANES = ['general', 'sound', 'models', 'keys', 'words', 'activity', 'help'] as const;
type Pane = (typeof PANES)[number];

function getPane(): Pane {
  const wanted = location.hash.slice(1) || localStorage.getItem(PANE_STORAGE_KEY);
  return PANES.find((pane) => pane === wanted) ?? 'general';
}

export function showPane(): void {
  const current = getPane();
  localStorage.setItem(PANE_STORAGE_KEY, current);
  for (const pane of PANES) {
    byId(`pane-${pane}`).hidden = pane !== current;
    const link = document.querySelector(`nav a[href="#${pane}"]`);
    if (pane === current) link?.setAttribute('aria-current', 'page');
    else link?.removeAttribute('aria-current');
  }
  const title = text().panes[current];
  byId('pane-title').textContent = title;
  document.title = `${title} · ${text().title}`;
}
