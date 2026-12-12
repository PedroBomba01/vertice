export interface SelectOptionItem {
  value: string;
  label: string;
  disabled?: boolean;
  dotColor?: string;
  hint?: string;
  depth?: number;
  group?: string;
}

export function foldSelectText(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function filterSelectOptions<T extends SelectOptionItem>(options: readonly T[], query: string): T[] {
  const q = foldSelectText(query.trim());
  if (!q) return [...options];
  return options.filter((o) => {
    if (foldSelectText(o.label).includes(q)) return true;
    if (o.group && foldSelectText(o.group).includes(q)) return true;
    return false;
  });
}

export function findNextEnabledIndex(
  options: readonly { disabled?: boolean }[],
  currentIndex: number,
  delta: 1 | -1,
): number {
  const len = options.length;
  if (len === 0) return -1;
  let next = currentIndex >= 0 && currentIndex < len ? currentIndex : delta === 1 ? -1 : 0;
  for (let step = 0; step < len; step++) {
    next = (next + delta + len) % len;
    if (!options[next].disabled) return next;
  }
  return -1;
}

export function findEdgeEnabledIndex(
  options: readonly { disabled?: boolean }[],
  edge: 'first' | 'last',
): number {
  if (options.length === 0) return -1;
  if (edge === 'first') {
    return options.findIndex((o) => !o.disabled);
  }
  for (let i = options.length - 1; i >= 0; i--) {
    if (!options[i].disabled) return i;
  }
  return -1;
}
