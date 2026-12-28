import { openPicture, previewPicture, rotatePicture, type CropBox, type Rotation } from '@receipts/image-processing';
import { h, icon, iconButton } from './dom.ts';

function openFull(label: string, className: string, content: (close: () => void) => Node[]): HTMLDialogElement {
  const dialog = h('dialog', { class: `full ${className}`, 'aria-label': label });
  dialog.append(...content(() => dialog.close()));
  dialog.addEventListener('close', () => dialog.remove());
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export interface ShownPicture {
  src: string;
  width: number | null | undefined;
  height: number | null | undefined;
}

/**
 * Shows pictures on the whole screen. A tap zooms in to that spot, and pinching works too.
 * `sharper` replaces a quick, small picture once it is ready.
 */
export function openViewer(pictures: (ShownPicture & { sharper?: Promise<ShownPicture> })[]): void {
  const area = h('div', { class: 'viewer' }, ...pictures.map(({ sharper, src, width, height }, i) => {
    // Decoded together with the page, because a picture that is decoded later flashes.
    const quick = h('img', { decoding: 'sync', src, width, height, alt: `Receipt picture ${i + 1}` });
    sharper?.then(async (sharp) => {
      const image = h('img', { src: sharp.src, alt: '' });
      await image.decode();
      quick.after(image);
    }).catch(() => {});
    return h('div', { class: 'viewer-picture' }, quick);
  }));
  const enhance = h('button', { type: 'button', class: 'plain', 'aria-pressed': 'false', onclick: () => {
    enhance.setAttribute('aria-pressed', String(area.toggleAttribute('data-enhance')));
    enhance.textContent = area.hasAttribute('data-enhance') ? 'Normal contrast' : 'More contrast';
  } }, 'More contrast');
  area.addEventListener('click', (event) => {
    const image = event.target;
    if (!(image instanceof HTMLImageElement)) return;
    const before = image.getBoundingClientRect();
    const x = (event.clientX - before.left) / before.width;
    const y = (event.clientY - before.top) / before.height;
    area.toggleAttribute('data-zoom');
    const after = image.getBoundingClientRect();
    area.scrollBy(after.left + x * after.width - event.clientX, after.top + y * after.height - event.clientY);
  });
  openFull('Receipt picture', '', (close) => [h('div', { class: 'bar' }, enhance, h('span', { class: 'space' }), h('button', { type: 'button', class: 'plain', autofocus: true, onclick: close }, 'Done')), area]);
}

/** A small picture that opens on the whole screen, once it has a source. */
export function pictureTile(label: string, src: string | undefined, onclick: () => void): HTMLButtonElement {
  return h('button', { type: 'button', class: 'page-tile', 'aria-label': label, disabled: !src, onclick },
    src && h('img', { src, alt: '' }), h('span', { class: 'expand' }, icon('r-expand')));
}

/** The small picture of the last reviewed receipt, for the screen after saving. */
let kept: { id: string; blob: Blob } | undefined;
export const keepPicture = (id: string, blob: Blob): void => void (kept = { id, blob });
export const keptPicture = (id: string): Blob | undefined => (kept?.id === id ? kept.blob : undefined);

const HANDLES = [[0, 0], [0.5, 0], [1, 0], [1, 0.5], [1, 1], [0.5, 1], [0, 1], [0, 0.5]] as const;
const HANDLE_NAMES = ['Top left', 'Top', 'Top right', 'Right', 'Bottom right', 'Bottom', 'Bottom left', 'Left'];
const MIN_SIZE = 0.04;
const PREVIEW = 1400;

/** Lets the owner turn a picture and choose the part to keep. Resolves with null when cancelled. */
export async function adjustPicture(image: Blob, rotation: Rotation, crop: CropBox | null): Promise<{ rotation: Rotation; crop: CropBox } | null> {
  let picture = await openPicture(image, rotation);
  // Edges as fractions of the picture: left, top, right, bottom.
  let box = crop
    ? [crop.x / picture.width, crop.y / picture.height, (crop.x + crop.width) / picture.width, (crop.y + crop.height) / picture.height]
    : [0, 0, 1, 1];
  const preview = h('img', { alt: 'Whole picture' });
  const hole = h('div');
  const handles = HANDLES.map(([x, y], i) => {
    const handle = h('button', { type: 'button', 'aria-label': `${HANDLE_NAMES[i]} edge. Use the arrow keys to move it.` });
    handle.style.left = `${x * 100}%`;
    handle.style.top = `${y * 100}%`;
    return handle;
  });
  const outline = h('div', { class: 'crop-box' }, ...handles);
  const frame = h('div', { class: 'crop-frame' }, preview, h('div', { class: 'crop-shade' }, hole), outline);
  const area = h('div', { class: 'cropper' }, frame);

  const layout = () => {
    const style = getComputedStyle(area);
    const width = area.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const height = area.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
    const scale = Math.min(width / picture.width, height / picture.height);
    frame.style.width = `${picture.width * scale}px`;
    frame.style.height = `${picture.height * scale}px`;
    for (const { style: part } of [hole, outline]) {
      part.left = `${box[0]! * 100}%`;
      part.top = `${box[1]! * 100}%`;
      part.width = `${(box[2]! - box[0]!) * 100}%`;
      part.height = `${(box[3]! - box[1]!) * 100}%`;
    }
  };
  const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
  /** Moves one handle, or the whole box when `handle` is null. */
  const move = (start: number[], handle: readonly [number, number] | null, dx: number, dy: number) => {
    const next = [...start];
    for (const [axis, delta] of [dx, dy].entries()) {
      const low = start[axis]!;
      const high = start[axis + 2]!;
      const side = handle?.[axis];
      if (side === undefined) {
        const shift = clamp(delta, -low, 1 - high);
        next[axis] = low + shift;
        next[axis + 2] = high + shift;
      } else if (side === 0) next[axis] = clamp(low + delta, 0, high - MIN_SIZE);
      else if (side === 1) next[axis + 2] = clamp(high + delta, low + MIN_SIZE, 1);
    }
    box = next;
    layout();
  };
  outline.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    const index = handles.findIndex((handle) => handle.contains(event.target as Node));
    if (index >= 0) handles[index]!.focus({ preventScroll: true });
    const start = [...box];
    const { width, height } = frame.getBoundingClientRect();
    outline.setPointerCapture(event.pointerId);
    const drag = (e: PointerEvent) => move(start, index < 0 ? null : HANDLES[index]!, (e.clientX - event.clientX) / width, (e.clientY - event.clientY) / height);
    outline.addEventListener('pointermove', drag);
    for (const type of ['pointerup', 'pointercancel'] as const) outline.addEventListener(type, () => outline.removeEventListener('pointermove', drag), { once: true });
  });
  handles.forEach((handle, i) => handle.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: [-0.01, 0], ArrowRight: [0.01, 0], ArrowUp: [0, -0.01], ArrowDown: [0, 0.01] }[event.key];
    if (!step) return;
    event.preventDefault();
    move([...box], HANDLES[i]!, step[0]!, step[1]!);
  }));

  let url = '';
  const show = async () => {
    const { blob } = await previewPicture(picture, { x: 0, y: 0, width: picture.width, height: picture.height }, PREVIEW);
    URL.revokeObjectURL(url);
    url = URL.createObjectURL(blob);
    preview.src = url;
    layout();
  };
  const turn = async () => {
    const [left, top, right, bottom] = box as [number, number, number, number];
    box = [1 - bottom, left, 1 - top, right];
    picture = rotatePicture(picture, ((picture.rotation + 90) % 360) as Rotation);
    await show();
  };

  return new Promise((resolve) => {
    let result: { rotation: Rotation; crop: CropBox } | null = null;
    const dialog = openFull('Adjust picture', 'crop', (close) => [
      h('div', { class: 'bar' },
        h('button', { type: 'button', class: 'plain', onclick: close }, 'Cancel'), h('span', { class: 'space' }),
        iconButton('r-rotate', 'Turn a quarter', () => void turn()),
        h('button', { type: 'button', class: 'plain', onclick: () => { box = [0, 0, 1, 1]; layout(); } }, 'Whole picture'), h('span', { class: 'space' }),
        h('button', { type: 'button', class: 'primary', onclick: () => {
          const x = Math.round(box[0]! * picture.width);
          const y = Math.round(box[1]! * picture.height);
          result = { rotation: picture.rotation, crop: { x, y, width: Math.round(box[2]! * picture.width) - x, height: Math.round(box[3]! * picture.height) - y } };
          close();
        } }, 'Done')),
      area,
    ]);
    const observer = new ResizeObserver(layout);
    observer.observe(area);
    dialog.addEventListener('close', () => {
      observer.disconnect();
      URL.revokeObjectURL(url);
      resolve(result);
    });
    void show();
  });
}
