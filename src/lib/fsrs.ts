import DOMPurify from 'dompurify';
import katex from 'katex';
import 'katex/contrib/mhchem';
import type {
  Flashcard,
  FlashcardDeckLayoutNode,
  FlashcardDeckOverride,
  FlashcardFormatColor,
  FlashcardOcclusion,
  FlashcardRating,
  FlashcardReviewLog,
  FlashcardSettings,
  FlashcardState,
  OcclusionMask,
} from './types';
import { addDays, dayKey, diffDays, todayKey } from './util';
import { unwrapInlineWrappersAroundLists } from './richList';
import { resolveFlashcardImagesInHtml } from './fcImageCache';

export const FC_FONT_SCALE_MIN = 0.6;
export const FC_FONT_SCALE_MAX = 2.2;
export const MAX_INTERVAL_DAYS = 36500; // 100 anos
export const DEFAULT_DAY_ROLLOVER_HOUR = 4; // virada padrão dos flashcards às 4h

export const DEFAULT_FLASHCARD_SETTINGS: FlashcardSettings = {
  dailyNewLimit: 20,
  dailyReviewLimit: 200,
  desiredRetention: 0.9,
  maxIntervalDays: MAX_INTERVAL_DAYS,
  learningSteps: '1 10',
  relearningSteps: '10',
  dayRolloverHour: DEFAULT_DAY_ROLLOVER_HOUR,
  clampToExamDate: false,
  burySiblings: true,
  semanticColors: true,
  boldColor: 'verde',
  italicColor: 'azul',
  underlineColor: 'vermelho',
  fontScale: 1,
  cardStyle: 'paper',
};

function sanitizeDeckOverrides(
  raw?: Record<string, FlashcardDeckOverride>,
): Record<string, FlashcardDeckOverride> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, FlashcardDeckOverride> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || !v || typeof v !== 'object') continue;
    const item: FlashcardDeckOverride = {};
    if (typeof v.dailyNewLimit === 'number' && Number.isFinite(v.dailyNewLimit)) {
      item.dailyNewLimit = clampInt(v.dailyNewLimit, 0, 500);
    }
    if (typeof v.dailyReviewLimit === 'number' && Number.isFinite(v.dailyReviewLimit)) {
      item.dailyReviewLimit = clampInt(v.dailyReviewLimit, 10, 2000);
    }
    if (typeof v.desiredRetention === 'number' && Number.isFinite(v.desiredRetention)) {
      item.desiredRetention = clampFloat(v.desiredRetention, 0.75, 0.97);
    }
    if (typeof v.maxIntervalDays === 'number' && Number.isFinite(v.maxIntervalDays)) {
      item.maxIntervalDays = clampInt(v.maxIntervalDays, 1, MAX_INTERVAL_DAYS);
    }
    if (typeof v.learningSteps === 'string' && v.learningSteps.trim()) {
      const parsed = parseLearningStepsDetailed(v.learningSteps);
      if (parsed.valid) item.learningSteps = parsed.normalized;
    }
    if (typeof v.burySiblings === 'boolean') {
      item.burySiblings = v.burySiblings;
    }
    if (Object.keys(item).length > 0) {
      out[k] = item;
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

export function sanitizeDeckLayout(
  raw?: Record<string, FlashcardDeckLayoutNode>,
): Record<string, FlashcardDeckLayoutNode> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const out: Record<string, FlashcardDeckLayoutNode> = {};
  let count = 0;
  for (const [k, v] of Object.entries(raw)) {
    if (!k || !v || typeof v !== 'object') continue;
    const order =
      typeof v.order === 'number' && Number.isFinite(v.order)
        ? Math.max(0, Math.round(v.order))
        : 0;
    const rawParent =
      typeof v.parentId === 'string' && v.parentId.trim() && v.parentId.trim() !== k
        ? v.parentId.trim()
        : undefined;
    const item: FlashcardDeckLayoutNode = { order };
    if (rawParent) item.parentId = rawParent;
    if (v.collapsed === true) item.collapsed = true;
    out[k] = item;
    count++;
  }
  if (count === 0) return undefined;

  // Quebra ciclos caso existam em dados importados/editados
  for (const id of Object.keys(out)) {
    const seen = new Set<string>([id]);
    let cur = out[id]?.parentId;
    while (cur) {
      if (seen.has(cur)) {
        delete out[id].parentId;
        break;
      }
      seen.add(cur);
      cur = out[cur]?.parentId;
    }
  }
  return out;
}

export type DeckDropPosition = 'before' | 'inside' | 'after' | 'root';

export interface DeckHierarchyNode<T extends { id: string }> {
  item: T;
  depth: number;
  parentId?: string;
  childIds: string[];
  descendantIds: string[];
  hasChildren: boolean;
  collapsed: boolean;
}

export interface DeckHierarchyResult<T extends { id: string }> {
  visible: DeckHierarchyNode<T>[];
  all: DeckHierarchyNode<T>[];
  byId: Map<string, DeckHierarchyNode<T>>;
  orderedIds: string[];
}

export function buildDeckHierarchy<T extends { id: string }>(
  items: T[],
  layout?: Record<string, FlashcardDeckLayoutNode>,
): DeckHierarchyResult<T> {
  const itemMap = new Map<string, T>();
  const fallbackIndex = new Map<string, number>();
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (itemMap.has(it.id)) continue;
    itemMap.set(it.id, it);
    fallbackIndex.set(it.id, i);
  }

  // Determina parentId válido dentro dos baralhos ativos e sem ciclos
  const parentOf = new Map<string, string | undefined>();
  for (const id of itemMap.keys()) {
    const rawParent = layout?.[id]?.parentId;
    parentOf.set(id, rawParent && rawParent !== id && itemMap.has(rawParent) ? rawParent : undefined);
  }
  for (const id of itemMap.keys()) {
    const seen = new Set<string>([id]);
    let cur = parentOf.get(id);
    while (cur) {
      if (seen.has(cur)) {
        parentOf.set(id, undefined);
        break;
      }
      seen.add(cur);
      cur = parentOf.get(cur);
    }
  }

  const childrenByParent = new Map<string, string[]>();
  for (const id of itemMap.keys()) {
    const pKey = parentOf.get(id) ?? '';
    let list = childrenByParent.get(pKey);
    if (!list) {
      list = [];
      childrenByParent.set(pKey, list);
    }
    list.push(id);
  }

  const sortSiblings = (ids: string[]) => {
    ids.sort((a, b) => {
      const la = layout?.[a];
      const lb = layout?.[b];
      if (la && lb) {
        if (la.order !== lb.order) return la.order - lb.order;
      } else if (la && !lb) {
        return -1;
      } else if (!la && lb) {
        return 1;
      }
      return (fallbackIndex.get(a) ?? 0) - (fallbackIndex.get(b) ?? 0);
    });
  };

  for (const list of childrenByParent.values()) {
    sortSiblings(list);
  }

  const descendantsCache = new Map<string, string[]>();
  const getDescendants = (id: string): string[] => {
    const cached = descendantsCache.get(id);
    if (cached) return cached;
    const direct = childrenByParent.get(id) || [];
    const out: string[] = [];
    for (const cid of direct) {
      out.push(cid, ...getDescendants(cid));
    }
    descendantsCache.set(id, out);
    return out;
  };

  const all: DeckHierarchyNode<T>[] = [];
  const visible: DeckHierarchyNode<T>[] = [];
  const byId = new Map<string, DeckHierarchyNode<T>>();
  const orderedIds: string[] = [];

  const visit = (id: string, depth: number, ancestorCollapsed: boolean) => {
    const item = itemMap.get(id);
    if (!item) return;
    const childIds = childrenByParent.get(id) || [];
    const descendantIds = getDescendants(id);
    const hasChildren = childIds.length > 0;
    const collapsed = Boolean(layout?.[id]?.collapsed) && hasChildren;
    const node: DeckHierarchyNode<T> = {
      item,
      depth,
      parentId: parentOf.get(id),
      childIds,
      descendantIds,
      hasChildren,
      collapsed,
    };
    all.push(node);
    byId.set(id, node);
    orderedIds.push(id);
    if (!ancestorCollapsed) {
      visible.push(node);
    }
    for (const cid of childIds) {
      visit(cid, depth + 1, ancestorCollapsed || collapsed);
    }
  };

  const roots = childrenByParent.get('') || [];
  for (const rid of roots) {
    visit(rid, 0, false);
  }

  return { visible, all, byId, orderedIds };
}

export function canDropDeck(
  orderedIds: string[],
  layout: Record<string, FlashcardDeckLayoutNode> | undefined,
  draggedId: string,
  targetId: string,
  position: DeckDropPosition,
): boolean {
  if (!draggedId || !orderedIds.includes(draggedId)) return false;
  if (position === 'root') {
    return Boolean(layout?.[draggedId]?.parentId);
  }
  if (!targetId || draggedId === targetId || !orderedIds.includes(targetId)) return false;

  const activeSet = new Set(orderedIds);
  // Impede soltar um baralho pai dentro ou ao lado de um descendente seu (evita ciclo)
  const seen = new Set<string>();
  let cur: string | undefined = targetId;
  while (cur) {
    if (cur === draggedId) return false;
    if (seen.has(cur)) break;
    seen.add(cur);
    const nextParent: string | undefined = layout?.[cur]?.parentId;
    cur = nextParent && activeSet.has(nextParent) ? nextParent : undefined;
  }
  return true;
}

export function moveDeckInLayout(
  orderedIds: string[],
  layout: Record<string, FlashcardDeckLayoutNode> | undefined,
  draggedId: string,
  targetId: string,
  position: DeckDropPosition,
): Record<string, FlashcardDeckLayoutNode> {
  const baseItems = orderedIds.map((id) => ({ id }));
  const tree = buildDeckHierarchy(baseItems, layout);
  if (!canDropDeck(tree.orderedIds, layout, draggedId, targetId, position)) {
    return sanitizeDeckLayout(layout) || {};
  }

  const childrenByParent = new Map<string, string[]>();
  const currentParent = new Map<string, string>();

  for (const node of tree.all) {
    const pKey = node.parentId ?? '';
    currentParent.set(node.item.id, pKey);
    let list = childrenByParent.get(pKey);
    if (!list) {
      list = [];
      childrenByParent.set(pKey, list);
    }
    list.push(node.item.id);
  }

  const oldParentKey = currentParent.get(draggedId) ?? '';
  const oldSiblings = childrenByParent.get(oldParentKey);
  if (oldSiblings) {
    const idx = oldSiblings.indexOf(draggedId);
    if (idx !== -1) oldSiblings.splice(idx, 1);
  }

  let newParentKey = '';
  if (position === 'root') {
    newParentKey = '';
  } else if (position === 'inside') {
    newParentKey = targetId;
  } else {
    newParentKey = currentParent.get(targetId) ?? '';
  }

  let targetList = childrenByParent.get(newParentKey);
  if (!targetList) {
    targetList = [];
    childrenByParent.set(newParentKey, targetList);
  }

  if (position === 'root' || position === 'inside') {
    targetList.push(draggedId);
  } else {
    const targetIdx = targetList.indexOf(targetId);
    if (targetIdx === -1) {
      targetList.push(draggedId);
    } else {
      const insertAt = position === 'after' ? targetIdx + 1 : targetIdx;
      targetList.splice(insertAt, 0, draggedId);
    }
  }

  const next: Record<string, FlashcardDeckLayoutNode> = {};

  // Preserva eventuais entradas de baralhos ocultos no momento (ex.: sem cards ativos)
  if (layout) {
    const activeSet = new Set(tree.orderedIds);
    for (const [k, v] of Object.entries(layout)) {
      if (!activeSet.has(k)) {
        next[k] = { ...v };
      }
    }
  }

  for (const [pKey, list] of childrenByParent.entries()) {
    for (let i = 0; i < list.length; i++) {
      const id = list[i];
      const wasCollapsed = Boolean(layout?.[id]?.collapsed);
      const shouldKeepCollapsed = wasCollapsed && !(position === 'inside' && id === targetId);
      const entry: FlashcardDeckLayoutNode = { order: i };
      if (pKey) entry.parentId = pKey;
      if (shouldKeepCollapsed) entry.collapsed = true;
      next[id] = entry;
    }
  }

  return sanitizeDeckLayout(next) || {};
}

