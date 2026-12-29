import './receipts.css';
import { connectPicker, useFiles } from './add.ts';
import { onSignIn } from './api.ts';
import { batchView } from './batch.ts';
import { categoriesView } from './categories.ts';
import { detailView, editView } from './detail.ts';
import { byId, message } from './dom.ts';
import { fitKeyboard } from './keyboard.ts';
import { refreshList, refreshMerchants, showList, shownPeriod, startList } from './list.ts';
import { merchantsView, settingsView, trashView } from './manage.ts';
import { onSaved, sendWaiting } from './queue.ts';
import { readWaiting } from './reader.ts';
import { reviewView } from './review.ts';
import { go, startRouter } from './router.ts';
import { savedView } from './saved.ts';
import { lockScroll } from './scroll-lock.ts';
import { spendingView } from './spending.ts';
import { onDraft, readDrafts } from './store.ts';

const RETRY = 30_000;

const dock = document.querySelector<HTMLElement>('.dock')!;
fitKeyboard();
lockScroll();

let signedIn = true;
let refused = new URLSearchParams(location.search).get('refused');

function showStatus(): void {
  let text = '';
  if (refused === '403') text = 'This account cannot use Receipts.';
  else if (refused) text = 'Receipts sign-in is not set up yet.';
  else if (!navigator.onLine) text = 'Offline. New receipts wait on this device.';
  else if (!signedIn) text = 'Sign in to see and upload receipts.';
  byId('status').textContent = text;
  byId('sign-in').hidden = signedIn || !navigator.onLine;
  dock.toggleAttribute('data-quiet', !text);
}

onSignIn((ok) => {
  if (ok) refused = null;
  signedIn = ok;
  showStatus();
});
onSaved(() => {
  void refreshMerchants();
  if (!byId('list').hidden) void refreshList();
});

/** Continues whatever was interrupted: reading, uploading, and showing the newest list. */
function resume(): void {
  showStatus();
  if (document.hidden) return;
  void readWaiting();
  void sendWaiting();
}

function route(query: URLSearchParams) {
  const receipt = query.get('receipt');
  if (receipt) return query.has('edit') ? editView(receipt) : detailView(receipt);
  const draft = query.get('draft');
  if (draft) return reviewView(draft, query.has('batch'));
  const saved = query.get('saved');
  if (saved) return savedView(saved);
  const page = query.get('page');
  if (page === 'batch') return batchView();
  if (page === 'spending') return spendingView(query);
  if (page === 'categories') return categoriesView();
  if (page === 'merchants') return merchantsView();
  if (page === 'trash') return trashView();
  return page === 'settings' ? settingsView() : null;
}

connectPicker(byId<HTMLInputElement>('add'));
byId('open-spending').addEventListener('click', () => {
  const period = shownPeriod();
  go(`page=spending${period ? `&period=${period}` : ''}`);
});
byId('open-settings').addEventListener('click', () => go('page=settings'));
byId('receipts-link').addEventListener('click', (event) => {
  event.preventDefault();
  if (location.search) go('');
  else byId('list-scroll').scrollTo({ top: 0, behavior: 'smooth' });
});

// On a computer, receipts can be dropped anywhere on the list.
window.addEventListener('dragover', (event) => event.preventDefault());
window.addEventListener('drop', (event) => {
  event.preventDefault();
  const files = [...(event.dataTransfer?.files ?? [])];
  if (files.length && !byId('list').hidden && !document.querySelector('dialog[open]')) void useFiles(files);
});

startList();
startRouter({ route, showList });
void refreshMerchants();
showStatus();

readDrafts().then(resume, (error) => {
  byId('status').textContent = `This device can't store new receipts. ${message(error)}`;
  dock.removeAttribute('data-quiet');
});
window.addEventListener('online', resume);
window.addEventListener('offline', showStatus);
document.addEventListener('visibilitychange', () => {
  resume();
  if (!document.hidden && !byId('list').hidden) void refreshList();
});
let waiting = false;
const countWaiting = async () => (waiting = (await readDrafts()).some((d) => d.state === 'saving'));
onDraft(() => void countWaiting());
void countWaiting().catch(() => {});
setInterval(() => {
  if (waiting && navigator.onLine) resume();
}, RETRY);

if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register('/receipts/sw.js').catch(() => {});
