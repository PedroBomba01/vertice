export const BLOCKING_OVERLAY_SELECTOR = '.overlay:not(.closing), .cmd-overlay:not(.closing), .snip-overlay';

export const BLOCKING_POPUP_SELECTOR =
  '.ui-select-menu:not(.closing), .menu:not(.closing), .fc-table-pop, .fc-latex-pop, .fc-tag-sugs';

export const FLOATING_PANEL_SELECTOR =
  '.fc-drawer:not(.closing), .web-ai-widget:not(.closing), .tasks-pad:not(.closing)';

export const FLASHCARD_EDITOR_DRAWER_SELECTOR = '.fc-drawer:not(.fc-search-drawer):not(.closing)';

export const BLOCKING_FLOATING_PANEL_FOR_SEARCH_SELECTOR =
  '.fc-drawer:not(.fc-search-drawer):not(.closing), .web-ai-widget:not(.closing), .tasks-pad:not(.closing)';

export interface TargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  closest?: (selector: string) => unknown;
}

export interface QueryDocLike {
  querySelector: (selector: string) => unknown;
  querySelectorAll?: (selector: string) => ArrayLike<unknown>;
}

function asTargetLike(target: EventTarget | TargetLike | null | undefined): TargetLike | null {
  if (!target || typeof target !== 'object') return null;
  return target as TargetLike;
}

function resolveDoc(doc?: QueryDocLike | null): QueryDocLike | null {
  if (doc !== undefined) return doc;
  return typeof document !== 'undefined' ? document : null;
}

export function isTextInputTarget(target: EventTarget | TargetLike | null | undefined): boolean {
  const el = asTargetLike(target);
  if (!el) return false;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (el.isContentEditable) return true;
  return Boolean(el.closest?.('[contenteditable="true"], [contenteditable=""]'));
}

export function isInteractiveControlTarget(target: EventTarget | TargetLike | null | undefined): boolean {
  if (isTextInputTarget(target)) return true;
  const el = asTargetLike(target);
  if (!el) return false;
  return Boolean(
    el.closest?.(
      'button, a[href], summary, .ui-select-trigger, [role="button"], [role="option"], [role="menuitem"], [role="tab"], [role="switch"], [role="checkbox"], [role="combobox"]',
    ),
  );
}

export function isInsideFloatingPanel(target: EventTarget | TargetLike | null | undefined): boolean {
  const el = asTargetLike(target);
  return Boolean(el?.closest?.(FLOATING_PANEL_SELECTOR));
}

export function hasOpenBlockingOverlay(doc?: QueryDocLike | null): boolean {
  const d = resolveDoc(doc);
  return Boolean(d?.querySelector(BLOCKING_OVERLAY_SELECTOR));
}

export function hasOpenBlockingPopup(doc?: QueryDocLike | null): boolean {
  const d = resolveDoc(doc);
  return Boolean(d?.querySelector(BLOCKING_POPUP_SELECTOR));
}

export function hasOpenFlashcardDrawer(doc?: QueryDocLike | null): boolean {
  const d = resolveDoc(doc);
  return Boolean(d?.querySelector('.fc-drawer:not(.closing)'));
}

export function hasOpenFlashcardEditorDrawer(doc?: QueryDocLike | null): boolean {
  const d = resolveDoc(doc);
  return Boolean(d?.querySelector(FLASHCARD_EDITOR_DRAWER_SELECTOR));
}

export function isTopModalOverlay(overlayEl: unknown, doc?: QueryDocLike | null): boolean {
  const d = resolveDoc(doc);
  if (!d || !overlayEl) return false;
  if (hasOpenBlockingPopup(d)) return false;
  if (d.querySelector('.cmd-overlay:not(.closing), .snip-overlay')) return false;
  const openOverlays = d.querySelectorAll?.('.overlay:not(.closing)');
  if (!openOverlays || openOverlays.length === 0) return false;
  return openOverlays[openOverlays.length - 1] === overlayEl;
}

export function shouldIgnoreViewShortcut(
  target: EventTarget | TargetLike | null | undefined,
  options?: {
    doc?: QueryDocLike | null;
    blockWhenDrawerOpen?: boolean;
    allowSearchDrawer?: boolean;
    blockOnInteractiveControls?: boolean;
  },
): boolean {
  const doc = resolveDoc(options?.doc);
  if (hasOpenBlockingOverlay(doc) || hasOpenBlockingPopup(doc)) return true;
  if (options?.blockWhenDrawerOpen) {
    const blockedByDrawer = options.allowSearchDrawer
      ? hasOpenFlashcardEditorDrawer(doc)
      : hasOpenFlashcardDrawer(doc);
    if (blockedByDrawer) return true;
  }
  if (options?.allowSearchDrawer) {
    const el = asTargetLike(target);
    if (el?.closest?.(BLOCKING_FLOATING_PANEL_FOR_SEARCH_SELECTOR)) return true;
  } else if (isInsideFloatingPanel(target)) {
    return true;
  }
  if (options?.blockOnInteractiveControls) {
    return isInteractiveControlTarget(target);
  }
  return isTextInputTarget(target);
}

export function shouldBlockFocusSpace(
  target: EventTarget | TargetLike | null | undefined,
  allowFocusedPlayButton = false,
  doc?: QueryDocLike | null,
): boolean {
  const d = resolveDoc(doc);
  if (hasOpenBlockingOverlay(d) || hasOpenBlockingPopup(d)) return true;
  if (hasOpenFlashcardDrawer(d)) return true;
  if (isInsideFloatingPanel(target)) return true;
  if (isTextInputTarget(target)) return true;
  if (!allowFocusedPlayButton && isInteractiveControlTarget(target)) return true;
  return false;
}