export function resolveFlashcardSettings(raw?: Partial<FlashcardSettings>): FlashcardSettings {
  const deckOverrides = sanitizeDeckOverrides(raw?.deckOverrides);
  const deckLayout = sanitizeDeckLayout(raw?.deckLayout);
  return {
    dailyNewLimit: clampInt(raw?.dailyNewLimit ?? DEFAULT_FLASHCARD_SETTINGS.dailyNewLimit, 0, 500),
    dailyReviewLimit: clampInt(raw?.dailyReviewLimit ?? DEFAULT_FLASHCARD_SETTINGS.dailyReviewLimit, 10, 2000),
    desiredRetention: clampFloat(raw?.desiredRetention ?? DEFAULT_FLASHCARD_SETTINGS.desiredRetention, 0.75, 0.97),
    maxIntervalDays: clampInt(raw?.maxIntervalDays ?? DEFAULT_FLASHCARD_SETTINGS.maxIntervalDays, 1, MAX_INTERVAL_DAYS),
    learningSteps: typeof raw?.learningSteps === 'string' && raw.learningSteps.trim()
      ? raw.learningSteps.trim()
      : DEFAULT_FLASHCARD_SETTINGS.learningSteps,
    relearningSteps: typeof raw?.relearningSteps === 'string' && raw.relearningSteps.trim()
      ? raw.relearningSteps.trim()
      : DEFAULT_FLASHCARD_SETTINGS.relearningSteps,
    dayRolloverHour: clampInt(raw?.dayRolloverHour ?? DEFAULT_DAY_ROLLOVER_HOUR, 0, 23),
    clampToExamDate: Boolean(raw?.clampToExamDate),
    burySiblings: raw?.burySiblings !== false,
    semanticColors: raw?.semanticColors !== false,
    boldColor: isFormatColor(raw?.boldColor) ? raw.boldColor : DEFAULT_FLASHCARD_SETTINGS.boldColor,
    italicColor: isFormatColor(raw?.italicColor) ? raw.italicColor : DEFAULT_FLASHCARD_SETTINGS.italicColor,
    underlineColor: isFormatColor(raw?.underlineColor) ? raw.underlineColor : DEFAULT_FLASHCARD_SETTINGS.underlineColor,
    fontScale: Number(clampFloat(raw?.fontScale ?? 1, FC_FONT_SCALE_MIN, FC_FONT_SCALE_MAX).toFixed(2)),
    cardStyle: raw?.cardStyle === 'theme' ? 'theme' : 'paper',
    ...(deckOverrides ? { deckOverrides } : {}),
    ...(deckLayout ? { deckLayout } : {}),
  };
}

export function resolveDeckFlashcardSettings(
  settings: FlashcardSettings,
  deckId?: string,
): FlashcardSettings {
  if (!deckId || !settings.deckOverrides?.[deckId]) return settings;
  const ov = settings.deckOverrides[deckId];
  return resolveFlashcardSettings({
    ...settings,
    ...(ov.dailyNewLimit !== undefined ? { dailyNewLimit: ov.dailyNewLimit } : {}),
    ...(ov.dailyReviewLimit !== undefined ? { dailyReviewLimit: ov.dailyReviewLimit } : {}),
    ...(ov.desiredRetention !== undefined ? { desiredRetention: ov.desiredRetention } : {}),
    ...(ov.maxIntervalDays !== undefined ? { maxIntervalDays: ov.maxIntervalDays } : {}),
    ...(ov.learningSteps !== undefined ? { learningSteps: ov.learningSteps } : {}),
    ...(ov.burySiblings !== undefined ? { burySiblings: ov.burySiblings } : {}),
  });
}

export const FORMAT_COLORS: {
  id: FlashcardFormatColor;
  label: string;
  dark: string;
  light: string;
}[] = [
  { id: 'verde', label: 'Verde', dark: '#3ddc84', light: '#15803d' },
  { id: 'azul', label: 'Azul', dark: '#4fb3ff', light: '#0369a1' },
  { id: 'vermelho', label: 'Vermelho', dark: '#ff5a4e', light: '#dc2626' },
  { id: 'amarelo', label: 'Amarelo', dark: '#ffc233', light: '#b45309' },
  { id: 'laranja', label: 'Laranja', dark: '#ff8a4c', light: '#c2410c' },
  { id: 'lilas', label: 'Lilás', dark: '#b38cff', light: '#7c3aed' },
  { id: 'rosa', label: 'Rosa', dark: '#ff70a6', light: '#be185d' },
  { id: 'menta', label: 'Menta', dark: '#2ee5b8', light: '#0f766e' },
  { id: 'default', label: 'Cor do texto', dark: 'currentColor', light: 'currentColor' },
];

export function isFormatColor(v: unknown): v is FlashcardFormatColor {
  return FORMAT_COLORS.some((c) => c.id === v);
}

export function formatColorHex(color: FlashcardFormatColor, theme: 'dark' | 'light' = 'dark'): string {
  const found = FORMAT_COLORS.find((c) => c.id === color);
  if (!found) return 'currentColor';
  return theme === 'light' ? found.light : found.dark;
}

export function flashcardColorVars(
  settings: FlashcardSettings,
  theme: 'dark' | 'light' = 'dark',
): Record<string, string> {
  const scale = String(clampFloat(settings.fontScale ?? 1, FC_FONT_SCALE_MIN, FC_FONT_SCALE_MAX));
  if (!settings.semanticColors) {
    return {
      '--fc-bold-color': theme === 'light' ? '#0f172a' : 'var(--white)',
      '--fc-italic-color': theme === 'light' ? '#17243a' : 'var(--text)',
      '--fc-underline-color': theme === 'light' ? '#17243a' : 'var(--text)',
      '--fc-font-scale': scale,
    };
  }
  return {
    '--fc-bold-color': formatColorHex(settings.boldColor, theme),
    '--fc-italic-color': formatColorHex(settings.italicColor, theme),
    '--fc-underline-color': formatColorHex(settings.underlineColor, theme),
    '--fc-font-scale': scale,
  };
}

// =============================================================================
// FSRS-5 (Free Spaced Repetition Scheduler v5 — parâmetros padrão oficiais Anki)
// =============================================================================

const FSRS_W = [
  0.40255, 1.18385, 3.173, 15.69105, // w0..w3: estabilidade inicial S0(1..4)
  7.1949, 0.5345, 1.4604, 0.0046,    // w4..w7: dificuldade D0, atualização e mean reversion
  1.54575, 0.1192, 1.01925,          // w8..w10: estabilidade após acerto
  1.9395, 0.11, 0.29605, 2.2698,     // w11..w14: estabilidade após esquecimento (lapse)
  0.2315, 2.9898,                    // w15: penalidade Difícil; w16: bônus Fácil
  0.51655, 0.6621,                   // w17..w18: revisão no mesmo dia (short-term FSRS-5)
] as const;

const DECAY = -0.5;
const FACTOR = 19 / 81; // 9^(1/DECAY) - 1, garantindo R(S, S) = 0.9
const MS_MIN = 60 * 1000;
const MS_HOUR = 60 * MS_MIN;
const MS_DAY = 24 * MS_HOUR;

function clampFloat(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, n));
}

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export interface ParsedLearningSteps {
  valid: boolean;
  minutes: number[];
  normalized: string;
  error?: string;
}

const MAX_STEP_MINUTES = 365 * 1440; // 365 dias

export function parseLearningStepsDetailed(raw: string): ParsedLearningSteps {
  const trimmed = String(raw || '').trim();
  if (!trimmed) {
    return {
      valid: false,
      minutes: [],
      normalized: '',
      error: 'Informe pelo menos um passo (ex.: 1m 10m ou 10m 1d).',
    };
  }
  const tokens = trimmed.split(/[\s,;]+/).filter(Boolean);
  if (!tokens.length) {
    return {
      valid: false,
      minutes: [],
      normalized: '',
      error: 'Informe pelo menos um passo (ex.: 1m 10m ou 10m 1d).',
    };
  }
  const minutes: number[] = [];
  const normTokens: string[] = [];
  for (const tok of tokens) {
    const m = /^(\d+(?:[.,]\d+)?)(m|h|d)?$/i.exec(tok);
    if (!m) {
      return {
        valid: false,
        minutes: [],
        normalized: '',
        error: `Passo inválido "${tok}". Use números com m, h ou d (ex.: 10m 1d).`,
      };
    }
    const val = Number(m[1].replace(',', '.'));
    const unit = (m[2] || 'm').toLowerCase();
    const mult = unit === 'd' ? 1440 : unit === 'h' ? 60 : 1;
    const mins = val * mult;
    if (!Number.isFinite(val) || val <= 0 || !Number.isFinite(mins) || mins < 0.5 || mins > MAX_STEP_MINUTES) {
      return {
        valid: false,
        minutes: [],
        normalized: '',
        error: `Passo fora do limite "${tok}". Use entre 1m e 365d (ex.: 10m 1d).`,
      };
    }
    minutes.push(Math.max(1, Math.round(mins)));
    const numStr = Number.isInteger(val) ? String(val) : String(val);
    normTokens.push(`${numStr}${unit}`);
  }
  return {
    valid: true,
    minutes,
    normalized: normTokens.join(' '),
  };
}

export function parseStepsMinutes(raw: string, fallback: number[]): number[] {
  const parsed = parseLearningStepsDetailed(raw);
  return parsed.valid && parsed.minutes.length ? parsed.minutes : fallback;
}

export function retrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  if (elapsedDays <= 0) return 1;
  return Math.pow(1 + (FACTOR * elapsedDays) / stability, DECAY);
}

export function nextIntervalDays(
  stability: number,
  desiredRetention: number,
  maxIntervalDays = MAX_INTERVAL_DAYS,
): number {
  const r = clampFloat(desiredRetention, 0.75, 0.97);
  const cap = clampInt(maxIntervalDays, 1, MAX_INTERVAL_DAYS);
  const raw = (stability / FACTOR) * (Math.pow(r, 1 / DECAY) - 1);
  return clampInt(Math.round(raw), 1, cap);
}

function initStability(rating: FlashcardRating): number {
  return Math.max(0.1, FSRS_W[rating - 1]);
}

function initDifficulty(rating: FlashcardRating): number {
  const d = FSRS_W[4] - Math.exp(FSRS_W[5] * (rating - 1)) + 1;
  return clampFloat(d, 1, 10);
}

function nextDifficulty(d: number, rating: FlashcardRating): number {
  const d0Easy = initDifficulty(4);
  const delta = -FSRS_W[6] * (rating - 3);
  const linearDamped = d + (delta * (10 - d)) / 9;
  const meanReverted = FSRS_W[7] * d0Easy + (1 - FSRS_W[7]) * linearDamped;
  return clampFloat(meanReverted, 1, 10);
}

function shortTermStability(s: number, rating: FlashcardRating): number {
  return Math.max(0.1, s * Math.exp(FSRS_W[17] * (rating - 3 + FSRS_W[18])));
}

