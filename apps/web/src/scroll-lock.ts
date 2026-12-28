/**
 * Keeps the whole screen from moving when a finger drags something that can't scroll that way. iOS
 * would otherwise pull the page itself along, with its header and tabs.
 */
export function lockScroll(): void {
  let start: Touch | undefined;
  document.addEventListener('touchstart', (event) => {
    start = event.touches.length === 1 ? event.touches[0] : undefined;
  }, { passive: true });
  document.addEventListener('touchmove', (event) => {
    const touch = event.touches[0];
    if (!start || !touch || !event.cancelable || event.touches.length > 1 || (window.visualViewport?.scale ?? 1) > 1.01) return;
    const across = touch.clientX - start.clientX;
    const down = touch.clientY - start.clientY;
    if (Math.abs(down) <= Math.abs(across)) return;
    // Dragging inside the field being edited moves its cursor.
    if (document.activeElement?.matches('input, textarea') && document.activeElement === event.target) return;
    for (let area = event.target as Element | null; area; area = area.parentElement) {
      if (!['auto', 'scroll'].includes(getComputedStyle(area).overflowY)) continue;
      if (down > 0 ? area.scrollTop > 0 : area.scrollTop + area.clientHeight < area.scrollHeight - 1) return;
    }
    event.preventDefault();
  }, { passive: false });
}
