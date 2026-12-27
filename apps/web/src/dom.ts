type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Creates an element. `on…` properties are listeners, `class` and other names are attributes. */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (name.startsWith('on')) element.addEventListener(name.slice(2), value as EventListener);
    else if (name === 'value') (element as HTMLInputElement).value = String(value);
    else element.setAttribute(name, value === true ? '' : String(value));
  }
  element.append(...children.filter((child): child is Node | string => child !== null && child !== undefined && child !== false));
  return element;
}

const SVG = 'http://www.w3.org/2000/svg';

/** An icon from Atlas's set, or from Receipts' own when the name starts with "r-". */
export function icon(name: string, className = ''): SVGSVGElement {
  const svg = document.createElementNS(SVG, 'svg');
  const use = document.createElementNS(SVG, 'use');
  svg.setAttribute('class', `icon ${className}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', `${name.startsWith('r-') ? '/receipts/symbols.svg' : '/icons.svg'}#${name}`);
  svg.append(use);
  return svg;
}

export function iconButton(name: string, label: string, onclick: (event: MouseEvent) => void, props: Props = {}): HTMLButtonElement {
  return h('button', { type: 'button', class: 'plain icon-button', 'aria-label': label, title: label, onclick, ...props }, icon(name));
}

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

/** A sheet at the bottom of the screen. It removes itself when closed. */
export function openSheet(title: string, build: (close: () => void) => Child[]): HTMLDialogElement {
  const dialog = h('dialog', { class: 'sheet', 'aria-label': title });
  const close = () => dialog.close();
  dialog.append(
    h('div', { class: 'sheet-heading' }, h('h2', { tabindex: '-1', autofocus: true }, title), h('button', { type: 'button', class: 'plain', onclick: close }, 'Close')),
    ...build(close).filter((child): child is Node | string => Boolean(child)),
  );
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  document.body.append(dialog);
  dialog.showModal();
  return dialog;
}

export interface Choice {
  label: string;
  note?: string;
  icon?: string;
  danger?: boolean;
}

/** Asks a question. Resolves with the chosen index, or null when closed. */
export function choose(title: string, message: string, choices: Choice[]): Promise<number | null> {
  return new Promise((resolve) => {
    let picked: number | null = null;
    const dialog = openSheet(title, (close) => [
      message && h('p', {}, message),
      h('div', { class: 'settings-actions' }, ...choices.map((choice, i) =>
        h('button', { type: 'button', class: `sheet-action${choice.danger ? ' calendar-danger' : ''}`, onclick: () => { picked = i; close(); } },
          choice.icon && icon(choice.icon), h('span', { class: 'row-copy' }, choice.label, choice.note && h('span', { class: 'row-meta' }, choice.note))))),
    ]);
    dialog.addEventListener('close', () => resolve(picked));
  });
}

export const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));
