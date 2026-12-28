import type { MerchantSummary } from '@receipts/api/types';
import { api } from './api.ts';
import { byId, h, icon, message } from './dom.ts';
import { readCache, writeCache } from './store.ts';

/** A full-page screen that covers the list. */
export interface View {
  title: string;
  /** Shows the title in the top bar, for screens without their own heading. */
  barTitle?: boolean;
  /** Buttons at the right of the top bar. */
  actions?: Node[];
  nodes: Node[];
  /** Buttons that stay above the tabs while the rest scrolls. */
  footer?: Node;
  /** Called when the screen is left. */
  leave?: () => void;
}

type Route = (query: URLSearchParams) => Promise<View> | null;

let route: Route = () => null;
let showList: (query: URLSearchParams) => void = () => {};
let current: View | undefined;
let version = 0;
let depth = 0;
let listScroll = 0;

const query = () => new URLSearchParams(location.search);

/** Opens an address within Receipts, such as "receipt=…". An empty one is the list. */
export function go(search: string, { replace = false } = {}): void {
  if (byId('page').hidden) listScroll = byId('list-scroll').scrollTop;
  if (!replace) depth += 1;
  history[replace ? 'replaceState' : 'pushState']({ depth }, '', '/receipts/' + (search ? '?' + search : ''));
  void render();
}

/** Returns to the previous screen, or to the list when this was opened directly. */
export function back(): void {
  if (depth > 0) history.back();
  else go('', { replace: true });
}

/** Shows the current address again, for example after its receipt changed. */
export async function render(): Promise<void> {
  const mine = ++version;
  const page = byId('page');
  const list = byId('list');
  const opening = route(query());
  if (!opening) {
    current?.leave?.();
    current = undefined;
    const returning = list.hidden;
    page.hidden = true;
    page.replaceChildren();
    list.hidden = false;
    document.title = 'Atlas Receipts';
    showList(query());
    if (returning) {
      byId('list-scroll').scrollTop = listScroll;
      byId('list-title').focus({ preventScroll: true });
    }
    return;
  }
  if (!list.hidden) listScroll ||= byId('list-scroll').scrollTop;
  let view: View;
  try {
    view = await opening;
  } catch (error) {
    view = { title: 'Receipts', nodes: [h('div', { class: 'body' }, h('p', { role: 'alert' }, message(error)), h('button', { type: 'button', class: 'outline', onclick: () => void render() }, 'Try again'))] };
  }
  if (mine !== version) {
    view.leave?.();
    return;
  }
  current?.leave?.();
  current = view;
  document.title = `${view.title} · Atlas Receipts`;
  page.replaceChildren(
    h('header', { class: `bar${view.barTitle ? ' titled' : ''}` }, h('button', { type: 'button', class: 'plain back', onclick: back }, icon('chevron-left'), 'Receipts'), view.barTitle ? h('h1', {}, view.title) : h('span', { class: 'space' }), h('div', { class: 'bar-actions' }, ...(view.actions ?? []))),
    h('div', { class: 'page-scroll' }, ...view.nodes),
    ...(view.footer ? [view.footer] : []),
  );
  list.hidden = true;
  page.hidden = false;
  page.setAttribute('aria-label', view.title);
  page.focus({ preventScroll: true });
}

export function startRouter(options: { route: Route; showList: (query: URLSearchParams) => void }): void {
  ({ route, showList } = options);
  history.scrollRestoration = 'manual';
  depth = (history.state as { depth?: number } | null)?.depth ?? 0;
  history.replaceState({ depth }, '');
  window.addEventListener('popstate', (event) => {
    depth = (event.state as { depth?: number } | null)?.depth ?? 0;
    for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) dialog.close();
    void render();
  });
  void render();
}

/** The owner's merchants, from the saved copy when offline. */
export async function loadMerchants(): Promise<MerchantSummary[]> {
  const merchants = await api.merchants();
  await writeCache('merchants', merchants);
  return merchants;
}
export const savedMerchants = async (): Promise<MerchantSummary[]> => (await readCache<MerchantSummary[]>('merchants')) ?? [];
