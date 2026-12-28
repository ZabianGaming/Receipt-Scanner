/**
 * iOS lays the keyboard over the page and slides the page up behind it, header included. This undoes
 * the slide and gives the page exactly the space that is left. Atlas's notes do the same.
 */
export function fitKeyboard(): void {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const root = document.documentElement;
  const fit = () => {
    if (viewport.scale > 1.01) return;
    const covered = window.innerHeight - viewport.height;
    const open = covered > 80;
    if (open && !document.querySelector('dialog[open]') && (viewport.offsetTop || window.scrollY)) window.scrollTo(0, 0);
    const offset = Math.max(0, viewport.offsetTop);
    root.toggleAttribute('data-keyboard', open);
    for (const [name, value] of [['--view-top', offset], ['--view-height', viewport.height], ['--keyboard', Math.max(0, covered - offset)]] as const) {
      if (open) root.style.setProperty(name, `${value}px`);
      else root.style.removeProperty(name);
    }
  };
  viewport.addEventListener('scroll', fit);
  viewport.addEventListener('resize', () => {
    fit();
    const field = document.activeElement;
    if (root.hasAttribute('data-keyboard') && field?.closest('.page-scroll')) field.scrollIntoView({ block: 'nearest' });
  });
}