function nextRecallStability(d: number, s: number, r: number, rating: FlashcardRating): number {
  const hardPenalty = rating === 2 ? FSRS_W[15] : 1;
  const easyBonus = rating === 4 ? FSRS_W[16] : 1;
  const inc =
    Math.exp(FSRS_W[8]) *
    (11 - d) *
    Math.pow(s, -FSRS_W[9]) *
    (Math.exp((1 - r) * FSRS_W[10]) - 1) *
    hardPenalty *
    easyBonus;
  return Math.max(0.1, s * (1 + inc));
}

function nextForgetStability(d: number, s: number, r: number): number {
  const safeD = clampFloat(d, 1, 10);
  const safeS = Math.max(0.1, s);
  const sMin = safeS / Math.exp(FSRS_W[17] * FSRS_W[18]);
  const sNew =
    FSRS_W[11] *
    Math.pow(safeD, -FSRS_W[12]) *
    (Math.pow(safeS + 1, FSRS_W[13]) - 1) *
    Math.exp((1 - r) * FSRS_W[14]);
  return Math.max(0.1, Math.min(sNew, sMin));
}

export function normalizeRolloverHour(hour?: number): number {
  if (typeof hour !== 'number' || !Number.isFinite(hour)) return DEFAULT_DAY_ROLLOVER_HOUR;
  return clampInt(hour, 0, 23);
}

/**
 * Chave YYYY-MM-DD do dia de estudo dos flashcards considerando a hora de virada
 * (ex.: com virada às 4h, 02:30 do dia 16 ainda conta como dia 15).
 */
export function flashcardDayKey(ts = Date.now(), rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR): string {
  const h = normalizeRolloverHour(rolloverHour);
  return dayKey(ts - h * MS_HOUR);
}

export function flashcardDayBounds(now = Date.now(), rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR): {
  dayStr: string;
  startMs: number;
  endMs: number;
} {
  const h = normalizeRolloverHour(rolloverHour);
  const dayStr = flashcardDayKey(now, h);
  const [y, m, d] = dayStr.split('-').map(Number);
  const start = new Date(y, m - 1, d, h, 0, 0, 0);
  const next = new Date(y, m - 1, d + 1, h, 0, 0, 0);
  return {
    dayStr,
    startMs: start.getTime(),
    endMs: next.getTime() - 1,
  };
}

/**
 * Calcula o intervalo máximo efetivo em dias: respeita maxIntervalDays e, quando
 * clampToExamDate está ativo com uma data futura de prova, garante que nenhum card
 * fique vencendo depois da data da prova.
 */
export function effectiveMaxIntervalDays(
  cfg: Pick<FlashcardSettings, 'maxIntervalDays' | 'clampToExamDate' | 'dayRolloverHour'>,
  now = Date.now(),
  examDate?: string,
): number {
  const baseMax = clampInt(cfg.maxIntervalDays ?? MAX_INTERVAL_DAYS, 1, MAX_INTERVAL_DAYS);
  if (!cfg.clampToExamDate || !examDate || !/^\d{4}-\d{2}-\d{2}$/.test(examDate)) {
    return baseMax;
  }
  const today = flashcardDayKey(now, cfg.dayRolloverHour);
  const daysUntilExam = diffDays(examDate, today);
  if (daysUntilExam <= 0) return baseMax;
  return Math.max(1, Math.min(baseMax, daysUntilExam));
}

export function calendarDaysBetween(fromTs: number, toTs: number, rolloverHour = 0): number {
  if (!Number.isFinite(fromTs) || !Number.isFinite(toTs) || toTs <= fromTs) return 0;
  const shift = rolloverHour > 0 ? clampInt(rolloverHour, 0, 23) * MS_HOUR : 0;
  const a = new Date(fromTs - shift);
  const b = new Date(toTs - shift);
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.max(0, Math.round((utcB - utcA) / MS_DAY));
}

function addLocalDaysStartMs(ts: number, days: number, rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR): number {
  const h = normalizeRolloverHour(rolloverHour);
  const baseDay = flashcardDayKey(ts, h);
  const targetDay = addDays(baseDay, Math.max(1, Math.round(days)));
  const [y, m, d] = targetDay.split('-').map(Number);
  return new Date(y, m - 1, d, h, 0, 0, 0).getTime();
}

export interface ScheduleOutcome {
  state: FlashcardState;
  dueAt: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  step: number;
  lastReviewAt: number;
  intervalMs: number;
  label: string;
}

export function formatIntervalPt(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '1 min';
  const mins = Math.max(1, Math.round(ms / MS_MIN));
  if (mins < 60) return `${mins} min`;
  const h = Math.round(mins / 60);
  if (h < 24) return h === 1 ? '1 h' : `${h} h`;
  const days = Math.max(1, Math.round(ms / MS_DAY));
  if (days < 30) return days === 1 ? '1 dia' : `${days} dias`;
  if (days < 365) {
    const months = days / 30;
    const rounded = months >= 10 ? Math.round(months).toString() : months.toFixed(1).replace('.', ',');
    return rounded === '1,0' ? '1 mês' : `${rounded} meses`;
  }
  const years = days / 365;
  const rounded = years >= 10 ? Math.round(years).toString() : years.toFixed(1).replace('.', ',');
  return rounded === '1,0' ? '1 ano' : `${rounded} anos`;
}

export function scheduleCard(
  card: Flashcard,
  rating: FlashcardRating,
  now = Date.now(),
  rawSettings?: Partial<FlashcardSettings>,
  examDate?: string,
): ScheduleOutcome {
  const cfg = resolveFlashcardSettings(rawSettings);
  const rolloverHour = normalizeRolloverHour(cfg.dayRolloverHour);
  const maxInterval = effectiveMaxIntervalDays(cfg, now, examDate);
  const learnSteps = parseStepsMinutes(cfg.learningSteps, [1, 10]);
  const relearnSteps = parseStepsMinutes(cfg.relearningSteps, [10]);

  const rawElapsedDays = card.lastReviewAt ? Math.max(0, (now - card.lastReviewAt) / MS_DAY) : 0;
  const calendarDays = card.lastReviewAt ? calendarDaysBetween(card.lastReviewAt, now, rolloverHour) : 0;
  const curState: FlashcardState = card.state || 'new';
  const curStep = Math.max(0, Math.floor(card.step ?? 0));

  let nextState: FlashcardState = curState;
  let stability = Number.isFinite(card.stability) && card.stability > 0 ? card.stability : 0;
  let difficulty = Number.isFinite(card.difficulty) && card.difficulty >= 1 ? clampFloat(card.difficulty, 1, 10) : 0;
  let reps = (card.reps || 0) + 1;
  let lapses = card.lapses || 0;
  let step = 0;
  let intervalMs = MS_MIN;
  let scheduledDays = 0;
  let dueAt = now + MS_MIN;

  const applyStepInterval = (stepMin: number) => {
    const roundedMin = Math.max(1, Math.round(stepMin));
    if (roundedMin >= 1440) {
      scheduledDays = clampInt(Math.round(roundedMin / 1440), 1, maxInterval);
      intervalMs = scheduledDays * MS_DAY;
      dueAt = addLocalDaysStartMs(now, scheduledDays, rolloverHour);
    } else {
      scheduledDays = 0;
      intervalMs = roundedMin * MS_MIN;
      dueAt = now + intervalMs;
    }
  };

  if (curState === 'new') {
    stability = initStability(rating);
    difficulty = initDifficulty(rating);

    if (rating === 1) {
      nextState = 'learning';
      step = 0;
      applyStepInterval(learnSteps[0]);
    } else if (rating === 2) {
      nextState = 'learning';
      step = 0;
      const hardMin = learnSteps.length >= 2 ? (learnSteps[0] + learnSteps[1]) / 2 : learnSteps[0] * 1.5;
      applyStepInterval(hardMin);
    } else if (rating === 3) {
      if (learnSteps.length > 1) {
        nextState = 'learning';
        step = 1;
        applyStepInterval(learnSteps[1]);
      } else {
        nextState = 'review';
        scheduledDays = nextIntervalDays(stability, cfg.desiredRetention, maxInterval);
        intervalMs = scheduledDays * MS_DAY;
        dueAt = addLocalDaysStartMs(now, scheduledDays, rolloverHour);
      }
    } else {
      // Easy gradua imediatamente (estritamente maior que Bom se Bom também graduar)
      nextState = 'review';
      const rawEasyDays = nextIntervalDays(stability, cfg.desiredRetention, maxInterval);
      const minEasyDays = learnSteps.length <= 1
        ? nextIntervalDays(initStability(3), cfg.desiredRetention, maxInterval) + 1
        : 1;
      scheduledDays = clampInt(Math.max(minEasyDays, rawEasyDays), 1, maxInterval);
      intervalMs = scheduledDays * MS_DAY;
      dueAt = addLocalDaysStartMs(now, scheduledDays, rolloverHour);
    }
  } else if (curState === 'learning' || curState === 'relearning') {
    const steps = curState === 'learning' ? learnSteps : relearnSteps;
    const curS = Math.max(0.1, stability || initStability(3));
    const curD = difficulty || initDifficulty(3);
    const sameDay = !card.lastReviewAt || calendarDays === 0;
    const computeStepStability = (rRating: FlashcardRating): number => {
      if (sameDay) return shortTermStability(curS, rRating);
      const r = retrievability(calendarDays, curS);
      return rRating === 1 ? nextForgetStability(curD, curS, r) : nextRecallStability(curD, curS, r, rRating);
    };

    stability = computeStepStability(rating);
    difficulty = nextDifficulty(curD, rating);

    if (rating === 1) {
      nextState = curState;
      step = 0;
      applyStepInterval(steps[0]);
    } else if (rating === 2) {
      nextState = curState;
      step = Math.min(curStep, steps.length - 1);
      const curMin = steps[step] ?? steps[0];
      let hardMin: number;
      if (steps.length === 1) {
        hardMin = curMin * 1.5;
      } else if (step === 0) {
        hardMin = (steps[0] + steps[1]) / 2;
      } else {
        hardMin = curMin;
      }
      applyStepInterval(hardMin);
    } else if (rating === 3) {
      const nextStepIdx = curStep + 1;
      if (nextStepIdx < steps.length) {
        nextState = curState;
        step = nextStepIdx;
        applyStepInterval(steps[nextStepIdx]);
      } else {
        nextState = 'review';
        scheduledDays = nextIntervalDays(stability, cfg.desiredRetention, maxInterval);
        intervalMs = scheduledDays * MS_DAY;
        dueAt = addLocalDaysStartMs(now, scheduledDays, rolloverHour);
      }
    } else {
      nextState = 'review';
      const goodGraduates = curStep + 1 >= steps.length;
      const rawEasyDays = nextIntervalDays(stability, cfg.desiredRetention, maxInterval);
      if (goodGraduates) {
        const sGood = computeStepStability(3);
        const goodDays = nextIntervalDays(sGood, cfg.desiredRetention, maxInterval);
        scheduledDays = clampInt(Math.max(goodDays + 1, rawEasyDays), 1, maxInterval);
      } else {
        scheduledDays = clampInt(Math.max(1, rawEasyDays), 1, maxInterval);
      }
      intervalMs = scheduledDays * MS_DAY;
      dueAt = addLocalDaysStartMs(now, scheduledDays, rolloverHour);
    }
  } else {
    // curState === 'review'
    const curS = Math.max(0.1, stability || Math.max(1, card.scheduledDays || initStability(3)));
    const curD = difficulty || initDifficulty(3);
    const sameDay = Boolean(card.lastReviewAt) && calendarDays === 0;
    const elapsedForFsrs = sameDay
      ? rawElapsedDays
      : Math.max(1, card.lastReviewAt ? calendarDays : (card.scheduledDays || 1));
    const r = retrievability(elapsedForFsrs, curS);

    if (rating === 1) {
      lapses += 1;
      // FSRS-5: nextForgetStability usa a dificuldade atual (antes da atualização)
      stability = sameDay ? shortTermStability(curS, 1) : nextForgetStability(curD, curS, r);
      difficulty = nextDifficulty(curD, 1);
      nextState = 'relearning';
      step = 0;
      applyStepInterval(relearnSteps[0]);
    } else {
      const nextD = nextDifficulty(curD, rating);
      const sHard = sameDay ? shortTermStability(curS, 2) : nextRecallStability(curD, curS, r, 2);
      const sGood = sameDay ? shortTermStability(curS, 3) : nextRecallStability(curD, curS, r, 3);
      const sEasy = sameDay ? shortTermStability(curS, 4) : nextRecallStability(curD, curS, r, 4);

      let hardDays = nextIntervalDays(sHard, cfg.desiredRetention, maxInterval);
      let goodDays = nextIntervalDays(sGood, cfg.desiredRetention, maxInterval);
      let easyDays = nextIntervalDays(sEasy, cfg.desiredRetention, maxInterval);

      // Garantir ordenação estrita dos intervalos respeitando o teto máximo (padrão Anki FSRS)
      hardDays = clampInt(Math.min(hardDays, goodDays), 1, maxInterval);
      goodDays = clampInt(Math.max(goodDays, hardDays + 1), 1, maxInterval);
      easyDays = clampInt(Math.max(easyDays, goodDays + 1), 1, maxInterval);

      difficulty = nextD;
      nextState = 'review';
      if (rating === 2) {
        stability = sHard;
        scheduledDays = hardDays;
      } else if (rating === 3) {
        stability = sGood;
        scheduledDays = goodDays;
      } else {
        stability = sEasy;
        scheduledDays = easyDays;
      }
      intervalMs = scheduledDays * MS_DAY;
      dueAt = addLocalDaysStartMs(now, scheduledDays, rolloverHour);
    }
  }

  return {
    state: nextState,
    dueAt,
    stability: Number(stability.toFixed(4)),
    difficulty: Number(difficulty.toFixed(4)),
    elapsedDays: Number(rawElapsedDays.toFixed(3)),
    scheduledDays,
    reps,
    lapses,
    step,
    lastReviewAt: now,
    intervalMs,
    label: formatIntervalPt(intervalMs),
  };
}

