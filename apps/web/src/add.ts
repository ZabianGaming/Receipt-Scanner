import { byId, choose, h, message, openSheet } from './dom.ts';
import { newDraft, openFiles } from './import.ts';
import { changePictures, readWaiting } from './reader.ts';
import { go } from './router.ts';
import { addDrafts } from './store.ts';

/** Opens the camera or file picker. Must be called directly from a tap, or iOS ignores it. */
function pick(input: HTMLInputElement): Promise<File[]> {
  return new Promise((resolve) => {
    input.value = '';
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Adds pictures as new receipts, or to the receipt being reviewed. */
export async function addPictures(draftId?: string): Promise<void> {
  const choice = await choose(draftId ? 'Add picture' : 'Add receipt', '', [
    { label: 'Take photo', icon: 'r-camera' },
    { label: 'Choose files', note: 'Photos, scans or PDFs', icon: 'file-text' },
  ]);
  if (choice === null) return;
  const files = await pick(byId<HTMLInputElement>(choice === 0 ? 'take-photo' : 'choose-files'));
  if (files.length) await useFiles(files, draftId);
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
