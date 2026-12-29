import { byId, choose, h, icon, message, openSheet } from './dom.ts';
import { newDraft, openFiles } from './import.ts';
import { changePictures, readWaiting } from './reader.ts';
import { go } from './router.ts';
import { addDrafts } from './store.ts';

/**
 * Makes a file control add pictures as new receipts, or to the receipt being reviewed.
 * It must be tapped itself. iOS ignores a script that opens a picker after the tap has ended.
 */
export function connectPicker(input: HTMLInputElement, draftId?: string): HTMLInputElement {
  input.addEventListener('change', () => {
    const files = [...(input.files ?? [])];
    // Choosing the same file again has to count as a change.
    input.value = '';
    if (files.length) void useFiles(files, draftId);
  });
  return input;
}

/** A button that adds a new receipt. It holds its own file control, see above. */
export const scanButton = (label: string, className: string): HTMLLabelElement =>
  h('label', { class: `picker ${className}` }, connectPicker(h('input', { type: 'file', accept: byId<HTMLInputElement>('add').accept, multiple: true })), icon('r-camera'), label);

/** Several files at once are one receipt each. They are stored one by one, because photos are large. */
async function addBatch(files: File[], onFile: (number: number) => void): Promise<string[]> {
  const problems: string[] = [];
  let added = 0;
  for (const [i, file] of files.entries()) {
    onFile(i + 1);
    const { pages: opened, problems: own } = await openFiles([file]);
    problems.push(...own);
    if (!opened.length) continue;
    await addDrafts([newDraft(opened.map(({ page }) => page))], opened.map(({ page, image }) => ({ id: page.imageId, content: image })));
    added += 1;
  }
  if (added) showBatch();
  return problems;
}

function showBatch(): void {
  void navigator.storage?.persist?.();
  void readWaiting();
  go('page=batch', { replace: !byId('page').hidden });
}

export async function useFiles(files: File[], draftId?: string): Promise<void> {
  const busyText = h('p', { role: 'status' }, files.length > 1 ? `Opening ${files.length} files` : 'Opening the file');
  const busy = openSheet('Opening…', () => [busyText]);
  try {
    if (!draftId && files.length > 1) {
      const problems = await addBatch(files, (number) => (busyText.textContent = `Opening file ${number} of ${files.length}`));
      busy.close();
      if (problems.length) await choose("Some files couldn't be opened", problems.join('\n'), [{ label: 'OK' }]);
      return;
    }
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
    // A PDF with several pages.
    if (!together) {
      const answer = await choose(`${pages.length} pages`, 'What do they show?', [
        { label: 'One receipt', note: 'A long receipt in sections, or both sides', icon: 'receipt' },
        { label: `${pages.length} separate receipts`, icon: 'layers' },
      ]);
      if (answer === null) return;
      together = answer === 0;
    }
    const drafts = together ? [newDraft(pages)] : pages.map((page, i) => newDraft([page], i));
    await addDrafts(drafts, images);
    if (!together) return showBatch();
    void navigator.storage?.persist?.();
    void readWaiting();
    // From another receipt's screen, the new one takes its place, so going back leads to the list.
    go(`draft=${drafts[0]!.id}`, { replace: !byId('page').hidden });
  } catch (error) {
    busy.close();
    const full = error instanceof DOMException && error.name === 'QuotaExceededError';
    await choose("This receipt couldn't be added", full ? 'This device has no room left for new receipts.' : message(error), [{ label: 'OK' }]);
  }
}
