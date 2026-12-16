import { $, $$ } from './dom.js';
import { icon } from './icons.js';

let currentBackHandler = null;
let canDismiss = null;
let returnFocus = null;

export function sheetHeader(title, { back = false } = {}) {
  const backButton = back
    ? `<button class="button text sheet-back" type="button" data-back data-sheet-action="back">${icon('back')}<span>Back</span></button>`
    : '<span></span>';
  return `
    <div class="sheet-head">
      ${backButton}
      <h2 id="nestiku-sheet-title">${title}</h2>
      <button class="icon-button" type="button" data-close data-sheet-action="close" aria-label="Close">${icon('close')}</button>
    </div>
  `;
}

// Some mobile browsers pan the visual viewport while the keyboard covers part of the layout.
function fitViewport(node) {
  const viewport = window.visualViewport;
  if (!viewport) return;
  const sheet = $('.nestiku-sheet', node);
  let frame;
  function fit() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const panned = viewport.scale === 1 && viewport.height < window.innerHeight;
      node.style.height = panned ? viewport.height + 'px' : '';
      node.style.top = panned ? viewport.offsetTop + 'px' : '';
      if (viewport.scale !== 1) return;
      const field = document.activeElement;
      if (!sheet.contains(field) || !field.matches('input, select, textarea')) return;

      // A resized keyboard viewport can obscure the focused field even without panning.
      const scroller = field.closest('.editor-fields') || sheet;
      const rect = field.getBoundingClientRect();
      let { top, bottom } = scroller.getBoundingClientRect();
      if (scroller === sheet) {
        const head = $('.sheet-head', sheet);
        const footer = $('.actions', sheet);
        if (head && getComputedStyle(head).position === 'sticky') top = head.getBoundingClientRect().bottom;
        if (footer && getComputedStyle(footer).position === 'sticky') bottom = footer.getBoundingClientRect().top;
      }
      if (rect.top < top || rect.bottom > bottom) {
        scroller.scrollTop += (rect.top + rect.bottom - top - bottom) / 2;
      }
    });
  }
  fit();
  viewport.addEventListener('resize', fit);
  viewport.addEventListener('scroll', fit);
  node.addEventListener('focusin', fit);
  node.addEventListener('sheetclose', () => {
    cancelAnimationFrame(frame);
    viewport.removeEventListener('resize', fit);
    viewport.removeEventListener('scroll', fit);
    node.removeEventListener('focusin', fit);
  }, { once: true });
}

export function openSheet(html, { onBack = null, dismiss = null } = {}) {
  const trigger = returnFocus?.isConnected ? returnFocus : document.activeElement;
  closeSheet(false);
  returnFocus = trigger instanceof HTMLElement ? trigger : null;
  currentBackHandler = onBack;
  canDismiss = dismiss;
  $('#app').inert = true;
  const node = document.createElement('div');
  node.className = 'psu-backdrop';
  node.innerHTML = `<section class="psu-sheet nestiku-sheet" role="dialog" aria-modal="true" aria-labelledby="nestiku-sheet-title">${html}</section>`;
  document.body.append(node);
  fitViewport(node);
  if (typeof CloseWatcher === 'function') {
    // Let Android's system Back gesture dismiss the top sheet before navigating away.
    const watch = () => {
      const watcher = new CloseWatcher();
      watcher.onclose = () => {
        if (!node.isConnected) return;
        if (canDismiss && !canDismiss()) { watch(); return; }
        if (currentBackHandler) currentBackHandler();
        else closeSheet();
      };
      node.addEventListener('sheetclose', () => watcher.destroy(), { once:true });
    };
    watch();
  }
  node.addEventListener('click', handleSheetClick);
  document.addEventListener('keydown', handleSheetKeydown);
  $('[data-close]', node)?.focus();
}

export function mayLeaveSheet() {
  return !canDismiss || canDismiss();
}

export function closeSheet(restoreFocus = true) {
  $$('.psu-backdrop').forEach((node) => {
    node.removeEventListener('click', handleSheetClick);
    node.dispatchEvent(new Event('sheetclose'));
    node.remove();
  });
  currentBackHandler = null;
  canDismiss = null;
  $('#app').inert = false;
  document.removeEventListener('keydown', handleSheetKeydown);
  if (restoreFocus && returnFocus?.isConnected) returnFocus.focus();
  returnFocus = null;
}

function handleSheetClick(event) {
  const action = event.target.closest('[data-sheet-action]')?.dataset.sheetAction;
  if (!action && event.target !== event.currentTarget) return;
  if (canDismiss && !canDismiss()) return;
  const back = currentBackHandler;
  if (action === 'back' && back) back();
  else closeSheet();
}

function handleSheetKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault();
    if (canDismiss && !canDismiss()) return;
    closeSheet();
    return;
  }
  if (event.key !== 'Tab') return;
  const sheet = $('.psu-sheet');
  if (!sheet) return;
  const focusable = $$('summary, button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])', sheet)
    .filter((item) => !item.hidden && item.getClientRects().length > 0);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}
