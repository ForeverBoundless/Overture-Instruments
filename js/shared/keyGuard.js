/**
 * keyGuard.js - marks playing keys as handled on the instrument pages.
 *
 * A keydown that no one cancels falls through to the browser and operating
 * system, which can answer with an alert beep (or open Firefox's type-to-find),
 * most noticeably while several notes are held and auto-repeating. The
 * instruments' own listeners still receive every event.
 */
window.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  // Printable characters only: Space, Enter, Tab and arrows keep their own handling.
  if (event.key.length !== 1 || event.key === ' ') return;
  const target = event.composedPath()[0];
  if (target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target?.tagName)) return;
  event.preventDefault();
});
