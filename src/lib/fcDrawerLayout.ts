// Coordena o deslocamento do layout principal (.main-wrap) entre gavetas laterais
// (editor/criador de flashcard e busca em flashcards) sem sobreposição nem flicker.

interface DrawerLayoutEntry {
  width: number;
  dragging: boolean;
}

const activeDrawers = new Map<string, DrawerLayoutEntry>();

function syncRootDrawerLayout() {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  let maxWidth = 0;
  let anyDragging = false;
  for (const entry of activeDrawers.values()) {
    if (entry.width > maxWidth) maxWidth = entry.width;
    if (entry.dragging) anyDragging = true;
  }
  if (maxWidth > 0) {
    root.style.setProperty('--fc-drawer-offset', `${maxWidth}px`);
    root.classList.add('fc-drawer-open');
    root.classList.toggle('fc-drawer-dragging', anyDragging);
  } else {
    root.style.removeProperty('--fc-drawer-offset');
    root.classList.remove('fc-drawer-open', 'fc-drawer-dragging');
  }
}

export function setFcDrawerLayout(id: string, active: boolean, width: number, dragging: boolean) {
  if (active && width > 0) {
    activeDrawers.set(id, { width, dragging });
  } else {
    activeDrawers.delete(id);
  }
  syncRootDrawerLayout();
}

export function clearFcDrawerLayout(id: string) {
  activeDrawers.delete(id);
  syncRootDrawerLayout();
}