export function previewRatings(
  card: Flashcard,
  now = Date.now(),
  rawSettings?: Partial<FlashcardSettings>,
  examDate?: string,
): Record<FlashcardRating, ScheduleOutcome> {
  return {
    1: scheduleCard(card, 1, now, rawSettings, examDate),
    2: scheduleCard(card, 2, now, rawSettings, examDate),
    3: scheduleCard(card, 3, now, rawSettings, examDate),
    4: scheduleCard(card, 4, now, rawSettings, examDate),
  };
}

// =============================================================================
// Fila diária de revisão e estatísticas
// =============================================================================

export interface DueBreakdown {
  newCount: number;
  learningCount: number;
  reviewCount: number;
  totalDue: number;
  queue: Flashcard[];
}

export function isBuriedToday(card: Flashcard, today = todayKey()): boolean {
  // buriedUntil guarda a data em que o card volta a ficar disponível (ex.: amanhã),
  // portanto fica enterrado somente enquanto today < buriedUntil.
  return Boolean(card.buriedUntil && card.buriedUntil > today);
}

export interface TodayLogCounts {
  newDoneToday: number;
  reviewDoneToday: number;
  startOfTodayMs: number;
  endOfTodayMs: number;
  todayStr: string;
}

export interface TodayLogIndex {
  all: TodayLogCounts;
  byDeck: Map<string, { newDoneToday: number; reviewDoneToday: number }>;
  startOfTodayMs: number;
  endOfTodayMs: number;
  todayStr: string;
}

export function indexTodayLogsByDeck(
  logs: FlashcardReviewLog[],
  now = Date.now(),
  rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR,
): TodayLogIndex {
  const { dayStr: todayStr, startMs: startOfTodayMs, endMs: endOfTodayMs } = flashcardDayBounds(now, rolloverHour);

  let newDoneToday = 0;
  let reviewDoneToday = 0;
  const byDeck = new Map<string, { newDoneToday: number; reviewDoneToday: number }>();

  for (let i = 0; i < logs.length; i++) {
    const log = logs[i];
    if (log.reviewedAt < startOfTodayMs || log.reviewedAt > endOfTodayMs) continue;
    const isNew = log.prevState === 'new';
    const isRev = log.prevState === 'review';
    if (!isNew && !isRev) continue;
    if (isNew) newDoneToday++;
    else reviewDoneToday++;

    const key = log.subjectId || '_none';
    let entry = byDeck.get(key);
    if (!entry) {
      entry = { newDoneToday: 0, reviewDoneToday: 0 };
      byDeck.set(key, entry);
    }
    if (isNew) entry.newDoneToday++;
    else entry.reviewDoneToday++;
  }

  return {
    all: { newDoneToday, reviewDoneToday, startOfTodayMs, endOfTodayMs, todayStr },
    byDeck,
    startOfTodayMs,
    endOfTodayMs,
    todayStr,
  };
}

export function todayCountsForDecks(index: TodayLogIndex, deckIds: Iterable<string>): TodayLogCounts {
  let newDoneToday = 0;
  let reviewDoneToday = 0;
  const seen = new Set<string>();
  for (const id of deckIds) {
    if (seen.has(id)) continue;
    seen.add(id);
    const entry = index.byDeck.get(id);
    if (entry) {
      newDoneToday += entry.newDoneToday;
      reviewDoneToday += entry.reviewDoneToday;
    }
  }
  return {
    newDoneToday,
    reviewDoneToday,
    startOfTodayMs: index.startOfTodayMs,
    endOfTodayMs: index.endOfTodayMs,
    todayStr: index.todayStr,
  };
}

export function countTodayLogs(
  logs: FlashcardReviewLog[],
  now = Date.now(),
  rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR,
): TodayLogCounts {
  return indexTodayLogsByDeck(logs, now, rolloverHour).all;
}

export interface ReviewOrderMaps {
  newRank: Map<string, number>;
  reviewRank: Map<string, number>;
  displayRank: Map<string, number>;
  nextFallbackRank: number;
  salt: number;
}

export interface BuildReviewQueueOptions {
  orderMaps?: ReviewOrderMaps;
}

function shuffleInPlace<T>(arr: T[], rng: () => number): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function hashUnit(salt: number, id: string): number {
  let h = (salt ^ 0x811c9dc5) >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}

function assignDeckBalancedRanks(cards: Flashcard[], rng: () => number): Map<string, number> {
  const buckets = new Map<string, Flashcard[]>();
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    const key = c.subjectId || '_none';
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(c);
  }

  for (const list of buckets.values()) {
    shuffleInPlace(list, rng);
  }

  const ranks = new Map<string, number>();
  let rank = 0;
  let active = Array.from(buckets.keys());
  const cursors = new Map<string, number>();
  for (const k of active) cursors.set(k, 0);

  while (active.length > 0) {
    shuffleInPlace(active, rng);
    const nextActive: string[] = [];
    for (let i = 0; i < active.length; i++) {
      const k = active[i];
      const bucket = buckets.get(k)!;
      const idx = cursors.get(k)!;
      ranks.set(bucket[idx].id, rank++);
      if (idx + 1 < bucket.length) {
        cursors.set(k, idx + 1);
        nextActive.push(k);
      }
    }
    active = nextActive;
  }

  return ranks;
}

export function createReviewOrderMaps(
  cards: Flashcard[],
  rng: () => number = Math.random,
): ReviewOrderMaps {
  const newCards: Flashcard[] = [];
  const reviewCards: Flashcard[] = [];
  const byDeck = new Map<string, Flashcard[]>();

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (c.state === 'new') newCards.push(c);
    else if (c.state === 'review') reviewCards.push(c);
    const dk = c.subjectId || '_none';
    let bucket = byDeck.get(dk);
    if (!bucket) {
      bucket = [];
      byDeck.set(dk, bucket);
    }
    bucket.push(c);
  }

  const newRank = assignDeckBalancedRanks(newCards, rng);
  const reviewRank = assignDeckBalancedRanks(reviewCards, rng);
  const displayRank = new Map<string, number>();

  for (const bucket of byDeck.values()) {
    shuffleInPlace(bucket, rng);
    const len = bucket.length;
    for (let i = 0; i < len; i++) {
      displayRank.set(bucket[i].id, (i + rng()) / len);
    }
  }

  return {
    newRank,
    reviewRank,
    displayRank,
    nextFallbackRank: cards.length + 1000,
    salt: Math.floor(rng() * 0xffffffff) >>> 0,
  };
}

export function buildReviewQueue(
  cards: Flashcard[],
  logs: FlashcardReviewLog[],
  rawSettings?: Partial<FlashcardSettings>,
  now = Date.now(),
  precomputedToday?: TodayLogCounts,
  options?: BuildReviewQueueOptions,
): DueBreakdown {
  const cfg = resolveFlashcardSettings(rawSettings);
  const counts = precomputedToday ?? countTodayLogs(logs, now, cfg.dayRolloverHour);
  const today = counts.todayStr;
  const endOfTodayMs = counts.endOfTodayMs;

  const remainingNew = Math.max(0, cfg.dailyNewLimit - counts.newDoneToday);
  const remainingReview = Math.max(0, cfg.dailyReviewLimit - counts.reviewDoneToday);

  const learning: Flashcard[] = [];
  const learningAhead: Flashcard[] = [];
  const reviews: Flashcard[] = [];
  const news: Flashcard[] = [];
  const learnAheadCutoff = now + 20 * MS_MIN;

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (c.suspended) continue;
    if (isBuriedToday(c, today)) continue;

    if (c.state === 'learning' || c.state === 'relearning') {
      if (c.dueAt <= now) learning.push(c);
      else if (c.dueAt <= learnAheadCutoff) learningAhead.push(c);
    } else if (c.state === 'review') {
      if (c.dueAt <= endOfTodayMs) reviews.push(c);
    } else {
      news.push(c);
    }
  }

  const maps = options?.orderMaps;
  if (maps) {
    const getDisplay = (c: Flashcard) => maps.displayRank.get(c.id) ?? hashUnit(maps.salt, c.id);
    const getReviewRank = (c: Flashcard) =>
      maps.reviewRank.get(c.id) ?? maps.nextFallbackRank + hashUnit(maps.salt, c.id);
    const getNewRank = (c: Flashcard) =>
      maps.newRank.get(c.id) ?? maps.nextFallbackRank + hashUnit(maps.salt, c.id);

    learning.sort((a, b) => a.dueAt - b.dueAt || getDisplay(a) - getDisplay(b));
    learningAhead.sort((a, b) => a.dueAt - b.dueAt || getDisplay(a) - getDisplay(b));
    reviews.sort((a, b) => getReviewRank(a) - getReviewRank(b));
    news.sort((a, b) => getNewRank(a) - getNewRank(b));

    const selectedReviews = reviews.slice(0, remainingReview);
    const selectedNew = news.slice(0, remainingNew);
    const mixedMain = [...selectedReviews, ...selectedNew].sort(
      (a, b) => getDisplay(a) - getDisplay(b) || a.id.localeCompare(b.id),
    );
    const queue: Flashcard[] = [...learning, ...mixedMain, ...learningAhead];

    return {
      newCount: selectedNew.length,
      learningCount: learning.length + learningAhead.length,
      reviewCount: selectedReviews.length,
      totalDue: queue.length,
      queue,
    };
  }

  learning.sort((a, b) => a.dueAt - b.dueAt);
  learningAhead.sort((a, b) => a.dueAt - b.dueAt);
  reviews.sort((a, b) => a.dueAt - b.dueAt);
  news.sort((a, b) => a.createdAt - b.createdAt);

  const selectedReviews = reviews.slice(0, remainingReview);
  const selectedNew = news.slice(0, remainingNew);

  // Ordem Anki: aprendizagem vencida primeiro, depois revisões + novos, depois aprendizagem próxima (learn-ahead)
  const queue: Flashcard[] = [...learning, ...selectedReviews, ...selectedNew, ...learningAhead];

  return {
    newCount: selectedNew.length,
    learningCount: learning.length + learningAhead.length,
    reviewCount: selectedReviews.length,
    totalDue: queue.length,
    queue,
  };
}

