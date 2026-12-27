import { choose, h, icon, message, openSheet } from './dom.ts';
import { newDraft, openFiles } from './import.ts';
import { changePictures, readWaiting } from './reader.ts';
import { go } from './router.ts';
import { addDrafts } from './store.ts';

/** Adds pictures as new receipts, or to the receipt being reviewed. */
export function addPictures(draftId?: string): void {
  // Each row is a native file control. iOS ignores a script that opens a picker after the tap has ended.
  const source = (label: string, note: string, symbol: string, props: Record<string, unknown>, close: () => void) => {
    const input = h('input', { type: 'file', ...props });
    input.addEventListener('change', () => {
      const files = [...(input.files ?? [])];
      close();
      if (files.length) void useFiles(files, draftId);
    });
    return h('label', { class: 'sheet-action file-action' }, input, icon(symbol), h('span', { class: 'row-copy' }, label, note && h('span', { class: 'row-meta' }, note)));
  };
  // The sheet stays open behind the picker, so cancelling returns to it.
  openSheet(draftId ? 'Add picture' : 'Add receipt', (close) => [
    h('div', { class: 'settings-actions' },
      source('Take photo', '', 'r-camera', { accept: 'image/*', capture: 'environment' }, close),
      source('Choose files', 'Photos, scans or PDFs', 'file-text', { accept: 'image/*,.heic,.heif,application/pdf', multiple: true }, close)),
  ]);
}

export async function useFiles(files: File[], draftId?: string): Promise<void> {
  const busy = openSheet('Opening…', () => [h('p', { role: 'status' }, files.length > 1 ? `Opening ${files.length} files` : 'Opening the file')]);
  try {
    const { pages: opened, problems } = await openFiles(files);
    const pages = opened.map(({ page }) => page);
    const images = opened.map(({ page, image }) => ({ id: page.imageId, content: image }));
    busy.close();
    if (problems.length) await choose("Some files couldn't be opened", problems.join('\n'), [{ label: 'OK' }]);
    if (!pages.length) return;
    if (draftId) {
      await changePictures(draftId, (draft) => void draft.pages.push(...pages), images);
      return;
    }
    let together = pages.length === 1;
    if (!together) {
      const answer = await choose(`${pages.length} pictures`, 'What do they show?', [
        { label: 'One receipt', note: 'A long receipt in sections, or both sides', icon: 'receipt' },
        { label: `${pages.length} separate receipts`, icon: 'layers' },
      ]);
      if (answer === null) return;
      together = answer === 0;
    }
    const drafts = together ? [newDraft(pages)] : pages.map((page, i) => newDraft([page], i));
    await addDrafts(drafts, images);
    void navigator.storage?.persist?.();
    void readWaiting();
    if (together) go(`draft=${drafts[0]!.id}`);
  } catch (error) {
    busy.close();
    const full = error instanceof DOMException && error.name === 'QuotaExceededError';
    await choose("This receipt couldn't be added", full ? 'This device has no room left for new receipts.' : message(error), [{ label: 'OK' }]);
  }
}
