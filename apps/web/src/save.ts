import { h } from './dom.ts';

/** Offers the share sheet on phones, where "Save to Files" and "Save Image" are. Downloads elsewhere. */
export async function saveFiles(files: File[]): Promise<void> {
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files })) {
    try {
      await navigator.share({ files });
      return;
    } catch (error) {
      // Closing the sheet is fine. Anything else, such as waiting too long after the tap, falls back to a download.
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  for (const file of files) {
    const url = URL.createObjectURL(file);
    h('a', { href: url, download: file.name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}