export interface DailyReviewPoint {
  day: string;
  total: number;
  passed: number;
  accuracy: number | null;
}

export function buildDailyReviewSeries(
  logs: FlashcardReviewLog[],
  rangeDays: number,
  now = Date.now(),
  scopeSubjectId?: string,
  rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR,
): DailyReviewPoint[] {
  const count = Math.max(1, Math.min(365, Math.round(rangeDays)));
  const h = normalizeRolloverHour(rolloverHour);
  const today = flashcardDayKey(now, h);
  const startDay = addDays(today, -(count - 1));

  // Limite inferior rápido em timestamp (com folga de 2 dias por fuso/virada)
  const minTs = now - (count + 2) * MS_DAY;
  const totals = new Map<string, { total: number; passed: number }>();

  for (let i = 0; i < logs.length; i++) {
    const l = logs[i];
    if (l.reviewedAt < minTs) continue;
    if (scopeSubjectId && l.subjectId !== scopeSubjectId) continue;
    const d = flashcardDayKey(l.reviewedAt, h);
    if (d < startDay || d > today) continue;
    const prev = totals.get(d);
    if (prev) {
      prev.total++;
      if (l.rating >= 2) prev.passed++;
    } else {
      totals.set(d, { total: 1, passed: l.rating >= 2 ? 1 : 0 });
    }
  }

  const series: DailyReviewPoint[] = [];
  for (let i = 0; i < count; i++) {
    const d = addDays(startDay, i);
    const stat = totals.get(d);
    const total = stat?.total ?? 0;
    const passed = stat?.passed ?? 0;
    series.push({
      day: d,
      total,
      passed,
      accuracy: total > 0 ? Math.round((passed / total) * 100) : null,
    });
  }
  return series;
}

export function tomorrowKey(now = Date.now(), rolloverHour = DEFAULT_DAY_ROLLOVER_HOUR): string {
  return addDays(flashcardDayKey(now, rolloverHour), 1);
}

// =============================================================================
// Formatação HTML segura + Cloze ({{c1::texto::dica}}) + LaTeX/MathJax (KaTeX)
// =============================================================================

interface ClozeMatch {
  start: number;
  end: number;
  index: number;
  answer: string;
  hint?: string;
}

const CLOZE_OPEN_RE = /\{\{c(\d+)::/gi;

function parseClozeAt(text: string, start: number): ClozeMatch | null {
  CLOZE_OPEN_RE.lastIndex = start;
  const open = CLOZE_OPEN_RE.exec(text);
  if (!open || open.index !== start) return null;

  const index = Number(open[1]);
  const contentStart = start + open[0].length;
  const len = text.length;

  let braceDepth = 0;
  let hintSep = -1;
  let closePos = -1;

  for (let i = contentStart; i < len - 1; i++) {
    const ch = text[i];
    // Ignorar chaves escapadas do LaTeX (ex.: \{, \}, \\)
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '{') {
      braceDepth++;
      continue;
    }
    if (ch === '}') {
      if (braceDepth === 0 && text[i + 1] === '}') {
        closePos = i;
        break;
      }
      if (braceDepth > 0) braceDepth--;
      continue;
    }
    if (braceDepth === 0 && hintSep === -1 && ch === ':' && text[i + 1] === ':') {
      hintSep = i;
      i++;
    }
  }

  // Fallback caso chaves estejam desbalanceadas no conteúdo
  if (closePos === -1) {
    closePos = text.indexOf('}}', contentStart);
    if (closePos === -1) return null;
    const rawBody = text.slice(contentStart, closePos);
    const sep = rawBody.indexOf('::');
    const answer = sep >= 0 ? rawBody.slice(0, sep) : rawBody;
    const hint = sep >= 0 ? rawBody.slice(sep + 2) : undefined;
    return { start, end: closePos + 2, index, answer, hint };
  }

  const answer = hintSep >= 0 ? text.slice(contentStart, hintSep) : text.slice(contentStart, closePos);
  const hint = hintSep >= 0 ? text.slice(hintSep + 2, closePos) : undefined;
  return { start, end: closePos + 2, index, answer, hint };
}

function scanClozes(text: string): ClozeMatch[] {
  if (!text || !text.includes('{{')) return [];
  const matches: ClozeMatch[] = [];
  let pos = 0;
  while (pos < text.length) {
    CLOZE_OPEN_RE.lastIndex = pos;
    const open = CLOZE_OPEN_RE.exec(text);
    if (!open) break;
    const m = parseClozeAt(text, open.index);
    if (!m) {
      pos = open.index + 2;
      continue;
    }
    matches.push(m);
    pos = m.end;
  }
  return matches;
}

function replaceClozes(text: string, replacer: (m: ClozeMatch, raw: string) => string): string {
  const matches = scanClozes(text);
  if (!matches.length) return text;
  let out = '';
  let last = 0;
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    out += text.slice(last, m.start);
    out += replacer(m, text.slice(m.start, m.end));
    last = m.end;
  }
  out += text.slice(last);
  return out;
}

export function extractClozeIndices(text: string): number[] {
  const set = new Set<number>();
  const matches = scanClozes(text);
  for (let i = 0; i < matches.length; i++) {
    const idx = matches[i].index;
    if (idx >= 1 && idx <= 50) set.add(idx);
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Remove a marcação de omissão de um índice específico (ex.: c4) mantendo o texto original intacto.
 * Ex.: "A {{c1::soberania}} e a {{c4::cidadania::dica}}." (targetIndex=4)
 *   -> "A {{c1::soberania}} e a cidadania."
 */
export function removeClozeIndexFromHtml(html: string, targetIndex: number): string {
  if (!html) return '';
  return replaceClozes(html, (m, raw) => (m.index === targetIndex ? m.answer : raw));
}

/**
 * Extrai os trechos em texto simples ocultados por um índice Cloze específico (ex.: c4).
 */
export function extractClozeTerms(html: string, targetIndex: number): string[] {
  if (!html) return [];
  const terms: string[] = [];
  const matches = scanClozes(html);
  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    if (m.index !== targetIndex) continue;
    const text = stripHtmlToText(m.answer);
    if (text) {
      terms.push(text);
    } else if (/<img\b/i.test(m.answer)) {
      terms.push('[imagem]');
    }
  }
  return terms;
}

export function sanitizeFlashcardOcclusion(
  raw?: FlashcardOcclusion | null,
): FlashcardOcclusion | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const image = typeof raw.image === 'string' ? raw.image.trim() : '';
  if (!isSafeFlashcardImageDataUrl(image)) return undefined;
  const mode = raw.mode === 'hide-one' ? 'hide-one' : 'hide-all';
  const rawMasks = Array.isArray(raw.masks) ? raw.masks : [];
  const masks: OcclusionMask[] = [];
  for (let i = 0; i < rawMasks.length; i++) {
    const m = rawMasks[i];
    if (!m || typeof m !== 'object') continue;
    const x = clampFloat(Number(m.x), 0, 0.99);
    const y = clampFloat(Number(m.y), 0, 0.99);
    const w = clampFloat(Number(m.w), 0.01, 1 - x);
    const h = clampFloat(Number(m.h), 0.01, 1 - y);
    const group = clampInt(Number(m.group) || 1, 1, 50);
    const id = typeof m.id === 'string' && m.id.trim() ? m.id.trim().slice(0, 48) : `m${i + 1}`;
    const label = typeof m.label === 'string' && m.label.trim() ? m.label.trim().slice(0, 80) : undefined;
    masks.push({
      id,
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      w: Number(w.toFixed(4)),
      h: Number(h.toFixed(4)),
      group,
      ...(label ? { label } : {}),
    });
  }
  const imageWidthPct =
    typeof raw.imageWidthPct === 'number' && Number.isFinite(raw.imageWidthPct)
      ? clampInt(raw.imageWidthPct, 25, 100)
      : undefined;
  return {
    image,
    mode,
    masks,
    ...(imageWidthPct !== undefined ? { imageWidthPct } : {}),
  };
}

export function extractOcclusionGroups(occlusion?: FlashcardOcclusion | null): number[] {
  if (!occlusion || !Array.isArray(occlusion.masks)) return [];
  const set = new Set<number>();
  for (let i = 0; i < occlusion.masks.length; i++) {
    const g = Math.round(Number(occlusion.masks[i]?.group));
    if (Number.isFinite(g) && g >= 1 && g <= 50) set.add(g);
  }
  return Array.from(set).sort((a, b) => a - b);
}

export function removeOcclusionGroupFromData(
  occlusion: FlashcardOcclusion,
  targetGroup: number,
): FlashcardOcclusion {
  return {
    ...occlusion,
    masks: occlusion.masks.filter((m) => m.group !== targetGroup),
  };
}

export function isSameClozeNote(a: Flashcard, b: Flashcard): boolean {
  if (a.kind !== 'cloze' || b.kind !== 'cloze') return false;
  if (a.noteId && b.noteId) return a.noteId === b.noteId;
  if (a.noteId || b.noteId) return false;
  return (
    (a.subjectId || '') === (b.subjectId || '') &&
    (a.header || '') === (b.header || '') &&
    a.front === b.front
  );
}

export function isSameOcclusionNote(a: Flashcard, b: Flashcard): boolean {
  if (a.kind !== 'occlusion' || b.kind !== 'occlusion') return false;
  if (a.noteId && b.noteId) return a.noteId === b.noteId;
  if (a.noteId || b.noteId) return false;
  return (
    (a.subjectId || '') === (b.subjectId || '') &&
    (a.header || '') === (b.header || '') &&
    a.front === b.front &&
    (a.occlusion?.image || '') === (b.occlusion?.image || '')
  );
}

export function isSameMultiCardNote(a: Flashcard, b: Flashcard): boolean {
  return isSameClozeNote(a, b) || isSameOcclusionNote(a, b);
}

/**
 * Remove apenas o cartão Cloze ou grupo de Oclusão de imagem indicado (ex.: c4 / #2),
 * limpando o índice/máscara correspondente nos cartões irmãos restantes para que
 * permaneçam intactos sem ressuscitar o item excluído.
 */
export function removeClozeCardFromList(
  cards: Flashcard[],
  cardId: string,
  now = Date.now(),
): Flashcard[] {
  const target = cards.find((c) => c.id === cardId);
  if (!target) return cards;
  if (target.kind === 'occlusion') {
    const targetGroup = target.clozeIndex || 1;
    const nextOcc = target.occlusion
      ? removeOcclusionGroupFromData(target.occlusion, targetGroup)
      : undefined;
    const out: Flashcard[] = [];
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      if (c.id === cardId) continue;
      if (isSameOcclusionNote(c, target)) {
        if ((c.clozeIndex || 1) === targetGroup) continue;
        if (!nextOcc || nextOcc.masks.length === 0) continue;
        out.push({
          ...c,
          occlusion: nextOcc,
          updatedAt: now,
        });
      } else {
        out.push(c);
      }
    }
    return out;
  }
  if (target.kind !== 'cloze') {
    return cards.filter((c) => c.id !== cardId);
  }

  const targetIdx = target.clozeIndex || 1;
  const nextFront = removeClozeIndexFromHtml(target.front, targetIdx);

  const out: Flashcard[] = [];
  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (c.id === cardId) continue;
    if (isSameClozeNote(c, target)) {
      if ((c.clozeIndex || 1) === targetIdx) continue;
      out.push({
        ...c,
        front: nextFront,
        updatedAt: now,
      });
    } else {
      out.push(c);
    }
  }
  return out;
}

// -----------------------------------------------------------------------------
// Scanner e renderizador LaTeX / MathJax (KaTeX) compatível com Anki
// Delimitadores suportados: \(...\), \[...\], [$]...[/$], [$$]...[/$$], [latex]...[/latex], $$...$$
// (Não interpreta $ simples para não conflitar com valores em reais como R$ 100,00)
// -----------------------------------------------------------------------------

interface MathDelimiterSpec {
  open: string;
  close: string;
  displayMode: boolean;
  caseInsensitive?: boolean;
}

const MATH_DELIMS: MathDelimiterSpec[] = [
  { open: '\\(', close: '\\)', displayMode: false },
  { open: '\\[', close: '\\]', displayMode: true },
  { open: '[$$]', close: '[/$$]', displayMode: true, caseInsensitive: true },
  { open: '[$]', close: '[/$]', displayMode: false, caseInsensitive: true },
  { open: '[latex]', close: '[/latex]', displayMode: false, caseInsensitive: true },
  { open: '$$', close: '$$', displayMode: true },
];

const HAS_MATH_HINT_RE = /\\\(|\\\[|\[\$\$?\]|\[latex\]|\$\$/i;
const VALID_INLINE_TAG_AT_START_RE = /^<\/?(?:br|div|p|span|b|strong|i|em|u|sub|sup|font|code)\b[^>]*>/i;

interface MathSpan {
  start: number;
  end: number;
  open: string;
  close: string;
  body: string;
  displayMode: boolean;
}

function matchMathAt(text: string, pos: number): MathSpan | null {
  for (let d = 0; d < MATH_DELIMS.length; d++) {
    const spec = MATH_DELIMS[d];
    const slice = text.slice(pos, pos + spec.open.length);
    const matched = spec.caseInsensitive
      ? slice.toLowerCase() === spec.open
      : slice === spec.open;
    if (!matched) continue;

    // Ignorar delimitador escapado (ex.: \$$)
    if (spec.open === '$$' && pos > 0 && text[pos - 1] === '\\') continue;

    const bodyStart = pos + spec.open.length;
    let searchPos = bodyStart;
    let closeIdx = -1;

    while (searchPos < text.length) {
      // Pular clozes balanceados dentro da fórmula para que delimitadores em dicas não fechem cedo
      if (text[searchPos] === '{' && text[searchPos + 1] === '{') {
        const cm = parseClozeAt(text, searchPos);
        if (cm) {
          searchPos = cm.end;
          continue;
        }
      }
      const endSlice = text.slice(searchPos, searchPos + spec.close.length);
      const endMatched = spec.caseInsensitive
        ? endSlice.toLowerCase() === spec.close
        : endSlice === spec.close;
      if (endMatched && !(spec.close === '$$' && text[searchPos - 1] === '\\')) {
        closeIdx = searchPos;
        break;
      }
      searchPos++;
    }

    if (closeIdx === -1) continue;

    const body = text.slice(bodyStart, closeIdx);
    const displayMode =
      spec.displayMode ||
      (spec.open === '[latex]' && /\\begin\{(?:align|equation|gather|multline|cases|matrix|pmatrix|bmatrix)/i.test(body));

    return {
      start: pos,
      end: closeIdx + spec.close.length,
      open: text.slice(pos, bodyStart),
      close: text.slice(closeIdx, closeIdx + spec.close.length),
      body,
      displayMode,
    };
  }
  return null;
}

function escapeRawLessThanInMathBody(body: string): string {
  if (!body.includes('<')) return body;
  let out = '';
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '<') {
      const rest = body.slice(i);
      const tagMatch = VALID_INLINE_TAG_AT_START_RE.exec(rest);
      if (tagMatch) {
        out += tagMatch[0];
        i += tagMatch[0].length - 1;
        continue;
      }
      out += '&lt;';
    } else {
      out += body[i];
    }
  }
  return out;
}

/**
 * Protege sinais `<` dentro de fórmulas LaTeX (ex.: `\(0 < x < 10\)`) convertendo-os para `&lt;`
 * antes que o DOMPurify os interprete incorretamente como tags HTML inválidas.
 */
export function protectMathAngleBrackets(raw: string): string {
  if (!raw || !raw.includes('<') || !HAS_MATH_HINT_RE.test(raw)) return raw;
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const math = matchMathAt(raw, i);
    if (math) {
      out += math.open + escapeRawLessThanInMathBody(math.body) + math.close;
      i = math.end;
      continue;
    }
    out += raw[i];
    i++;
  }
  return out;
}

function decodeHtmlEntities(raw: string): string {
  return raw
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u00A0/g, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/gi, '&');
}

function cleanTexFromHtml(rawTex: string): string {
  const withoutTags = rawTex
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:div|p|span|b|strong|i|em|u|font|code|sub|sup)\b[^>]*>/gi, '');
  return decodeHtmlEntities(withoutTags)
    .replace(/\\begin\{document\}|\\end\{document\}/gi, '')
    .trim();
}

function escapeTexText(raw: string): string {
  return raw
    .replace(/\\/g, '\\textbackslash{}')
    .replace(/([{}#$%&_^~])/g, '\\$1');
}

function escapeHtmlAttrText(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderTexSegment(rawTex: string, displayMode: boolean): string {
  const tex = cleanTexFromHtml(rawTex);
  if (!tex) return '';
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      output: 'htmlAndMathml',
    });
  } catch {
    return escapeHtmlAttrText(tex);
  }
}

function renderMathInSanitizedHtml(safeHtml: string): string {
  if (!safeHtml || !HAS_MATH_HINT_RE.test(safeHtml)) return safeHtml;
  let out = '';
  let i = 0;
  while (i < safeHtml.length) {
    // Pular tags HTML intactas para nunca mexer dentro de atributos (ex.: src="data:image/...")
    if (safeHtml[i] === '<') {
      const gt = safeHtml.indexOf('>', i);
      if (gt !== -1) {
        out += safeHtml.slice(i, gt + 1);
        i = gt + 1;
        continue;
      }
    }
    const math = matchMathAt(safeHtml, i);
    if (math) {
      out += renderTexSegment(math.body, math.displayMode);
      i = math.end;
      continue;
    }
    out += safeHtml[i];
    i++;
  }
  return out;
}

function expandClozesWithMathAwareness(
  html: string,
  mode: 'single' | 'all',
  activeIndex: number,
  reveal: boolean,
): string {
  if (!html || !html.includes('{{')) return html;

  let out = '';
  let i = 0;
  while (i < html.length) {
    // 1) Cloze no nível externo (fora de delimitadores matemáticos — o conteúdo interno pode conter fórmulas)
    if (html[i] === '{' && html[i + 1] === '{') {
      const cm = parseClozeAt(html, i);
      if (cm) {
        if (mode === 'all') {
          out += `<span class="fc-cloze revealed">${cm.answer}</span>`;
        } else if (cm.index !== activeIndex) {
          out += cm.answer;
        } else if (reveal) {
          out += `<span class="fc-cloze revealed">${cm.answer}</span>`;
        } else {
          const hintText = cm.hint ? stripHtmlToText(cm.hint) : '';
          const label = hintText ? `[${escapeHtmlAttrText(hintText)}]` : '[…]';
          out += `<span class="fc-cloze blank">${label}</span>`;
        }
        i = cm.end;
        continue;
      }
    }

    // 2) Bloco matemático — caso haja Cloze DENTRO da fórmula, expandir em LaTeX válido
    const math = matchMathAt(html, i);
    if (math) {
      if (math.body.includes('{{')) {
        const expandedBody = replaceClozes(math.body, (cm) => {
          const texAns = cleanTexFromHtml(cm.answer);
          if (mode === 'all') {
            return `{\\color{#d97706}{${texAns}}}`;
          }
          if (cm.index !== activeIndex) {
            return texAns;
          }
          if (reveal) {
            return `{\\color{#d97706}{${texAns}}}`;
          }
          const hintText = cm.hint ? stripHtmlToText(cm.hint) : '';
          const label = hintText ? `[${hintText}]` : '[…]';
          return `{\\color{#d97706}{\\text{${escapeTexText(label)}}}}`;
        });
        out += math.open + expandedBody + math.close;
      } else {
        out += html.slice(math.start, math.end);
      }
      i = math.end;
      continue;
    }

    out += html[i];
    i++;
  }
  return out;
}

const ALLOWED_FLASHCARD_TAGS = [
  'b', 'strong', 'i', 'em', 'u', 'br', 'p', 'div', 'ul', 'ol', 'li',
  'code', 'span', 'sub', 'sup', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'hr', 'img',
];

const SAFE_IMG_DATA_URL_RE = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i;
const SAFE_FC_IMG_REF_RE = /^vertice-fc-img:\/\/img\/[a-f0-9]{64}\.(?:png|jpg|jpeg|webp|gif|bmp|avif|svg)$/i;
export const FC_IMG_MIN_WIDTH = 10;
export const FC_IMG_MAX_WIDTH = 100;

export function isSafeFlashcardImageDataUrl(raw: string): boolean {
  const clean = String(raw || '').trim();
  if (!clean) return false;
  if (SAFE_FC_IMG_REF_RE.test(clean)) return true;
  return clean.length <= 6_000_000 && SAFE_IMG_DATA_URL_RE.test(clean);
}

export function clampFlashcardImageWidth(widthPct: number): number {
  if (!Number.isFinite(widthPct)) return FC_IMG_MAX_WIDTH;
  return Math.max(FC_IMG_MIN_WIDTH, Math.min(FC_IMG_MAX_WIDTH, Math.round(widthPct)));
}

export function parseFlashcardImageWidth(raw?: string | null): number | null {
  if (!raw) return null;
  const s = String(raw).trim();
  const m = /(?:^|[;\s])width\s*:\s*(\d+(?:\.\d+)?)\s*%/i.exec(s) || /^(\d+(?:\.\d+)?)%?$/.exec(s);
  if (!m) return null;
  const num = Number(m[1]);
  if (!Number.isFinite(num) || num <= 0) return null;
  return clampFlashcardImageWidth(num);
}

export function flashcardImageHtml(dataUrl: string, alt = 'Print', widthPct?: number | null): string {
  const clean = String(dataUrl || '').trim();
  if (!isSafeFlashcardImageDataUrl(clean)) return '';
  const safeAlt = String(alt || 'Print').replace(/[&<>"']/g, '');
  const w = typeof widthPct === 'number' && Number.isFinite(widthPct) ? clampFlashcardImageWidth(widthPct) : null;
  return w !== null
    ? `<img class="fc-img" src="${clean}" alt="${safeAlt}" style="width: ${w}%">`
    : `<img class="fc-img" src="${clean}" alt="${safeAlt}">`;
}

function parseSafeImgIdx(raw?: string | null): number | null {
  if (raw == null || raw === '') return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function filterUnsafeImages(html: string, keepImgIdx = false): string {
  const hasImg = /<img\b/i.test(html);
  const hasStyle = /\bstyle\s*=/i.test(html);
  if (!hasImg && !hasStyle) return html;

  if (typeof document !== 'undefined') {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;

    // Garantir que `style` nunca sobreviva em elementos que não sejam <img>
    if (hasStyle) {
      tpl.content.querySelectorAll('[style]').forEach((el) => {
        if (el.tagName.toLowerCase() !== 'img') {
          el.removeAttribute('style');
        }
      });
    }

    if (hasImg) {
      const imgs = tpl.content.querySelectorAll('img');
      imgs.forEach((img) => {
        const src = (img.getAttribute('src') || '').trim();
        if (!isSafeFlashcardImageDataUrl(src)) {
          img.remove();
          return;
        }
        const widthPct = parseFlashcardImageWidth(img.getAttribute('style') || img.getAttribute('data-width'));
        const idx = keepImgIdx ? parseSafeImgIdx(img.getAttribute('data-fc-idx')) : null;
        const alt = (img.getAttribute('alt') || 'Imagem').replace(/[&<>"']/g, '') || 'Imagem';

        // Remover quaisquer outros atributos residuais
        for (const attr of Array.from(img.attributes)) {
          img.removeAttribute(attr.name);
        }
        img.setAttribute('class', 'fc-img');
        img.setAttribute('src', src);
        img.setAttribute('alt', alt);
        if (widthPct !== null) {
          img.setAttribute('style', `width: ${widthPct}%`);
        }
        if (idx !== null) {
          img.setAttribute('data-fc-idx', String(idx));
        }
      });
    }
    return tpl.innerHTML;
  }

  return html.replace(/<img\b([^>]*)>/gi, (_m, attrs: string) => {
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? '').trim();
    if (!isSafeFlashcardImageDataUrl(src)) return '';
    const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const alt = (altMatch?.[1] ?? altMatch?.[2] ?? 'Imagem').replace(/[&<>"']/g, '') || 'Imagem';
    const styleMatch = attrs.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const widthPct = parseFlashcardImageWidth(styleMatch?.[1] ?? styleMatch?.[2]);
    const idxMatch = keepImgIdx ? attrs.match(/\bdata-fc-idx\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))/i) : null;
    const idx = parseSafeImgIdx(idxMatch?.[1] ?? idxMatch?.[2] ?? idxMatch?.[3]);
    const styleAttr = widthPct !== null ? ` style="width: ${widthPct}%"` : '';
    const idxAttr = idx !== null ? ` data-fc-idx="${idx}"` : '';
    return `<img class="fc-img" src="${src}" alt="${alt}"${styleAttr}${idxAttr}>`;
  });
}

/**
 * Atualiza (ou restaura para automático quando `widthPct === null`) o tamanho percentual
 * da imagem na posição `imgIndex` (base 0) dentro do HTML bruto do flashcard, sem alterar
 * marcações Cloze `{{c1::...}}`, fórmulas LaTeX ou texto ao redor.
 */
export function updateFlashcardImageWidthInHtml(
  rawHtml: string,
  imgIndex: number,
  widthPct: number | null,
): string {
  if (!rawHtml || imgIndex < 0 || !/<img\b/i.test(rawHtml)) return rawHtml;
  const clamped = widthPct !== null && Number.isFinite(widthPct) ? clampFlashcardImageWidth(widthPct) : null;
  let current = 0;
  return rawHtml.replace(/<img\b([^>]*?)(\/?)>/gi, (full, attrs: string, selfClose: string) => {
    const idx = current++;
    if (idx !== imgIndex) return full;
    const cleanedAttrs = attrs
      .replace(/\s*\bstyle\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s*\bdata-width\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .trimEnd();
    const stylePart = clamped !== null ? ` style="width: ${clamped}%"` : '';
    const suffix = selfClose ? ' /' : '';
    return `<img${cleanedAttrs}${stylePart}${suffix}>`;
  });
}

function tagRawFlashcardImageIndices(rawHtml: string): string {
  if (!rawHtml || !/<img\b/i.test(rawHtml)) return rawHtml;
  let current = 0;
  return rawHtml.replace(/<img\b([^>]*?)(\/?)>/gi, (_full, attrs: string, selfClose: string) => {
    const idx = current++;
    const cleanedAttrs = attrs
      .replace(/\s*\bdata-fc-idx\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .trimEnd();
    const suffix = selfClose ? ' /' : '';
    return `<img${cleanedAttrs} data-fc-idx="${idx}"${suffix}>`;
  });
}

const HTML_CACHE_MAX = 2500;
const sanitizeCache = new Map<string, string>();
const renderCache = new Map<string, string>();
const clozeCache = new Map<string, string>();
const interactiveCache = new Map<string, string>();

function cacheSet(map: Map<string, string>, key: string, value: string) {
  if (map.size >= HTML_CACHE_MAX) {
    const first = map.keys().next().value;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, value);
}

function stripClozeHighlightFallback(html: string): string {
  let out = '';
  let i = 0;
  const spanStack: boolean[] = [];

  while (i < html.length) {
    const lt = html.indexOf('<', i);
    if (lt === -1) {
      out += html.slice(i);
      break;
    }
    if (lt > i) out += html.slice(i, lt);

    const gt = html.indexOf('>', lt + 1);
    if (gt === -1) {
      out += html.slice(lt);
      break;
    }

    const tagStr = html.slice(lt, gt + 1);
    if (/^<\/span\s*>$/i.test(tagStr)) {
      const wasCloze = spanStack.pop();
      if (!wasCloze) out += tagStr;
      i = gt + 1;
      continue;
    }

    const openSpanMatch = /^<span(\s[^>]*)?>$/i.exec(tagStr);
    if (openSpanMatch) {
      const attrs = openSpanMatch[1] || '';
      const clsMatch = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const cls = clsMatch ? (clsMatch[1] ?? clsMatch[2] ?? clsMatch[3] ?? '') : '';
      const isCloze = /\bfc-cloze\b/i.test(cls);
      spanStack.push(isCloze);
      if (!isCloze) out += tagStr;
      i = gt + 1;
      continue;
    }

    if (/\bfc-cloze\b/i.test(tagStr)) {
      const cleanedTag = tagStr.replace(
        /\s*\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i,
        (_m, d1: string | undefined, d2: string | undefined) => {
          const tokens = (d1 ?? d2 ?? '')
            .split(/\s+/)
            .filter((t) => t && !/^(fc-cloze|revealed|blank)$/i.test(t));
          return tokens.length ? ` class="${tokens.join(' ')}"` : '';
        },
      );
      out += cleanedTag;
      i = gt + 1;
      continue;
    }

    out += tagStr;
    i = gt + 1;
  }

  return out;
}

/**
 * Remove marcações visuais transitórias de Cloze (`.fc-cloze`) de um trecho HTML,
 * preservando integralmente o conteúdo e toda a formatação semântica (negrito, itálico,
 * sublinhado, listas, tabelas etc.).
 */
export function stripClozeHighlightFromHtml(html: string): string {
  if (!html || !/\bfc-cloze\b/i.test(html)) return html;

  if (typeof document !== 'undefined') {
    const tpl = document.createElement('template');
    tpl.innerHTML = html;
    let el = tpl.content.querySelector('.fc-cloze');
    while (el) {
      const parent = el.parentNode;
      if (!parent) break;
      if (el.tagName === 'SPAN') {
        while (el.firstChild) {
          parent.insertBefore(el.firstChild, el);
        }
        parent.removeChild(el);
      } else {
        el.classList.remove('fc-cloze', 'revealed', 'blank');
        if (el.classList.length === 0) el.removeAttribute('class');
      }
      el = tpl.content.querySelector('.fc-cloze');
    }
    return tpl.innerHTML;
  }

  return stripClozeHighlightFallback(html);
}

function sanitizeFlashcardHtmlInternal(
  raw: string,
  keepImgIdx: boolean,
  keepClozeSpan = false,
): string {
  const withoutStaleCloze = keepClozeSpan ? raw : stripClozeHighlightFromHtml(raw);
  const protectedRaw = protectMathAngleBrackets(unwrapInlineWrappersAroundLists(withoutStaleCloze));
  let out: string;
  if (typeof window !== 'undefined' && typeof DOMPurify?.sanitize === 'function') {
    const purified = DOMPurify.sanitize(protectedRaw, {
      ALLOWED_TAGS: ALLOWED_FLASHCARD_TAGS,
      ALLOWED_ATTR: keepImgIdx ? ['class', 'src', 'alt', 'style', 'data-fc-idx'] : ['class', 'src', 'alt', 'style'],
      ALLOWED_URI_REGEXP: /^(?:data:image\/(?:png|jpeg|jpg|webp|gif);base64,|vertice-fc-img:\/\/img\/[a-f0-9]{64}\.(?:png|jpg|jpeg|webp|gif|bmp|avif|svg)$)/i,
    });
    out = filterUnsafeImages(purified, keepImgIdx);
  } else {
    // Fallback seguro para ambientes sem DOM (ex.: testes unitários em Node)
    const stripped = protectedRaw
      .replace(/<(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\/\1>/gi, '')
      .replace(/<\/?([a-z][a-z0-9]*)([^>]*)>/gi, (match, tagName: string, attrs: string) => {
        const tag = tagName.toLowerCase();
        if (!ALLOWED_FLASHCARD_TAGS.includes(tag)) {
          return '';
        }
        if (match.startsWith('</')) return tag === 'img' ? '' : `</${tag}>`;
        if (tag === 'img') {
          const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
          const src = (srcMatch?.[1] ?? srcMatch?.[2] ?? '').trim();
          if (!isSafeFlashcardImageDataUrl(src)) return '';
          const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
          const alt = (altMatch?.[1] ?? altMatch?.[2] ?? 'Imagem').replace(/[&<>"']/g, '') || 'Imagem';
          const styleMatch = attrs.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
          const widthPct = parseFlashcardImageWidth(styleMatch?.[1] ?? styleMatch?.[2]);
          const idxMatch = keepImgIdx ? attrs.match(/\bdata-fc-idx\s*=\s*(?:"(\d+)"|'(\d+)'|(\d+))/i) : null;
          const idx = parseSafeImgIdx(idxMatch?.[1] ?? idxMatch?.[2] ?? idxMatch?.[3]);
          const styleAttr = widthPct !== null ? ` style="width: ${widthPct}%"` : '';
          const idxAttr = idx !== null ? ` data-fc-idx="${idx}"` : '';
          return `<img class="fc-img" src="${src}" alt="${alt}"${styleAttr}${idxAttr}>`;
        }
        const cls = attrs.match(/\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
        const classAttr = cls ? ` class="${(cls[1] ?? cls[2] ?? '').replace(/[^a-zA-Z0-9_\-\s]/g, '')}"` : '';
        return tag === 'br' || tag === 'hr' ? `<${tag}>` : `<${tag}${classAttr}>`;
      });
    out = filterUnsafeImages(stripped, keepImgIdx);
  }
  return out;
}

export function sanitizeFlashcardHtml(raw: string): string {
  if (!raw) return '';
  const hit = sanitizeCache.get(raw);
  if (hit !== undefined) return hit;
  const out = sanitizeFlashcardHtmlInternal(raw, false, false);
  cacheSet(sanitizeCache, raw, out);
  return out;
}

/**
 * Sanitiza HTML do flashcard e renderiza fórmulas LaTeX/MathJax com KaTeX para exibição.
 * Mantém a sintaxe original intacta nos dados salvos para edição e exportação ao Anki.
 */
export function renderFlashcardHtml(raw: string): string {
  if (!raw) return '';
  const hit = renderCache.get(raw);
  if (hit !== undefined) return resolveFlashcardImagesInHtml(hit);

  const safe = sanitizeFlashcardHtml(raw);
  const out = renderMathInSanitizedHtml(safe);
  cacheSet(renderCache, raw, out);
  return resolveFlashcardImagesInHtml(out);
}

/**
 * Renderiza o HTML do flashcard para a tela de revisão mantendo `data-fc-idx` em cada `<img>`
 * com o índice posicional no HTML bruto (inclusive em cards Cloze com imagens ocultas).
 */
export function renderInteractiveFlashcardHtml(
  raw: string,
  cloze?: { activeIndex: number; reveal: boolean },
): string {
  if (!raw) return '';
  const key = cloze ? `c|${cloze.activeIndex}|${cloze.reveal ? 1 : 0}|${raw}` : `b|${raw}`;
  const hit = interactiveCache.get(key);
  if (hit !== undefined) return resolveFlashcardImagesInHtml(hit);

  const cleanedRaw = stripClozeHighlightFromHtml(raw);
  const tagged = tagRawFlashcardImageIndices(cleanedRaw);
  const expanded = cloze
    ? expandClozesWithMathAwareness(tagged, 'single', cloze.activeIndex, cloze.reveal)
    : tagged;
  const safe = sanitizeFlashcardHtmlInternal(expanded, true, Boolean(cloze));
  const out = renderMathInSanitizedHtml(safe);
  cacheSet(interactiveCache, key, out);
  return resolveFlashcardImagesInHtml(out);
}

export function stripHtmlToText(html: string): string {
  return String(html || '')
    .replace(/<(?:br|hr)\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|td|th|tr)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function hasFlashcardContent(html: string): boolean {
  if (!html) return false;
  if (stripHtmlToText(html).length > 0) return true;
  return /<img\b[^>]*\bsrc\s*=\s*(?:"(?:data:image\/|vertice-fc-img:\/\/img\/)|'(?:data:image\/|vertice-fc-img:\/\/img\/))/i.test(html);
}

export function renderClozeHtml(html: string, activeIndex: number, reveal: boolean): string {
  if (!html) return '';
  const key = `${activeIndex}|${reveal ? 1 : 0}|${html}`;
  const hit = clozeCache.get(key);
  if (hit !== undefined) return resolveFlashcardImagesInHtml(hit);

  const cleanedRaw = stripClozeHighlightFromHtml(html);
  const expanded = expandClozesWithMathAwareness(cleanedRaw, 'single', activeIndex, reveal);
  const safe = sanitizeFlashcardHtmlInternal(expanded, false, true);
  const out = renderMathInSanitizedHtml(safe);
  cacheSet(clozeCache, key, out);
  return resolveFlashcardImagesInHtml(out);
}

export function renderAllClozesHtml(html: string): string {
  if (!html) return '';
  const key = `all|${html}`;
  const hit = clozeCache.get(key);
  if (hit !== undefined) return resolveFlashcardImagesInHtml(hit);

  const cleanedRaw = stripClozeHighlightFromHtml(html);
  const expanded = expandClozesWithMathAwareness(cleanedRaw, 'all', 0, true);
  const safe = sanitizeFlashcardHtmlInternal(expanded, false, true);
  const out = renderMathInSanitizedHtml(safe);
  cacheSet(clozeCache, key, out);
  return resolveFlashcardImagesInHtml(out);
}

export interface BrowseCardGroup {
  key: string;
  kind: Flashcard['kind'];
  primary: Flashcard;
  cards: Flashcard[];
  clozeIndices: number[];
  tags: string[];
  allSuspended: boolean;
  totalReps: number;
  searchText: string;
}

export function groupFlashcardsForBrowse(cards: Flashcard[]): BrowseCardGroup[] {
  const groups: BrowseCardGroup[] = [];
  const multiMap = new Map<string, BrowseCardGroup>();

  for (let i = 0; i < cards.length; i++) {
    const c = cards[i];
    if (c.kind === 'cloze' || c.kind === 'occlusion') {
      const gKey = c.noteId
        ? `${c.kind}:note:${c.noteId}`
        : c.kind === 'occlusion'
          ? `occ:${c.id}`
          : `cloze:${c.subjectId || ''}:${c.header || ''}:${c.front}`;
      const existing = multiMap.get(gKey);
      if (existing) {
        existing.cards.push(c);
        const idx = c.clozeIndex || 1;
        if (!existing.clozeIndices.includes(idx)) existing.clozeIndices.push(idx);
        if ((c.clozeIndex || 1) < (existing.primary.clozeIndex || 1)) {
          existing.primary = c;
        }
        if (c.tags?.length) {
          for (const t of c.tags) {
            if (t && !existing.tags.includes(t)) existing.tags.push(t);
          }
        }
        if (!c.suspended) existing.allSuspended = false;
        existing.totalReps += c.reps || 0;
        continue;
      }

      const cleanFront = c.kind === 'cloze'
        ? stripHtmlToText(replaceClozes(c.front, (m) => m.answer))
        : stripHtmlToText(c.front);
      const occLabels = c.kind === 'occlusion' && c.occlusion?.masks?.length
        ? c.occlusion.masks.map((m) => m.label || '').filter(Boolean).join(' ')
        : '';
      const entry: BrowseCardGroup = {
        key: gKey,
        kind: c.kind,
        primary: c,
        cards: [c],
        clozeIndices: [c.clozeIndex || 1],
        tags: [...(c.tags || [])],
        allSuspended: Boolean(c.suspended),
        totalReps: c.reps || 0,
        searchText: `${c.header || ''} ${cleanFront} ${occLabels} ${stripHtmlToText(c.extra || '')} ${c.kind === 'occlusion' ? 'oclusao imagem' : ''} ${(c.tags || []).join(' ')}`.toLowerCase(),
      };
      multiMap.set(gKey, entry);
      groups.push(entry);
    } else {
      groups.push({
        key: `card:${c.id}`,
        kind: 'basic',
        primary: c,
        cards: [c],
        clozeIndices: [],
        tags: [...(c.tags || [])],
        allSuspended: Boolean(c.suspended),
        totalReps: c.reps || 0,
        searchText: `${c.header || ''} ${stripHtmlToText(c.front)} ${stripHtmlToText(c.back)} ${stripHtmlToText(c.extra || '')} ${(c.tags || []).join(' ')}`.toLowerCase(),
      });
    }
  }

  for (const g of multiMap.values()) {
    if (g.cards.length > 1) {
      g.cards.sort((a, b) => (a.clozeIndex || 1) - (b.clozeIndex || 1));
      g.clozeIndices.sort((a, b) => a - b);
      if (g.tags.length) {
        g.searchText = `${g.searchText} ${g.tags.join(' ').toLowerCase()}`;
      }
    }
  }

  return groups;
}

export function markdownToFlashcardHtml(md: string): string {
  if (!md) return '';
  const escaped = md
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const html = escaped
    .replace(/\*\*([\s\S]+?)\*\*/g, '<b>$1</b>')
    .replace(/__([\s\S]+?)__/g, '<u>$1</u>')
    .replace(/(^|[^*])\*([^*\n]+?)\*(?!\*)/g, '$1<i>$2</i>')
    .replace(/\n/g, '<br>');
  return sanitizeFlashcardHtml(html);
}

export function createInitialFlashcardFields(now = Date.now()): Pick<
  Flashcard,
  'state' | 'dueAt' | 'stability' | 'difficulty' | 'elapsedDays' | 'scheduledDays' | 'reps' | 'lapses' | 'step' | 'createdAt' | 'updatedAt'
> {
  return {
    state: 'new',
    dueAt: now,
    stability: 0,
    difficulty: 0,
    elapsedDays: 0,
    scheduledDays: 0,
    reps: 0,
    lapses: 0,
    step: 0,
    createdAt: now,
    updatedAt: now,
  };
}

// =============================================================================
// Manipulação de tags hierárquicas (separação `::` estilo Anki)
// =============================================================================

export function normalizeTagPath(raw: string): string {
  return raw
    .split('::')
    .map((s) => s.trim())
    .filter(Boolean)
    .join('::');
}

export function dedupeTags(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i < tags.length; i++) {
    const norm = normalizeTagPath(tags[i]);
    if (!norm) continue;
    const key = norm.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(norm);
  }
  return out;
}

export function parseTagInput(raw: string): string[] {
  if (!raw) return [];
  return dedupeTags(raw.split(/;+/));
}

export function renameTagPathInList(
  tags: readonly string[] | undefined,
  oldPath: string,
  newPath: string,
): { nextTags: string[] | undefined; changed: boolean } {
  const oldNorm = normalizeTagPath(oldPath);
  const newNorm = normalizeTagPath(newPath);
  if (!tags || tags.length === 0 || !oldNorm || !newNorm || oldNorm === newNorm) {
    return { nextTags: tags && tags.length ? [...tags] : undefined, changed: false };
  }

  const oldLower = oldNorm.toLowerCase();
  const oldPrefixLower = `${oldLower}::`;
  let matchedAny = false;
  const mapped: string[] = [];

  for (let i = 0; i < tags.length; i++) {
    const norm = normalizeTagPath(tags[i]);
    if (!norm) continue;
    const lower = norm.toLowerCase();
    if (lower === oldLower) {
      matchedAny = true;
      mapped.push(newNorm);
    } else if (lower.startsWith(oldPrefixLower)) {
      matchedAny = true;
      const suffix = norm.slice(oldNorm.length + 2);
      const next = normalizeTagPath(`${newNorm}::${suffix}`);
      if (next) mapped.push(next);
    } else {
      mapped.push(norm);
    }
  }

  if (!matchedAny) {
    return { nextTags: [...tags], changed: false };
  }

  const nextTags = dedupeTags(mapped);
  const changed =
    nextTags.length !== tags.length || nextTags.some((t, idx) => t !== tags[idx]);
  return {
    nextTags: nextTags.length ? nextTags : undefined,
    changed,
  };
}

export function removeTagPathFromList(
  tags: readonly string[] | undefined,
  targetPath: string,
): { nextTags: string[] | undefined; changed: boolean } {
  const targetNorm = normalizeTagPath(targetPath);
  if (!tags || tags.length === 0 || !targetNorm) {
    return { nextTags: tags && tags.length ? [...tags] : undefined, changed: false };
  }

  const targetLower = targetNorm.toLowerCase();
  const prefixLower = `${targetLower}::`;
  const kept: string[] = [];
  let removedAny = false;

  for (let i = 0; i < tags.length; i++) {
    const raw = tags[i];
    const norm = normalizeTagPath(raw);
    const lower = norm.toLowerCase();
    if (lower === targetLower || lower.startsWith(prefixLower)) {
      removedAny = true;
      continue;
    }
    if (norm) kept.push(raw);
  }

  if (!removedAny) {
    return { nextTags: [...tags], changed: false };
  }

  return {
    nextTags: kept.length ? kept : undefined,
    changed: true,
  };
}

export function applyBatchTagEdits(
  tags: readonly string[] | undefined,
  opts: { add?: readonly string[]; remove?: readonly string[] },
): { nextTags: string[] | undefined; changed: boolean } {
  const removeSet = new Set(
    (opts.remove || []).map((t) => normalizeTagPath(t).toLowerCase()).filter(Boolean),
  );
  const toAdd = dedupeTags(opts.add || []);
  const current = tags ? [...tags] : [];

  if (removeSet.size === 0 && toAdd.length === 0) {
    return { nextTags: current.length ? current : undefined, changed: false };
  }

  const next: string[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < current.length; i++) {
    const norm = normalizeTagPath(current[i]);
    if (!norm) continue;
    const lower = norm.toLowerCase();
    if (removeSet.has(lower)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    next.push(norm);
  }

  for (let i = 0; i < toAdd.length; i++) {
    const tag = toAdd[i];
    const lower = tag.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    next.push(tag);
  }

  const changed =
    next.length !== current.length || next.some((t, idx) => t !== current[idx]);
  return {
    nextTags: next.length ? next : undefined,
    changed,
  };
}

