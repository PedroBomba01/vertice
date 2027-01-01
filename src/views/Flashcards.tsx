import {
  memo,
  startTransition,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  CornerUpLeft,
  Crop,
  Download,
  ExternalLink,
  FileText,
  Globe,
  GripVertical,
  Layers,
  ListChecks,
  MoreHorizontal,
  NotebookText,
  PauseCircle,
  Pencil,
  Play,
  PlayCircle,
  Plus,
  RotateCcw,
  ScanSearch,
  Search,
  Settings2,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  X,
} from 'lucide-react';
import { useStore, type FlashcardUndoSnapshot } from '../lib/store';
import { closeFlashcardModal, openFlashcardModal, useFlashcardDraft } from '../lib/flashcardDraft';
import { openAiWidget, startSnipToAi } from '../lib/aiWidget';
import { bridge } from '../lib/bridge';
import { useWeb } from '../lib/web';
import type {
  Flashcard,
  FlashcardCardStyle,
  FlashcardDeckOverride,
  FlashcardRating,
  FlashcardReviewLog,
  FlashcardSettings,
  FlashcardSource,
  Subject,
} from '../lib/types';
import {
  buildDailyReviewSeries,
  buildDeckHierarchy,
  buildReviewQueue,
  calendarDaysBetween,
  canDropDeck,
  createReviewOrderMaps,
  FC_FONT_SCALE_MAX,
  FC_FONT_SCALE_MIN,
  extractClozeTerms,
  flashcardColorVars,
  formatIntervalPt,
  groupFlashcardsForBrowse,
  indexTodayLogsByDeck,
  isBuriedToday,
  isSameMultiCardNote,
  normalizeTagPath,
  parseLearningStepsDetailed,
  parseTagInput,
  previewRatings,
  removeTagPathFromList,
  renameTagPathInList,
  renderAllClozesHtml,
  renderFlashcardHtml,
  renderInteractiveFlashcardHtml,
  resolveDeckFlashcardSettings,
  resolveFlashcardSettings,
  todayCountsForDecks,
  updateFlashcardImageWidthInHtml,
  type BrowseCardGroup,
  type DeckDropPosition,
  type ReviewOrderMaps,
} from '../lib/fsrs';
import { dayKey, googleSearchUrl, relDay, shortDate, todayKey, weekdayShort } from '../lib/util';
import { Collapse, Empty, Mark, Modal, Toggle, useMenu, type MenuItem } from '../components/ui';
import { ask } from '../lib/confirm';
import { AnkiTransferModal } from '../components/FlashcardModal';
import { FlashcardImageResizer } from '../components/FlashcardImageResizer';
import { ImageOcclusionView } from '../components/ImageOcclusion';
import { getWebFcImageVersion, subscribeWebFcImages } from '../lib/fcImageCache';
import { useIsMobile } from '../lib/useIsMobile';
import { handleFlashcardRichCopy } from '../lib/flashcardCopy';
import {
  detectStudyContextFromWebSignals,
  resolveFlashcardStudyContext,
  resolveValidSubjectId,
} from '../lib/studyDetect';
import { getBindingLabel, matchesKeybinding } from '../lib/keybindings';
import {
  buildTagTree,
  FilterSelectPopover,
  matchesTagPath,
  TagTreePopover,
  type FilterSelectOption,
  type TagTreeNode,
} from '../components/FlashcardFilterPopovers';
import {
  hasOpenBlockingOverlay,
  hasOpenBlockingPopup,
  hasOpenFlashcardEditorDrawer,
  shouldIgnoreViewShortcut,
} from '../lib/uiGuards';

const NO_SUBJECT = '_none';
const INITIAL_VISIBLE_ROWS = 40;
const LOAD_MORE_STEP = 60;

function foldSearchText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

interface ReviewScope {
  subjectId?: string;
  subjectIds?: string[];
  topicId?: string;
  label: string;
  randomize?: boolean;
  sessionId?: number;
}

interface DeckSummary {
  id: string;
  name: string;
  ink?: Subject['ink'];
  depth: number;
  parentId?: string;
  hasChildren: boolean;
  collapsed: boolean;
  directChildrenCount: number;
  subtreeIds: string[];
  total: number;
  mastered: number;
  hasCustomSettings: boolean;
  due: ReturnType<typeof buildReviewQueue>;
}

function groupStateLabel(group: BrowseCardGroup): { text: string; cls: string } {
  if (group.allSuspended) return { text: 'Suspenso', cls: 'suspended' };
  let hasLearning = false;
  let hasRelearning = false;
  let hasReview = false;
  for (const c of group.cards) {
    if (c.suspended) continue;
    if (c.state === 'learning') hasLearning = true;
    else if (c.state === 'relearning') hasRelearning = true;
    else if (c.state === 'review') hasReview = true;
  }
  if (hasRelearning) return { text: 'Reaprendendo', cls: 'relearning' };
  if (hasLearning) return { text: 'Aprendendo', cls: 'learning' };
  if (hasReview) return { text: 'Revisão', cls: 'review' };
  return { text: 'Novo', cls: 'new' };
}

function cardStateLabel(card: Flashcard): { text: string; cls: string } {
  if (card.suspended) return { text: 'Suspenso', cls: 'suspended' };
  if (card.state === 'relearning') return { text: 'Reaprendendo', cls: 'relearning' };
  if (card.state === 'learning') return { text: 'Aprendendo', cls: 'learning' };
  if (card.state === 'review') return { text: 'Revisão', cls: 'review' };
  return { text: 'Novo', cls: 'new' };
}

function cardNextDueText(card: Flashcard, now: number): string {
  if (card.suspended) return 'Pausado';
  if (card.state === 'new') return 'Novo';
  if (card.state === 'review') {
    const today = dayKey(now);
    const dueDay = dayKey(card.dueAt);
    if (dueDay <= today) return 'Vencido hoje';
    const calDays = calendarDaysBetween(now, card.dueAt);
    if (calDays === 1) return 'Amanhã';
    return shortDate(dueDay);
  }
  const diff = card.dueAt - now;
  if (diff <= 0) return 'Vencido agora';
  if (diff < 24 * 60 * 60 * 1000) return `em ${formatIntervalPt(diff)}`;
  return shortDate(dayKey(card.dueAt));
}

function groupNextDueText(group: BrowseCardGroup, now: number): string {
  if (group.allSuspended) return 'Pausado';
  const active = group.cards.filter((c) => !c.suspended);
  const nonNew = active.filter((c) => c.state !== 'new');
  if (!nonNew.length) return 'Aguardando 1ª revisão';
  let earliestCard = nonNew[0];
  for (let i = 1; i < nonNew.length; i++) {
    if (nonNew[i].dueAt < earliestCard.dueAt) earliestCard = nonNew[i];
  }
  return cardNextDueText(earliestCard, now);
}

function openCardSource(source: FlashcardSource) {
  const st = useStore.getState();
  if (source.kind === 'pdf' && source.id) {
    st.openPdf(source.id, source.page);
  } else if (source.kind === 'summary' && source.id) {
    st.openSummary(source.id);
  } else if (source.kind === 'question' && source.id) {
    st.jumpToQuestion(source.id);
  } else if (source.kind === 'web' && source.url) {
    if (bridge.native) {
      useWeb.getState().open(source.url, { title: source.title });
      st.go('web');
    } else {
      bridge.external(source.url);
    }
  }
}

function SourceIcon({ kind }: { kind: FlashcardSource['kind'] }) {
  if (kind === 'pdf') return <FileText size={13} />;
  if (kind === 'summary') return <NotebookText size={13} />;
  if (kind === 'question') return <ListChecks size={13} />;
  if (kind === 'web') return <Globe size={13} />;
  return <ExternalLink size={13} />;
}

export default function Flashcards({
  embedded = false,
  scopeSubjectId,
  scopeTopicId,
}: {
  embedded?: boolean;
  scopeSubjectId?: string;
  scopeTopicId?: string;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const allCards = useStore((s) => s.data.flashcards) || [];
  const allLogs = useStore((s) => s.data.flashcardLogs) || [];
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const rawFcSettings = useStore((s) => s.data.settings.flashcards);
  const fcSettings = useMemo(() => resolveFlashcardSettings(rawFcSettings), [rawFcSettings]);
  const colorVars = useMemo(() => flashcardColorVars(fcSettings, theme) as CSSProperties, [fcSettings, theme]);
  const isMobile = useIsMobile();
  const fcImgVersion = useSyncExternalStore(subscribeWebFcImages, getWebFcImageVersion, getWebFcImageVersion);
  void fcImgVersion;

  const {
    go,
    setSettingsTab,
    addSubject,
    updateSubject,
    removeFlashcard,
    removeClozeCard,
    removeFlashcardsBatch,
    toggleSuspendFlashcard,
    setFlashcardsSuspendedBatch,
    resetFlashcardProgress,
    resetFlashcardsBatch,
    moveFlashcardsDeck,
    renameFlashcardTag,
    removeFlashcardTag,
    updateFlashcardsTagsBatch,
    updateFlashcard,
    reviewFlashcard,
    restoreFlashcardSnapshot,
    updateFlashcardSettings,
    updateFlashcardDeckOverride,
    moveFlashcardDeckHierarchy,
    toggleFlashcardDeckCollapsed,
    notify,
  } = useStore.getState();

  const [tab, setTab] = useState<'baralhos' | 'explorar'>(scopeTopicId ? 'explorar' : 'baralhos');
  const [reviewScope, setReviewScope] = useState<ReviewScope | null>(null);

  useLayoutEffect(() => {
    const active = Boolean(reviewScope);
    useStore.getState().setFlashcardReviewActive(active);
    return () => {
      if (active) useStore.getState().setFlashcardReviewActive(false);
    };
  }, [reviewScope]);

  useEffect(() => {
    if (!reviewScope) return;
    const onMobileBack = () => setReviewScope(null);
    window.addEventListener('vertice:mobile-back', onMobileBack);
    return () => window.removeEventListener('vertice:mobile-back', onMobileBack);
  }, [reviewScope]);
  const [transferModal, setTransferModal] = useState<{ tab: 'import' | 'export'; scope?: string } | null>(null);
  const [openMenuDeckId, setOpenMenuDeckId] = useState<string | null>(null);
  const [renameDeck, setRenameDeck] = useState<{ id: string; name: string } | null>(null);
  const [renameTagTarget, setRenameTagTarget] = useState<TagTreeNode | null>(null);
  const [bulkTagsOpen, setBulkTagsOpen] = useState(false);
  const [settingsDeck, setSettingsDeck] = useState<{ id: string; name: string } | null>(null);
  const [deckDrag, setDeckDrag] = useState<{
    fromId: string;
    fromDepth: number;
    overId: string | null;
    pos: DeckDropPosition;
  } | null>(null);

  const flashcardExploreQuery = useStore((s) => s.flashcardExploreQuery);
  const clearFlashcardExploreQuery = useStore((s) => s.clearFlashcardExploreQuery);

  // Filtros de Explorar
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [filterSubj, setFilterSubj] = useState<string>(scopeSubjectId || 'all');
  const [filterState, setFilterState] = useState<'all' | 'due' | 'new' | 'learning' | 'review' | 'suspended'>('all');
  const [filterTag, setFilterTag] = useState<string>('all');
  const [openFilterMenu, setOpenFilterMenu] = useState<'subj' | 'state' | 'tag' | null>(null);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_ROWS);
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const loadMoreRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Recebe buscas abertas explicitamente em "Abrir em Explorar" na barra lateral de busca
  useEffect(() => {
    if (embedded || !flashcardExploreQuery) return;
    setReviewScope(null);
    setTab('explorar');
    setFilterSubj('all');
    setFilterState('all');
    setFilterTag('all');
    setQuery(flashcardExploreQuery.query);
    clearFlashcardExploreQuery();
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
      if (flashcardExploreQuery.query) searchInputRef.current?.select();
    });
  }, [embedded, flashcardExploreQuery, clearFlashcardExploreQuery]);

  const toggleExpanded = (key: string, card?: Flashcard) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      const opening = !next.has(key);
      if (opening) {
        next.add(key);
        if (card) {
          const sid = resolveFlashcardStudyContext(card, subjects, scopeSubjectId).subjectId;
          if (sid) useStore.getState().reportStudySubject(sid);
        }
      } else {
        next.delete(key);
      }
      return next;
    });
  };

  useEffect(() => {
    let id = resolveValidSubjectId(scopeSubjectId, subjects);
    if (!id && tab === 'explorar') {
      if (filterSubj !== 'all' && filterSubj !== NO_SUBJECT) {
        id = resolveValidSubjectId(filterSubj, subjects);
      } else if (filterTag !== 'all') {
        id = detectStudyContextFromWebSignals({ breadcrumbs: [filterTag] }, subjects).subjectId;
      }
    }
    if (id) useStore.getState().reportStudySubject(id);
  }, [scopeSubjectId, tab, filterSubj, filterTag, subjects]);

  // Fecha o menu de três pontos ao clicar fora ou apertar Esc
  useEffect(() => {
    if (!openMenuDeckId) return;
    const onPointer = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.fc-deck-menu-wrap')) return;
      setOpenMenuDeckId(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenMenuDeckId(null);
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenuDeckId]);

  const scopedCards = useMemo(() => {
    if (!scopeSubjectId && !scopeTopicId) return allCards;
    return allCards.filter((c) => {
      if (scopeSubjectId && c.subjectId !== scopeSubjectId) return false;
      if (scopeTopicId && c.topicId !== scopeTopicId) return false;
      return true;
    });
  }, [allCards, scopeSubjectId, scopeTopicId]);

  const hasLearningCards = useMemo(
    () => scopedCards.some((c) => !c.suspended && (c.state === 'learning' || c.state === 'relearning')),
    [scopedCards],
  );

  // Mantém a fila atualizada na virada do dia e a cada 30s quando há cards em aprendizagem
  const minuteTick = useStore((s) => Math.floor(s.now / 60000));
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (!reviewScope) setNowTick(Date.now());
  }, [minuteTick, reviewScope]);
  useEffect(() => {
    if (!hasLearningCards || reviewScope) return;
    const id = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(id);
  }, [hasLearningCards, reviewScope]);

  const todayIndex = useMemo(
    () => indexTodayLogsByDeck(allLogs, nowTick, fcSettings.dayRolloverHour),
    [allLogs, nowTick, fcSettings.dayRolloverHour],
  );
  const todayCounts = useMemo(
    () => (scopeSubjectId ? todayCountsForDecks(todayIndex, [scopeSubjectId]) : todayIndex.all),
    [todayIndex, scopeSubjectId],
  );
  const globalQueueSettings = useMemo(
    () => (scopeSubjectId ? resolveDeckFlashcardSettings(fcSettings, scopeSubjectId) : fcSettings),
    [fcSettings, scopeSubjectId],
  );

  const globalDue = useMemo(
    () => buildReviewQueue(scopedCards, allLogs, globalQueueSettings, nowTick, todayCounts),
    [scopedCards, allLogs, globalQueueSettings, nowTick, todayCounts],
  );

  const todayStats = useMemo(() => {
    const startOfTodayMs = todayCounts.startOfTodayMs;
    const endOfTodayMs = todayCounts.endOfTodayMs;
    const sevenDaysAgo = nowTick - 7 * 24 * 60 * 60 * 1000;
    let reviewedToday = 0;
    let passed7d = 0;
    let total7d = 0;
    for (let i = 0; i < allLogs.length; i++) {
      const l = allLogs[i];
      if (scopeSubjectId && l.subjectId !== scopeSubjectId) continue;
      if (l.reviewedAt >= startOfTodayMs && l.reviewedAt <= endOfTodayMs) reviewedToday++;
      if (l.reviewedAt >= sevenDaysAgo) {
        total7d++;
        if (l.rating >= 2) passed7d++;
      }
    }
    return {
      reviewedToday,
      retention7d: total7d > 0 ? Math.round((passed7d / total7d) * 100) : null,
    };
  }, [allLogs, scopeSubjectId, todayCounts.startOfTodayMs, todayCounts.endOfTodayMs, nowTick]);

  // Agrupamento O(N) dos cards por baralho (elimina varredura O(subjects * cards))
  const cardsByDeck = useMemo(() => {
    const map = new Map<string, Flashcard[]>();
    for (let i = 0; i < scopedCards.length; i++) {
      const c = scopedCards[i];
      const key = c.subjectId || NO_SUBJECT;
      let bucket = map.get(key);
      if (!bucket) {
        bucket = [];
        map.set(key, bucket);
      }
      bucket.push(c);
    }
    return map;
  }, [scopedCards]);

  // Baralhos agrupados por matéria e organizados na hierarquia escolhida pelo usuário
  const deckTree = useMemo(() => {
    type BaseDeck = {
      id: string;
      name: string;
      ink?: Subject['ink'];
      directDue: number;
      directTotal: number;
    };

    const activeIds = new Set<string>();
    for (const s of subjects) {
      if (scopeSubjectId && s.id !== scopeSubjectId) continue;
      const cards = cardsByDeck.get(s.id) || [];
      if (cards.length > 0 || scopeSubjectId) {
        activeIds.add(s.id);
      }
    }
    if (!scopeSubjectId) {
      const unassigned = cardsByDeck.get(NO_SUBJECT);
      if (unassigned && unassigned.length) activeIds.add(NO_SUBJECT);
    }

    // Mantém baralhos pais ativos caso tenham subbaralhos com cards
    if (!scopeSubjectId && fcSettings.deckLayout) {
      const subjectIdsSet = new Set(subjects.map((s) => s.id));
      const pending = Array.from(activeIds);
      while (pending.length > 0) {
        const cur = pending.pop()!;
        const parentId = fcSettings.deckLayout[cur]?.parentId;
        if (parentId && subjectIdsSet.has(parentId) && !activeIds.has(parentId)) {
          activeIds.add(parentId);
          pending.push(parentId);
        }
      }
    }

    const baseList: BaseDeck[] = [];
    for (const s of subjects) {
      if (!activeIds.has(s.id)) continue;
      const cards = cardsByDeck.get(s.id) || [];
      const deckCfg = resolveDeckFlashcardSettings(fcSettings, s.id);
      const deckToday = todayCountsForDecks(todayIndex, [s.id]);
      const due = buildReviewQueue(cards, allLogs, deckCfg, nowTick, deckToday);
      baseList.push({
        id: s.id,
        name: s.name,
        ink: s.ink,
        directDue: due.totalDue,
        directTotal: cards.length,
      });
    }

    if (activeIds.has(NO_SUBJECT)) {
      const unassigned = cardsByDeck.get(NO_SUBJECT) || [];
      const deckCfg = resolveDeckFlashcardSettings(fcSettings, NO_SUBJECT);
      const deckToday = todayCountsForDecks(todayIndex, [NO_SUBJECT]);
      const due = buildReviewQueue(unassigned, allLogs, deckCfg, nowTick, deckToday);
      baseList.push({
        id: NO_SUBJECT,
        name: 'Sem matéria',
        directDue: due.totalDue,
        directTotal: unassigned.length,
      });
    }

    baseList.sort(
      (a, b) =>
        b.directDue - a.directDue ||
        b.directTotal - a.directTotal ||
        a.name.localeCompare(b.name, 'pt-BR'),
    );

    const hierarchy = buildDeckHierarchy(baseList, scopeSubjectId ? undefined : fcSettings.deckLayout);

    const summarize = (node: (typeof hierarchy.all)[number]): DeckSummary => {
      const subtreeIds = [node.item.id, ...node.descendantIds];
      const subtreeCards: Flashcard[] = [];
      let mastered = 0;
      for (const did of subtreeIds) {
        const list = cardsByDeck.get(did);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const c = list[i];
          subtreeCards.push(c);
          if (!c.suspended && c.state === 'review' && c.scheduledDays >= 7) mastered++;
        }
      }
      const deckCfg = resolveDeckFlashcardSettings(fcSettings, node.item.id);
      const subtreeToday = todayCountsForDecks(todayIndex, subtreeIds);
      const due = buildReviewQueue(subtreeCards, allLogs, deckCfg, nowTick, subtreeToday);
      return {
        id: node.item.id,
        name: node.item.name,
        ink: node.item.ink,
        depth: node.depth,
        parentId: node.parentId,
        hasChildren: node.hasChildren,
        collapsed: node.collapsed,
        directChildrenCount: node.childIds.length,
        subtreeIds,
        total: subtreeCards.length,
        mastered,
        hasCustomSettings: Boolean(fcSettings.deckOverrides?.[node.item.id]),
        due,
      };
    };

    const visibleDecks = hierarchy.visible.map(summarize);
    const allDecks = hierarchy.all.map(summarize);
    const subtreeMap = new Map<string, Set<string>>();
    for (const d of allDecks) {
      subtreeMap.set(d.id, new Set(d.subtreeIds));
    }

    return {
      visibleDecks,
      allDecks,
      orderedIds: hierarchy.orderedIds,
      subtreeMap,
    };
  }, [subjects, cardsByDeck, scopeSubjectId, allLogs, fcSettings, nowTick, todayIndex]);

  const decks = deckTree.visibleDecks;
  const hasAnyNestedDeck = useMemo(() => deckTree.allDecks.some((d) => d.depth > 0), [deckTree.allDecks]);
  const canDragDecks = !scopeSubjectId && deckTree.allDecks.length > 1;

  // Agrupa notas Cloze irmãs (c1, c2, ...) em 1 único item no Explorar + pré-calcula busca
  const browseGroups = useMemo(() => groupFlashcardsForBrowse(scopedCards), [scopedCards]);

  const tagTree = useMemo(() => buildTagTree(browseGroups), [browseGroups]);
  const allTagPaths = useMemo(() => {
    const out: string[] = [];
    const seen = new Set<string>();
    const walk = (nodes: TagTreeNode[]) => {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const key = n.fullPath.toLowerCase();
        if (!seen.has(key)) {
          seen.add(key);
          out.push(n.fullPath);
        }
        if (n.children.length > 0) walk(n.children);
      }
    };
    walk(tagTree);
    return out;
  }, [tagTree]);

  const subjectFilterOptions = useMemo<FilterSelectOption[]>(() => {
    const countsByDeck = new Map<string, number>();
    for (let i = 0; i < browseGroups.length; i++) {
      const key = browseGroups[i].primary.subjectId || NO_SUBJECT;
      countsByDeck.set(key, (countsByDeck.get(key) || 0) + 1);
    }
    const subtreeCount = (deckId: string) => {
      const sub = deckTree.subtreeMap.get(deckId);
      if (!sub) return countsByDeck.get(deckId) || 0;
      let sum = 0;
      for (const id of sub) sum += countsByDeck.get(id) || 0;
      return sum;
    };

    const opts: FilterSelectOption[] = [
      { value: 'all', label: 'Todas as matérias', count: browseGroups.length },
    ];
    for (const d of deckTree.allDecks) {
      opts.push({
        value: d.id,
        label: d.name,
        depth: d.depth,
        count: subtreeCount(d.id),
      });
    }
    for (const s of subjects) {
      if (!deckTree.subtreeMap.has(s.id)) {
        opts.push({ value: s.id, label: s.name, count: countsByDeck.get(s.id) || 0 });
      }
    }
    if (!deckTree.subtreeMap.has(NO_SUBJECT)) {
      opts.push({
        value: NO_SUBJECT,
        label: 'Sem matéria',
        count: countsByDeck.get(NO_SUBJECT) || 0,
      });
    }
    return opts;
  }, [browseGroups, deckTree.allDecks, deckTree.subtreeMap, subjects]);

  const statusFilterOptions = useMemo<FilterSelectOption[]>(
    () => [
      { value: 'all', label: 'Todos os status' },
      { value: 'due', label: 'Para revisar hoje', dotColor: 'var(--amber)' },
      { value: 'new', label: 'Novos', dotColor: 'var(--water)' },
      { value: 'learning', label: 'Aprendendo', dotColor: 'var(--fire)' },
      { value: 'review', label: 'Em revisão', dotColor: 'var(--go)' },
      { value: 'suspended', label: 'Suspensos', dotColor: 'var(--text-3)' },
    ],
    [],
  );

  const filteredBrowse = useMemo(() => {
    const q = foldSearchText(deferredQuery);
    const endMs = todayCounts.endOfTodayMs;
    const learnCutoff = nowTick + 20 * 60000;
    const filterSubtree = !scopeSubjectId && filterSubj !== 'all' ? deckTree.subtreeMap.get(filterSubj) : undefined;

    return browseGroups.filter((g) => {
      const p = g.primary;
      if (!scopeSubjectId && filterSubj !== 'all') {
        const cardDeck = p.subjectId || NO_SUBJECT;
        if (filterSubtree) {
          if (!filterSubtree.has(cardDeck)) return false;
        } else if (filterSubj === NO_SUBJECT && p.subjectId) {
          return false;
        } else if (filterSubj !== NO_SUBJECT && p.subjectId !== filterSubj) {
          return false;
        }
      }
      if (filterTag !== 'all' && !matchesTagPath(g.tags, filterTag)) return false;

      if (filterState === 'suspended') {
        if (!g.cards.some((c) => c.suspended)) return false;
      } else if (filterState === 'new') {
        if (!g.cards.some((c) => !c.suspended && c.state === 'new')) return false;
      } else if (filterState === 'learning') {
        if (!g.cards.some((c) => !c.suspended && (c.state === 'learning' || c.state === 'relearning'))) return false;
      } else if (filterState === 'review') {
        if (!g.cards.some((c) => !c.suspended && c.state === 'review')) return false;
      } else if (filterState === 'due') {
        const hasDue = g.cards.some((c) => {
          if (c.suspended || isBuriedToday(c, todayCounts.todayStr)) return false;
          if (c.state === 'review') return c.dueAt <= endMs;
          if (c.state === 'learning' || c.state === 'relearning') return c.dueAt <= learnCutoff;
          return true;
        });
        if (!hasDue) return false;
      }

      if (q && !foldSearchText(g.searchText).includes(q)) return false;
      return true;
    });
  }, [browseGroups, scopeSubjectId, filterSubj, deckTree.subtreeMap, filterTag, filterState, deferredQuery, todayCounts.endOfTodayMs, todayCounts.todayStr, nowTick]);

  const filteredSuspendStats = useMemo(() => {
    const activeIds: string[] = [];
    const suspendedIds: string[] = [];
    let activeGroups = 0;
    let suspendedGroups = 0;
    for (let i = 0; i < filteredBrowse.length; i++) {
      const g = filteredBrowse[i];
      let hasActive = false;
      let hasSuspended = false;
      for (let j = 0; j < g.cards.length; j++) {
        const c = g.cards[j];
        if (c.suspended) {
          suspendedIds.push(c.id);
          hasSuspended = true;
        } else {
          activeIds.push(c.id);
          hasActive = true;
        }
      }
      if (hasActive) activeGroups++;
      if (hasSuspended) suspendedGroups++;
    }
    return { activeIds, suspendedIds, activeGroups, suspendedGroups };
  }, [filteredBrowse]);

  // Reinicia paginação ao mudar filtros ou aba
  useEffect(() => {
    setVisibleCount(INITIAL_VISIBLE_ROWS);
  }, [tab, filterSubj, filterState, filterTag, deferredQuery]);

  // Carregamento incremental suave ao rolar a lista de Explorar
  const hasMoreRows = visibleCount < filteredBrowse.length;
  useEffect(() => {
    if (tab !== 'explorar' && !scopeTopicId) return;
    if (!hasMoreRows) return;
    const el = loadMoreRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisibleCount((prev) => Math.min(filteredBrowse.length, prev + LOAD_MORE_STEP));
        }
      },
      { rootMargin: '450px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [tab, scopeTopicId, hasMoreRows, filteredBrowse.length]);

  const visibleBrowse = useMemo(
    () => filteredBrowse.slice(0, visibleCount),
    [filteredBrowse, visibleCount],
  );

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const topicMapsBySubject = useMemo(() => {
    const out = new Map<string, Map<string, string>>();
    for (const s of subjects) {
      out.set(s.id, new Map(s.topics.map((t) => [t.id, t.title])));
    }
    return out;
  }, [subjects]);

  const startReview = (scope: ReviewScope) => {
    setNowTick(Date.now());
    const scopeSid = scope.subjectId && scope.subjectId !== NO_SUBJECT
      ? resolveValidSubjectId(scope.subjectId, subjects)
      : undefined;
    if (scopeSid) useStore.getState().reportStudySubject(scopeSid);
    const randomize = Boolean(
      scope.randomize || (!scope.subjectId && !scope.topicId) || (scope.subjectIds?.length ?? 0) > 1,
    );
    setReviewScope({
      ...scope,
      randomize,
      sessionId: Date.now() + Math.random(),
    });
  };

  if (reviewScope) {
    return (
      <div className={embedded ? 'fc-page fc-review-page' : 'page fc-review-page'} style={colorVars}>
        <ReviewSession
          key={reviewScope.sessionId ?? 0}
          scope={reviewScope}
          allCards={allCards}
          allLogs={allLogs}
          fcSettings={fcSettings}
          subjectMap={subjectMap}
          onExit={() => {
            setReviewScope(null);
            setNowTick(Date.now());
          }}
          onReview={reviewFlashcard}
          onUndo={restoreFlashcardSnapshot}
          onUpdateCard={updateFlashcard}
          onToggleSuspend={(id) => {
            toggleSuspendFlashcard(id);
            notify('Status do flashcard atualizado.');
          }}
          onReset={(id) => {
            resetFlashcardProgress(id);
            notify('Progresso do flashcard reiniciado.');
          }}
          onDeleteCard={(id) => {
            removeFlashcard(id);
            notify('Flashcard excluído.');
          }}
          onDeleteCloze={(card) => {
            removeClozeCard(card.id);
            notify(
              card.kind === 'occlusion'
                ? `Grupo #${card.clozeIndex || 1} removido.`
                : `Omissão c${card.clozeIndex || 1} removida.`,
            );
          }}
          onChangeFontScale={(fontScale) => updateFlashcardSettings({ fontScale })}
          onChangeCardStyle={(cardStyle) => updateFlashcardSettings({ cardStyle })}
        />
      </div>
    );
  }

  const openNew = () =>
    openFlashcardModal({
      subjectId: scopeSubjectId || (filterSubj !== 'all' && filterSubj !== NO_SUBJECT ? filterSubj : undefined),
      topicId: scopeTopicId,
    });

  const openFcSettings = () => {
    setSettingsTab('flashcards');
    go('ajustes');
  };

  const switchTab = (next: 'baralhos' | 'explorar') => {
    startTransition(() => setTab(next));
  };

  const openDeckInBrowse = (deckId: string) => {
    setOpenMenuDeckId(null);
    startTransition(() => {
      setFilterSubj(deckId);
      setTab('explorar');
    });
  };

  const deleteDeckCards = async (d: DeckSummary) => {
    setOpenMenuDeckId(null);
    const ids: string[] = [];
    for (const did of d.subtreeIds) {
      const list = cardsByDeck.get(did);
      if (list) {
        for (const c of list) ids.push(c.id);
      }
    }
    if (!ids.length) return;
    const hasSubdecks = d.subtreeIds.length > 1;
    const ok = await ask(
      `Apagar ${ids.length} ${ids.length === 1 ? 'card' : 'cards'} de "${d.name}"${hasSubdecks ? ' e subbaralhos' : ''}?`,
      {
        text: hasSubdecks
          ? 'Os flashcards deste baralho e de seus subbaralhos serão removidos permanentemente (as matérias do edital não são afetadas).'
          : 'Os flashcards deste baralho serão removidos permanentemente (a matéria do edital não é afetada).',
        action: 'Apagar baralho',
        danger: true,
      },
    );
    if (ok) {
      removeFlashcardsBatch(ids);
      notify(`${ids.length} ${ids.length === 1 ? 'card apagado' : 'cards apagados'}.`);
    }
  };

  const content = (
    <div className="fc-page" style={colorVars}>
      {!embedded && (
        isMobile ? (
          <div className="m-top-head fc-m-head">
            <h1>Flashcards</h1>
            <div className="fc-m-head-acts">
              <button
                type="button"
                className="m-icon-box"
                onClick={() => setTransferModal({ tab: 'import', scope: scopeSubjectId })}
                title="Importar ou exportar Anki"
                aria-label="Importar ou exportar Anki"
              >
                <ArrowUpDown size={17} />
              </button>
              <button
                type="button"
                className="m-icon-box"
                onClick={openNew}
                title="Novo card"
                aria-label="Novo card"
              >
                <Plus size={18} />
              </button>
              {globalDue.totalDue > 0 && (
                <button
                  type="button"
                  className="btn primary fc-m-rev-btn"
                  onClick={() => startReview({ label: 'Todos os baralhos' })}
                >
                  <Play size={14} />Revisar ({globalDue.totalDue})
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="page-head">
            <div>
              <h1>Flashcards</h1>
            </div>
            <div className="actions">
              <button
                type="button"
                className="icon-btn"
                onClick={() => setTransferModal({ tab: 'import', scope: scopeSubjectId })}
                title="Importar do Anki ou exportar baralhos"
                aria-label="Importar ou exportar para o Anki"
              >
                <ArrowUpDown size={16} />
              </button>
              <button type="button" className="btn" onClick={openNew}>
                <Plus size={14} />Novo card
              </button>
              {globalDue.totalDue > 0 && (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => startReview({ label: 'Todos os baralhos' })}
                >
                  <Play size={14} />Revisar agora ({globalDue.totalDue})
                </button>
              )}
            </div>
          </div>
        )
      )}

      {embedded && (
        <div className="class-bar">
          <span className="class-sec-label num">
            {scopedCards.length === 0
              ? 'Nenhum flashcard vinculado ainda'
              : `${scopedCards.length} ${scopedCards.length === 1 ? 'card' : 'cards'} · ${globalDue.totalDue} para revisar`}
          </span>
          <div className="class-add-row">
            {!scopeTopicId && (
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => setTransferModal({ tab: 'import', scope: scopeSubjectId })}
                title="Importar do Anki ou exportar baralhos"
                aria-label="Importar ou exportar para o Anki"
              >
                <ArrowUpDown size={14} />
              </button>
            )}
            <button type="button" className="btn sm" onClick={openNew}>
              <Plus size={13} />Novo card
            </button>
            {globalDue.totalDue > 0 && (
              <button
                type="button"
                className="btn sm primary"
                onClick={() =>
                  startReview({
                    subjectId: scopeSubjectId,
                    topicId: scopeTopicId,
                    label: scopeTopicId ? 'Assunto atual' : 'Todos os baralhos',
                  })
                }
              >
                <Play size={13} />Revisar ({globalDue.totalDue})
              </button>
            )}
          </div>
        </div>
      )}

      {scopedCards.length === 0 ? (
        <Empty
          icon={<Layers size={20} />}
          title="Crie seu primeiro flashcard"
          text="Adicione cards com texto ou print de tela, gere com IA a partir de qualquer trecho ou importe do Anki."
        >
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button type="button" className="btn primary" onClick={openNew}>
              <Plus size={14} />Novo flashcard
            </button>
            <button type="button" className="btn" onClick={() => setTransferModal({ tab: 'import', scope: scopeSubjectId })}>
              <ArrowUpDown size={14} />Importar do Anki
            </button>
          </div>
        </Empty>
      ) : (
        <>
          {!scopeTopicId && (
            <div className="fc-kpi-strip">
              <div className="fc-kpi">
                <span>Revisados hoje{todayStats.retention7d !== null ? ` · ${todayStats.retention7d}% (7d)` : ''}</span>
                <b className="num">{todayStats.reviewedToday}</b>
              </div>
              <div className="fc-kpi">
                <span>Novos hoje</span>
                <b className="num c-new">{globalDue.newCount}</b>
              </div>
              <div className="fc-kpi">
                <span>Aprendendo</span>
                <b className="num c-learn">{globalDue.learningCount}</b>
              </div>
              <div className="fc-kpi">
                <span>A revisar</span>
                <b className="num c-rev">{globalDue.reviewCount}</b>
              </div>
            </div>
          )}

          {!scopeTopicId && (
            <div className="fc-subtabs">
              <div className="seg" role="tablist" aria-label="Visualização dos flashcards">
                <button type="button" role="tab" aria-pressed={tab === 'baralhos'} onClick={() => switchTab('baralhos')}>
                  Baralhos ({deckTree.allDecks.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-pressed={tab === 'explorar'}
                  onClick={() => switchTab('explorar')}
                  title={`${browseGroups.length} notas (${scopedCards.length} cartões)`}
                >
                  Explorar cards ({browseGroups.length})
                </button>
              </div>
            </div>
          )}

          {tab === 'baralhos' && !scopeTopicId ? (
            <>
            <div className="fc-decks">
              {decks.map((d, deckIdx) => {
                const progress = d.total > 0 ? d.mastered / d.total : 0;
                const menuOpen = openMenuDeckId === d.id;
                const isDragging = deckDrag?.fromId === d.id;
                const dropPos = deckDrag && deckDrag.overId === d.id && deckDrag.fromId !== d.id ? deckDrag.pos : null;
                const rowClass = [
                  'fc-deck-row',
                  d.depth > 0 ? 'nested' : '',
                  menuOpen ? 'menu-open' : '',
                  isDragging ? 'dragging' : '',
                  dropPos === 'before' ? 'drop-before' : '',
                  dropPos === 'after' ? 'drop-after' : '',
                  dropPos === 'inside' ? 'drop-inside' : '',
                ].filter(Boolean).join(' ');

                return (
                  <div
                    key={d.id}
                    className={rowClass}
                    style={{ '--fc-deck-depth': d.depth } as CSSProperties}
                    draggable={!isMobile && canDragDecks && !menuOpen && !renameDeck && !settingsDeck}
                    onDragStart={(e) => {
                      if (!canDragDecks) return;
                      setOpenMenuDeckId(null);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', d.id);
                      setDeckDrag({ fromId: d.id, fromDepth: d.depth, overId: null, pos: 'after' });
                    }}
                    onDragOver={(e) => {
                      if (!deckDrag) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
                      const pos: DeckDropPosition = ratio < 0.28 ? 'before' : ratio > 0.72 ? 'after' : 'inside';
                      if (!canDropDeck(deckTree.orderedIds, fcSettings.deckLayout, deckDrag.fromId, d.id, pos)) {
                        e.dataTransfer.dropEffect = 'none';
                        if (deckDrag.overId !== null) {
                          setDeckDrag((cur) => (cur ? { ...cur, overId: null } : cur));
                        }
                        return;
                      }
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (deckDrag.overId !== d.id || deckDrag.pos !== pos) {
                        setDeckDrag((cur) => (cur ? { ...cur, overId: d.id, pos } : cur));
                      }
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (!deckDrag) return;
                      const rect = e.currentTarget.getBoundingClientRect();
                      const ratio = (e.clientY - rect.top) / Math.max(1, rect.height);
                      const pos: DeckDropPosition = ratio < 0.28 ? 'before' : ratio > 0.72 ? 'after' : 'inside';
                      if (canDropDeck(deckTree.orderedIds, fcSettings.deckLayout, deckDrag.fromId, d.id, pos)) {
                        moveFlashcardDeckHierarchy(deckTree.orderedIds, deckDrag.fromId, d.id, pos);
                      }
                      setDeckDrag(null);
                    }}
                    onDragEnd={() => setDeckDrag(null)}
                  >
                    <div className="fc-deck-lead">
                      {canDragDecks && (
                        <span
                          className="fc-deck-grip"
                          title="Arrastar para reordenar ou colocar dentro de outro baralho"
                          aria-hidden="true"
                        >
                          <GripVertical size={14} />
                        </span>
                      )}
                      {d.depth > 0 && <span className="fc-deck-indent" aria-hidden="true" />}
                      {d.hasChildren ? (
                        <button
                          type="button"
                          className="fc-deck-toggle"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleFlashcardDeckCollapsed(d.id);
                          }}
                          title={d.collapsed ? 'Expandir subbaralhos' : 'Recolher subbaralhos'}
                          aria-label={d.collapsed ? `Expandir ${d.name}` : `Recolher ${d.name}`}
                          aria-expanded={!d.collapsed}
                        >
                          {d.collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                        </button>
                      ) : hasAnyNestedDeck ? (
                        <span className="fc-deck-toggle-spacer" aria-hidden="true" />
                      ) : null}
                      <div
                        role="button"
                        tabIndex={0}
                        className="fc-deck-main"
                        onClick={() => openDeckInBrowse(d.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openDeckInBrowse(d.id);
                          }
                        }}
                      >
                        <span className="fc-deck-title">
                          {d.ink ? <Mark ink={d.ink} progress={progress}>{d.name}</Mark> : d.name}
                          {d.hasCustomSettings && (
                            <span className="fc-deck-custom-dot" title="Baralho com limites personalizados" />
                          )}
                        </span>
                        <span className="fc-deck-sub num">
                          {d.total} {d.total === 1 ? 'card' : 'cards'}
                          {d.hasChildren
                            ? ` · ${d.directChildrenCount} ${d.directChildrenCount === 1 ? 'subbaralho' : 'subbaralhos'}`
                            : ''}
                          {d.mastered > 0 ? ` · ${d.mastered} consolidado${d.mastered === 1 ? '' : 's'}` : ''}
                        </span>
                      </div>
                    </div>
                    <div className="fc-deck-counts num" aria-label="Contadores de revisão">
                      <span className={`fc-cnt new${d.due.newCount === 0 ? ' zero' : ''}`} title="Novos">
                        <b>{d.due.newCount}</b> novos
                      </span>
                      <span className={`fc-cnt learn${d.due.learningCount === 0 ? ' zero' : ''}`} title="Aprendendo">
                        <b>{d.due.learningCount}</b> apr.
                      </span>
                      <span className={`fc-cnt rev${d.due.reviewCount === 0 ? ' zero' : ''}`} title="A revisar">
                        <b>{d.due.reviewCount}</b> rev.
                      </span>
                    </div>
                    <div className="fc-deck-actions">
                      <button
                        type="button"
                        className={`btn sm${d.due.totalDue > 0 ? ' primary' : ''}`}
                        disabled={d.due.totalDue === 0}
                        onClick={() =>
                          startReview({
                            subjectId: d.id,
                            subjectIds: d.subtreeIds.length > 1 ? d.subtreeIds : undefined,
                            label: d.name,
                          })
                        }
                      >
                        <Play size={13} />
                        {d.due.totalDue > 0 ? 'Revisar' : 'Em dia'}
                      </button>
                      <div className="fc-deck-menu-wrap">
                        <button
                          type="button"
                          className="icon-btn sm"
                          aria-label={`Opções do baralho ${d.name}`}
                          aria-expanded={menuOpen}
                          aria-haspopup="menu"
                          title="Opções do baralho"
                          onClick={() => setOpenMenuDeckId(menuOpen ? null : d.id)}
                        >
                          <MoreHorizontal size={15} />
                        </button>
                        {menuOpen && (
                          <div className="fc-deck-menu" role="menu" aria-label={`Ações para ${d.name}`}>
                            <button
                              type="button"
                              role="menuitem"
                              className="fc-deck-menu-item"
                              onClick={() => {
                                setOpenMenuDeckId(null);
                                setRenameDeck({
                                  id: d.id,
                                  name: d.id === NO_SUBJECT ? '' : d.name,
                                });
                              }}
                            >
                              <Pencil size={14} />Renomear
                            </button>
                            {isMobile && deckIdx > 0 && canDragDecks && (
                              <button
                                type="button"
                                role="menuitem"
                                className="fc-deck-menu-item"
                                onClick={() => {
                                  setOpenMenuDeckId(null);
                                  moveFlashcardDeckHierarchy(deckTree.orderedIds, d.id, decks[deckIdx - 1].id, 'before');
                                }}
                              >
                                <ArrowUp size={14} />Mover para cima
                              </button>
                            )}
                            {isMobile && deckIdx < decks.length - 1 && canDragDecks && (
                              <button
                                type="button"
                                role="menuitem"
                                className="fc-deck-menu-item"
                                onClick={() => {
                                  setOpenMenuDeckId(null);
                                  moveFlashcardDeckHierarchy(deckTree.orderedIds, d.id, decks[deckIdx + 1].id, 'after');
                                }}
                              >
                                <ArrowDown size={14} />Mover para baixo
                              </button>
                            )}
                            {d.depth > 0 && (
                              <button
                                type="button"
                                role="menuitem"
                                className="fc-deck-menu-item"
                                onClick={() => {
                                  setOpenMenuDeckId(null);
                                  moveFlashcardDeckHierarchy(deckTree.orderedIds, d.id, '', 'root');
                                }}
                              >
                                <CornerUpLeft size={14} />Mover para o nível principal
                              </button>
                            )}
                            <button
                              type="button"
                              role="menuitem"
                              className="fc-deck-menu-item"
                              onClick={() => {
                                setOpenMenuDeckId(null);
                                setTransferModal({ tab: 'export', scope: d.id });
                              }}
                            >
                              <Download size={14} />Exportar
                            </button>
                            <button
                              type="button"
                              role="menuitem"
                              className="fc-deck-menu-item"
                              onClick={() => {
                                setOpenMenuDeckId(null);
                                setSettingsDeck({ id: d.id, name: d.name });
                              }}
                            >
                              <SlidersHorizontal size={14} />Ajustes
                            </button>
                            <div className="fc-deck-menu-sep" role="separator" />
                            <button
                              type="button"
                              role="menuitem"
                              className="fc-deck-menu-item danger"
                              onClick={() => deleteDeckCards(d)}
                            >
                              <Trash2 size={14} />Deletar
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {deckDrag && deckDrag.fromDepth > 0 && (
                <div
                  className={`fc-deck-root-drop${deckDrag.pos === 'root' && deckDrag.overId === '__root__' ? ' over' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (deckDrag.overId !== '__root__' || deckDrag.pos !== 'root') {
                      setDeckDrag((cur) => (cur ? { ...cur, overId: '__root__', pos: 'root' } : cur));
                    }
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    moveFlashcardDeckHierarchy(deckTree.orderedIds, deckDrag.fromId, '', 'root');
                    setDeckDrag(null);
                  }}
                >
                  Soltar aqui para mover para o nível principal
                </div>
              )}
            </div>
            <ReviewsPerDayChart
              logs={allLogs}
              now={nowTick}
              scopeSubjectId={scopeSubjectId}
              rolloverHour={fcSettings.dayRolloverHour}
            />
            </>
          ) : (
            <>
              <div className="fc-filter-bar">
                <div className="fc-search-wrap">
                  <Search size={14} />
                  <input
                    ref={searchInputRef}
                    className="field"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar na frente, verso ou tags…"
                  />
                </div>
                {!scopeSubjectId && (
                  <FilterSelectPopover
                    open={openFilterMenu === 'subj'}
                    onOpenChange={(next) => setOpenFilterMenu(next ? 'subj' : null)}
                    value={filterSubj}
                    onChange={(val) => startTransition(() => setFilterSubj(val))}
                    options={subjectFilterOptions}
                    searchable
                    searchPlaceholder="Buscar matéria…"
                    ariaLabel="Filtrar por matéria"
                  />
                )}
                <FilterSelectPopover
                  open={openFilterMenu === 'state'}
                  onOpenChange={(next) => setOpenFilterMenu(next ? 'state' : null)}
                  value={filterState}
                  onChange={(val) => startTransition(() => setFilterState(val as typeof filterState))}
                  options={statusFilterOptions}
                  ariaLabel="Filtrar por status"
                />
                {tagTree.length > 0 && (
                  <TagTreePopover
                    open={openFilterMenu === 'tag'}
                    onOpenChange={(next) => setOpenFilterMenu(next ? 'tag' : null)}
                    value={filterTag}
                    onChange={(val) => startTransition(() => setFilterTag(val))}
                    tree={tagTree}
                    totalCount={browseGroups.length}
                    onRenameTag={(node) => setRenameTagTarget(node)}
                    onDeleteTag={async (node) => {
                      const hasChildren = node.children.length > 0;
                      const cardsLabel = node.count === 1 ? '1 card' : `${node.count} cards`;
                      const ok = await ask(
                        `Excluir a tag #${node.fullPath}?`,
                        {
                          text: hasChildren
                            ? `A tag e todas as suas subtags serão removidas de ${cardsLabel}. Os cards não serão apagados.`
                            : `A tag será removida de ${cardsLabel}. Os cards não serão apagados.`,
                          action: 'Excluir tag',
                          danger: true,
                        },
                      );
                      if (!ok) return;
                      const scopeIds = scopeSubjectId || scopeTopicId ? scopedCards.map((c) => c.id) : undefined;
                      const updated = removeFlashcardTag(node.fullPath, scopeIds);
                      if (filterTag !== 'all' && removeTagPathFromList([filterTag], node.fullPath).changed) {
                        setFilterTag('all');
                      }
                      notify(
                        updated > 0
                          ? `Tag #${node.fullPath} removida de ${updated} ${updated === 1 ? 'cartão' : 'cartões'}.`
                          : `Tag #${node.fullPath} removida.`,
                      );
                    }}
                  />
                )}
                {filteredBrowse.length > 0 && (
                  <button
                    type="button"
                    className="icon-btn"
                    title={
                      filteredBrowse.length === 1
                        ? 'Editar tags do card filtrado'
                        : `Editar tags dos ${filteredBrowse.length} cards filtrados`
                    }
                    aria-label={
                      filteredBrowse.length === 1
                        ? 'Editar tags do card filtrado'
                        : `Editar tags de ${filteredBrowse.length} cards filtrados`
                    }
                    onClick={() => setBulkTagsOpen(true)}
                  >
                    <Tag size={15} />
                  </button>
                )}
                {filteredBrowse.length > 0 && (() => {
                  const willReactivate = filterState === 'suspended' || filteredSuspendStats.activeIds.length === 0;
                  const targetIds = willReactivate ? filteredSuspendStats.suspendedIds : filteredSuspendStats.activeIds;
                  const targetGroups = willReactivate ? filteredSuspendStats.suspendedGroups : filteredSuspendStats.activeGroups;
                  if (targetIds.length === 0) return null;
                  const title = willReactivate
                    ? `Reativar ${targetGroups === 1 ? '1 card filtrado' : `${targetGroups} cards filtrados`}`
                    : `Suspender ${targetGroups === 1 ? '1 card filtrado' : `${targetGroups} cards filtrados`}`;
                  return (
                    <button
                      type="button"
                      className="icon-btn"
                      title={title}
                      aria-label={title}
                      onClick={async () => {
                        const cardsSuffix = targetIds.length !== targetGroups ? ` (${targetIds.length} cartões)` : '';
                        const countLabel = targetGroups === 1 ? '1 card' : `${targetGroups} cards`;
                        const ok = await ask(
                          willReactivate
                            ? `Reativar ${countLabel}${cardsSuffix}?`
                            : `Suspender ${countLabel}${cardsSuffix}?`,
                          {
                            text: willReactivate
                              ? 'Todos os cards suspensos no filtro atual voltarão para a fila de revisões.'
                              : 'Todos os cards ativos no filtro atual ficarão pausados e não aparecerão nas revisões até serem reativados.',
                            action: willReactivate ? 'Reativar cards' : 'Suspender cards',
                          },
                        );
                        if (ok) {
                          setFlashcardsSuspendedBatch(targetIds, !willReactivate);
                          notify(
                            willReactivate
                              ? `${targetIds.length} ${targetIds.length === 1 ? 'cartão reativado' : 'cartões reativados'}.`
                              : `${targetIds.length} ${targetIds.length === 1 ? 'cartão suspenso' : 'cartões suspensos'}.`,
                          );
                        }
                      }}
                    >
                      {willReactivate ? <PlayCircle size={15} /> : <PauseCircle size={15} />}
                    </button>
                  );
                })()}
                {filteredBrowse.length > 1 && (
                  <button
                    type="button"
                    className="icon-btn"
                    title={`Apagar todos os ${filteredBrowse.length} cards exibidos neste filtro`}
                    aria-label={`Apagar ${filteredBrowse.length} cards filtrados`}
                    onClick={async () => {
                      const ids: string[] = [];
                      for (const g of filteredBrowse) {
                        for (const c of g.cards) ids.push(c.id);
                      }
                      const ok = await ask(
                        `Apagar ${filteredBrowse.length} cards (${ids.length} cartões)?`,
                        {
                          text: 'Todos os cards exibidos no filtro atual serão removidos permanentemente.',
                          action: 'Apagar cards',
                          danger: true,
                        },
                      );
                      if (ok) {
                        removeFlashcardsBatch(ids);
                        notify(`${ids.length} flashcards apagados.`);
                      }
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                )}
              </div>

              {filteredBrowse.length === 0 ? (
                <Empty
                  icon={<Search size={18} />}
                  title="Nenhum card encontrado"
                  text="Tente ajustar a busca ou os filtros acima."
                />
              ) : (
                <div className="fc-list">
                  {visibleBrowse.map((group) => {
                    const c = group.primary;
                    const subj = c.subjectId ? subjectMap.get(c.subjectId) : undefined;
                    const topicTitle = c.subjectId && c.topicId ? topicMapsBySubject.get(c.subjectId)?.get(c.topicId) : undefined;
                    return (
                      <BrowseRow
                        key={group.key}
                        group={group}
                        expanded={expandedKeys.has(group.key)}
                        onToggleExpand={() => toggleExpanded(group.key, c)}
                        subjName={!scopeSubjectId ? subj?.name : undefined}
                        topicTitle={!scopeTopicId ? topicTitle : undefined}
                        nowTick={nowTick}
                        onToggleSuspend={() => {
                          const nextSuspended = !group.allSuspended;
                          setFlashcardsSuspendedBatch(group.cards.map((x) => x.id), nextSuspended);
                          notify(nextSuspended ? 'Flashcard suspenso.' : 'Flashcard reativado.');
                        }}
                        onToggleSuspendSingle={(card) => {
                          const nextSuspended = !card.suspended;
                          toggleSuspendFlashcard(card.id);
                          notify(nextSuspended ? `Omissão c${card.clozeIndex || 1} suspensa.` : `Omissão c${card.clozeIndex || 1} reativada.`);
                        }}
                        onReset={async () => {
                          const label = group.cards.length > 1
                            ? `Reiniciar progresso das ${group.cards.length} omissões deste card?`
                            : 'Reiniciar progresso deste card?';
                          if (await ask(label, { text: 'Ele voltará ao estado Novo no algoritmo FSRS.', action: 'Reiniciar card' })) {
                            resetFlashcardsBatch(group.cards.map((x) => x.id));
                            notify('Progresso reiniciado.');
                          }
                        }}
                        onDelete={async () => {
                          const label = group.cards.length > 1
                            ? `Excluir este card e suas ${group.cards.length} omissões?`
                            : 'Excluir este flashcard?';
                          if (await ask(label, { text: 'Esta ação não pode ser desfeita.', action: 'Excluir', danger: true })) {
                            removeFlashcardsBatch(group.cards.map((x) => x.id));
                            notify('Flashcard excluído.');
                          }
                        }}
                        onDeleteSingleCloze={async (card) => {
                          const idx = card.clozeIndex || 1;
                          const remaining = group.cards.length - 1;
                          if (card.kind === 'occlusion') {
                            const ok = await ask(`Excluir apenas o grupo #${idx}?`, {
                              text: `As máscaras do grupo #${idx} serão retiradas, mantendo ${remaining === 1 ? 'o outro grupo' : `os outros ${remaining} grupos`} desta imagem.`,
                              action: `Excluir #${idx}`,
                              danger: true,
                            });
                            if (ok) {
                              removeClozeCard(card.id);
                              notify(`Grupo #${idx} removido.`);
                            }
                            return;
                          }
                          const terms = extractClozeTerms(card.front, idx);
                          const joined = terms.join(' · ');
                          const snippet = joined ? ` (“${joined.slice(0, 64)}${joined.length > 64 ? '…' : ''}”)` : '';
                          const ok = await ask(
                            `Excluir apenas a omissão c${idx}?`,
                            {
                              text: `O cartão c${idx}${snippet} será retirado e o texto continuará normal ${remaining === 1 ? 'na outra omissão' : `nas outras ${remaining} omissões`} desta nota.`,
                              action: `Excluir c${idx}`,
                              danger: true,
                            },
                          );
                          if (ok) {
                            removeClozeCard(card.id);
                            notify(`Omissão c${idx} removida.`);
                          }
                        }}
                      />
                    );
                  })}
                  {hasMoreRows && (
                    <div ref={loadMoreRef} className="fc-list-more num">
                      <span>Mostrando {visibleBrowse.length} de {filteredBrowse.length} cards</span>
                      <button
                        type="button"
                        className="btn sm ghost"
                        onClick={() => setVisibleCount((prev) => Math.min(filteredBrowse.length, prev + LOAD_MORE_STEP))}
                      >
                        Carregar mais
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </>
      )}

      {transferModal && (
        <AnkiTransferModal
          cards={scopedCards}
          defaultSubjectId={scopeSubjectId}
          defaultTopicId={scopeTopicId}
          initialTab={transferModal.tab}
          initialExportScope={transferModal.scope}
          onClose={() => setTransferModal(null)}
        />
      )}

      {renameDeck && (
        <DeckRenameModal
          deckId={renameDeck.id}
          initialName={renameDeck.name}
          onClose={() => setRenameDeck(null)}
          onSave={(newName) => {
            const clean = newName.trim();
            if (!clean) return;
            if (renameDeck.id === NO_SUBJECT) {
              const ids = (cardsByDeck.get(NO_SUBJECT) || []).map((c) => c.id);
              const existing = subjects.find((s) => s.name.toLowerCase() === clean.toLowerCase());
              const targetId = existing ? existing.id : addSubject(clean);
              moveFlashcardsDeck(ids, targetId);
              notify(`Baralho "${clean}" atualizado.`);
            } else {
              updateSubject(renameDeck.id, { name: clean });
              notify('Baralho renomeado.');
            }
            setRenameDeck(null);
          }}
        />
      )}

      {renameTagTarget && (
        <TagRenameModal
          node={renameTagTarget}
          existingPaths={allTagPaths}
          onClose={() => setRenameTagTarget(null)}
          onSave={(rawNextPath) => {
            const cleanNext = normalizeTagPath(rawNextPath);
            if (!cleanNext) return;
            const oldPath = renameTagTarget.fullPath;
            if (cleanNext === oldPath) {
              setRenameTagTarget(null);
              return;
            }
            const scopeIds = scopeSubjectId || scopeTopicId ? scopedCards.map((c) => c.id) : undefined;
            const updated = renameFlashcardTag(oldPath, cleanNext, scopeIds);
            if (filterTag !== 'all') {
              const nextFilter = renameTagPathInList([filterTag], oldPath, cleanNext);
              if (nextFilter.changed && nextFilter.nextTags?.[0]) {
                setFilterTag(nextFilter.nextTags[0]);
              }
            }
            notify(
              updated > 0
                ? `Tag renomeada para #${cleanNext} (${updated} ${updated === 1 ? 'cartão atualizado' : 'cartões atualizados'}).`
                : `Tag atualizada para #${cleanNext}.`,
            );
            setRenameTagTarget(null);
          }}
        />
      )}

      {bulkTagsOpen && filteredBrowse.length > 0 && (
        <BulkTagsModal
          groups={filteredBrowse}
          allTagPaths={allTagPaths}
          onClose={() => setBulkTagsOpen(false)}
          onApply={(opts) => {
            const ids: string[] = [];
            for (const g of filteredBrowse) {
              for (const c of g.cards) ids.push(c.id);
            }
            const updated = updateFlashcardsTagsBatch(ids, opts);
            notify(
              updated > 0
                ? `Tags atualizadas em ${updated} ${updated === 1 ? 'cartão' : 'cartões'}.`
                : 'Nenhuma alteração nas tags dos cards filtrados.',
            );
            setBulkTagsOpen(false);
          }}
        />
      )}

      {settingsDeck && (
        <DeckSettingsModal
          deckId={settingsDeck.id}
          deckName={settingsDeck.name}
          globalSettings={fcSettings}
          override={fcSettings.deckOverrides?.[settingsDeck.id]}
          onClose={() => setSettingsDeck(null)}
          onSave={(ov) => {
            updateFlashcardDeckOverride(settingsDeck.id, ov);
            notify(ov ? `Ajustes de "${settingsDeck.name}" salvos.` : `Baralho "${settingsDeck.name}" voltou ao padrão global.`);
            setSettingsDeck(null);
          }}
          onOpenGlobalSettings={() => {
            setSettingsDeck(null);
            openFcSettings();
          }}
        />
      )}
    </div>
  );

  if (embedded) return content;
  return <div className="page fc-page-wrap">{content}</div>;
}

// =============================================================================
// Gráfico de revisões por dia (estilo nativo Vértice)
// =============================================================================

function ReviewsPerDayChart({
  logs,
  now,
  scopeSubjectId,
  rolloverHour,
}: {
  logs: FlashcardReviewLog[];
  now: number;
  scopeSubjectId?: string;
  rolloverHour?: number;
}) {
  const [rangeDays, setRangeDays] = useState<14 | 30 | 90>(30);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  const [hover, setHover] = useState<number | null>(null);

  const series = useMemo(
    () => buildDailyReviewSeries(logs, rangeDays, now, scopeSubjectId, rolloverHour),
    [logs, rangeDays, now, scopeSubjectId, rolloverHour],
  );

  const summary = useMemo(() => {
    let total = 0;
    let passed = 0;
    let activeDays = 0;
    let maxVal = 0;
    for (let i = 0; i < series.length; i++) {
      const p = series[i];
      total += p.total;
      passed += p.passed;
      if (p.total > 0) activeDays++;
      if (p.total > maxVal) maxVal = p.total;
    }
    return {
      total,
      avg: Math.round(total / Math.max(1, series.length)),
      activeDays,
      accuracy: total > 0 ? Math.round((passed / total) * 100) : null,
      maxVal,
    };
  }, [series]);

  const selectedPoint = useMemo(
    () => (selectedDay ? series.find((p) => p.day === selectedDay) ?? null : null),
    [series, selectedDay],
  );

  const count = series.length;
  const W = 640;
  const H = 176;
  const padB = 24;
  const gap = count <= 14 ? 10 : count <= 30 ? 4 : 1.5;
  const max = Math.max(summary.maxVal, 10) * 1.14;
  const bw = Math.max(2, (W - gap * (count - 1)) / count);
  const rx = count <= 14 ? 3 : count <= 30 ? 2 : 1;
  const y = (v: number) => (H - padB) - (v / max) * (H - padB - 10);
  const today = todayKey();
  const labelEvery = count <= 14 ? 2 : count <= 30 ? 5 : 15;
  const selIdx = selectedDay ? series.findIndex((p) => p.day === selectedDay) : -1;

  return (
    <section className="fc-chart-card" aria-label="Revisões por dia">
      <div className="fc-chart-head">
        <div className="fc-chart-title-wrap">
          <h2 className="fc-chart-title">Revisões por dia</h2>
          <div className="fc-chart-sub num">
            {selectedPoint ? (
              <>
                <b>{relDay(selectedPoint.day)}</b>
                {' · '}
                <b>{selectedPoint.total}</b> {selectedPoint.total === 1 ? 'revisão' : 'revisões'}
                {selectedPoint.accuracy !== null ? ` · ${selectedPoint.accuracy}% de acerto` : ''}
              </>
            ) : summary.total === 0 ? (
              'Nenhuma revisão registrada neste período.'
            ) : (
              <>
                <b>{summary.total}</b> {summary.total === 1 ? 'revisão' : 'revisões'}
                {' · média '}
                <b>{summary.avg}/dia</b>
                {summary.accuracy !== null ? ` · ${summary.accuracy}% de acerto` : ''}
                {` · ${summary.activeDays} ${summary.activeDays === 1 ? 'dia ativo' : 'dias ativos'}`}
              </>
            )}
          </div>
        </div>
        <div className="fc-chart-tools">
          <div className="seg" role="group" aria-label="Período do gráfico de revisões">
            {([14, 30, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={rangeDays === d}
                onClick={() => {
                  setRangeDays(d);
                  setSelectedDay(null);
                }}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="chart" onMouseLeave={() => setHover(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label={`Revisões nos últimos ${rangeDays} dias`}>
          <line x1={0} x2={W} y1={H - padB} y2={H - padB} stroke="var(--line-2)" />
          {series.map((p, i) => {
            const v = p.total;
            const x = i * (bw + gap);
            const h = Math.max(v ? 3 : 0, H - padB - y(v));
            const isToday = p.day === today;
            const isSelected = selectedDay === p.day;
            const isHovered = hover === i;
            const dimmed = Boolean(selectedDay && !isSelected && !isHovered);
            const barColor = isToday ? 'var(--amber)' : 'var(--fire)';
            const fill = isSelected || isHovered || (!selectedDay && isToday)
              ? barColor
              : dimmed
                ? `color-mix(in srgb, ${barColor} 35%, transparent)`
                : `color-mix(in srgb, ${barColor} 80%, transparent)`;
            const zeroFill = isSelected || isHovered
              ? 'var(--text-2)'
              : 'var(--line-2)';

            let axisLabel = '';
            if (isSelected) {
              axisLabel = isToday ? 'hoje' : shortDate(p.day);
            } else if (isToday) {
              axisLabel = 'hoje';
            } else if (count <= 14) {
              axisLabel = i % 2 === 1 ? weekdayShort(p.day) : '';
            } else if (i === 0 || (count - 1 - i) % labelEvery === 0) {
              const nearToday = count - 1 - i < Math.max(2, Math.floor(labelEvery / 2));
              const nearSel = selIdx >= 0 && Math.abs(selIdx - i) < Math.max(2, Math.floor(labelEvery / 2));
              if (!nearToday && !nearSel) axisLabel = shortDate(p.day);
            }

            return (
              <g
                key={p.day}
                className={`chart-col${isSelected ? ' selected' : ''}`}
                role="button"
                tabIndex={0}
                aria-pressed={isSelected}
                aria-label={`${relDay(p.day)}: ${v} ${v === 1 ? 'revisão' : 'revisões'}`}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                onBlur={() => setHover((cur) => (cur === i ? null : cur))}
                onClick={() => setSelectedDay((cur) => (cur === p.day ? null : p.day))}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedDay((cur) => (cur === p.day ? null : p.day));
                  }
                }}
              >
                {isSelected && (
                  <rect
                    x={x - Math.min(3, gap / 2 + 1)}
                    y={2}
                    width={bw + Math.min(6, gap + 2)}
                    height={H - padB - 2}
                    rx={4}
                    fill="var(--raise-2)"
                  />
                )}
                <rect x={x - gap / 2} y={0} width={bw + gap} height={H} fill="transparent" />
                {v === 0 ? (
                  <rect x={x} y={H - padB - 2} width={bw} height={2} rx={1} fill={zeroFill} />
                ) : (
                  <rect
                    x={x}
                    y={H - padB - h}
                    width={bw}
                    height={h}
                    rx={rx}
                    fill={fill}
                    style={{ transition: 'fill .18s, height .24s var(--ease), y .24s var(--ease)' }}
                  />
                )}
                {axisLabel && (
                  <text
                    x={Math.max(20, Math.min(W - 20, x + bw / 2))}
                    y={H - 6}
                    textAnchor="middle"
                    fontSize="11"
                    fill={isSelected ? (v > 0 ? barColor : 'var(--white)') : isToday && !selectedDay ? barColor : 'var(--text-3)'}
                    fontWeight={isSelected || (isToday && !selectedDay) ? '600' : '400'}
                    fontFamily="Geist"
                  >
                    {axisLabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>
        {hover !== null && series[hover] && (
          <div
            className="tip num"
            style={{
              left: `${((hover * (bw + gap) + bw / 2) / W) * 100}%`,
              top: `${(y(series[hover].total) / H) * 100}%`,
            }}
          >
            {relDay(series[hover].day)}: {series[hover].total} {series[hover].total === 1 ? 'revisão' : 'revisões'}
            {series[hover].accuracy !== null ? ` (${series[hover].accuracy}%)` : ''}
          </div>
        )}
      </div>
    </section>
  );
}

// =============================================================================
// Linha memoizada da lista de Explorar (1 nota com todos os clozes agrupados)
// =============================================================================

const BrowseRow = memo(function BrowseRow({
  group,
  expanded,
  onToggleExpand,
  subjName,
  topicTitle,
  nowTick,
  onToggleSuspend,
  onToggleSuspendSingle,
  onReset,
  onDelete,
  onDeleteSingleCloze,
}: {
  group: BrowseCardGroup;
  expanded: boolean;
  onToggleExpand: () => void;
  subjName?: string;
  topicTitle?: string;
  nowTick: number;
  onToggleSuspend: () => void;
  onToggleSuspendSingle: (card: Flashcard) => void;
  onReset: () => void;
  onDelete: () => void;
  onDeleteSingleCloze: (card: Flashcard) => void;
}) {
  const c = group.primary;
  const st = groupStateLabel(group);
  const isMobile = useIsMobile();
  const rowMenu = useMenu();
  const frontHtml = useMemo(
    () => (group.kind === 'cloze' ? renderAllClozesHtml(c.front) : renderFlashcardHtml(c.front)),
    [group.kind, c.front],
  );
  const backHtml = useMemo(
    () => (expanded && group.kind === 'basic' && c.back ? renderFlashcardHtml(c.back) : ''),
    [expanded, group.kind, c.back],
  );
  const extraHtml = useMemo(
    () => (expanded && c.extra ? renderFlashcardHtml(c.extra) : ''),
    [expanded, c.extra],
  );

  const clozeCount = group.clozeIndices.length;

  return (
    <div
      className={`fc-list-row${expanded ? ' expanded' : ''}${group.allSuspended ? ' suspended' : ''}`}
      role="button"
      tabIndex={0}
      aria-expanded={expanded}
      onClick={() => {
        if (window.getSelection()?.toString().trim()) return;
        onToggleExpand();
      }}
      onCopy={handleFlashcardRichCopy}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onToggleExpand();
        }
      }}
    >
      <ChevronRight size={15} className="fc-list-chev" aria-hidden="true" />
      <div className="fc-list-content">
        {group.kind === 'occlusion' && c.occlusion ? (
          <div className="fc-list-occ">
            {frontHtml ? (
              <div
                className="fc-rich fc-list-front"
                dangerouslySetInnerHTML={{ __html: frontHtml }}
              />
            ) : (
              <div className="fc-list-front fc-list-occ-fallback">
                Oclusão de imagem · {clozeCount === 1 ? '1 máscara' : `${clozeCount} grupos`}
              </div>
            )}
            <ImageOcclusionView
              occlusion={c.occlusion}
              variant={expanded ? 'browse' : 'thumb'}
            />
          </div>
        ) : (
          <div
            className="fc-rich fc-list-front"
            dangerouslySetInnerHTML={{ __html: frontHtml }}
          />
        )}
        {expanded && (
          <>
            {backHtml && (
              <div
                className="fc-rich fc-list-back"
                dangerouslySetInnerHTML={{ __html: backHtml }}
              />
            )}
            {extraHtml && (
              <div className="fc-list-extra">
                <span className="fc-list-extra-lbl">Observação</span>
                <div className="fc-rich" dangerouslySetInnerHTML={{ __html: extraHtml }} />
              </div>
            )}
            {(group.kind === 'cloze' || group.kind === 'occlusion') && group.cards.length > 1 && (
              <div className="fc-cloze-cards" onClick={(e) => e.stopPropagation()}>
                <div className="fc-cloze-cards-head">
                  <span>
                    {group.kind === 'occlusion'
                      ? `Máscaras desta imagem (${group.cards.length})`
                      : `Omissões desta nota (${group.cards.length})`}
                  </span>
                </div>
                <div className="fc-cloze-cards-list">
                  {group.cards.map((card) => {
                    const idx = card.clozeIndex || 1;
                    const isOcc = group.kind === 'occlusion';
                    let termText: string;
                    if (isOcc) {
                      const masksInGroup = (card.occlusion?.masks || []).filter((m) => m.group === idx);
                      const labels = masksInGroup.map((m) => m.label).filter(Boolean) as string[];
                      termText = labels.length
                        ? labels.join(' · ')
                        : masksInGroup.length > 1
                          ? `Grupo #${idx} (${masksInGroup.length} caixas)`
                          : `Máscara #${idx}`;
                    } else {
                      const terms = extractClozeTerms(card.front, idx);
                      termText = terms.length > 0 ? terms.join(' · ') : `Omissão c${idx}`;
                    }
                    const cst = cardStateLabel(card);
                    return (
                      <div key={card.id} className={`fc-cloze-subrow${card.suspended ? ' suspended' : ''}`}>
                        <span className="fc-cloze-idx num">{isOcc ? `#${idx}` : `c${idx}`}</span>
                        <span
                          className="fc-cloze-term"
                          title={termText}
                          dangerouslySetInnerHTML={{ __html: renderFlashcardHtml(termText) }}
                        />
                        <span className="fc-cloze-submeta num">
                          <span className={`fc-state-txt ${cst.cls}`}>{cst.text}</span>
                          {card.state !== 'new' && !card.suspended && (
                            <>
                              <span className="dot">·</span>
                              <span>{cardNextDueText(card, nowTick)}</span>
                            </>
                          )}
                        </span>
                        <div className="fc-cloze-subacts">
                          <button
                            type="button"
                            className="icon-btn sm"
                            onClick={() => onToggleSuspendSingle(card)}
                            title={card.suspended ? `Reativar apenas ${isOcc ? `#${idx}` : `c${idx}`}` : `Suspender apenas ${isOcc ? `#${idx}` : `c${idx}`}`}
                            aria-label={card.suspended ? `Reativar ${isOcc ? `#${idx}` : `c${idx}`}` : `Suspender ${isOcc ? `#${idx}` : `c${idx}`}`}
                          >
                            {card.suspended ? <PlayCircle size={13} /> : <PauseCircle size={13} />}
                          </button>
                          <button
                            type="button"
                            className="icon-btn sm fc-cloze-del"
                            onClick={() => onDeleteSingleCloze(card)}
                            title={`Excluir apenas ${isOcc ? `#${idx}` : `c${idx}`}`}
                            aria-label={`Excluir apenas ${isOcc ? `#${idx}` : `c${idx}`}`}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            <div className="fc-list-meta num">
              <span className={`fc-state-txt ${st.cls}`}>{st.text}</span>
              <span className="dot">·</span>
              <span>{groupNextDueText(group, nowTick)}</span>
              {group.kind === 'cloze' && (
                <>
                  <span className="dot">·</span>
                  <span>
                    {clozeCount > 1 ? `Cloze · ${clozeCount} omissões` : `Cloze · c${group.clozeIndices[0] || 1}`}
                  </span>
                </>
              )}
              {group.kind === 'occlusion' && (
                <>
                  <span className="dot">·</span>
                  <span>
                    {clozeCount > 1 ? `Imagem · ${clozeCount} grupos` : 'Imagem · 1 máscara'}
                    {c.occlusion?.mode === 'hide-one' ? ' · ocultar um' : ' · ocultar tudo'}
                  </span>
                </>
              )}
              {subjName && (
                <>
                  <span className="dot">·</span>
                  <span>{subjName}</span>
                </>
              )}
              {topicTitle && (
                <>
                  <span className="dot">·</span>
                  <span>{topicTitle}</span>
                </>
              )}
              {c.header && c.header !== topicTitle && (
                <>
                  <span className="dot">·</span>
                  <span>{c.header}</span>
                </>
              )}
              {group.totalReps > 0 && (
                <>
                  <span className="dot">·</span>
                  <span>{group.totalReps} {group.totalReps === 1 ? 'revisão' : 'revisões'}</span>
                </>
              )}
              {group.tags.length > 0 && (
                <>
                  <span className="dot">·</span>
                  <span className="fc-meta-tags">{group.tags.map((t) => `#${t}`).join(' ')}</span>
                </>
              )}
            </div>
          </>
        )}
      </div>
      <div className="fc-list-actions" onClick={(e) => e.stopPropagation()}>
        {isMobile ? (
          <button
            type="button"
            className="icon-btn sm fc-list-more-btn"
            onClick={(e) => {
              e.stopPropagation();
              rowMenu.open(e, [
                ...(c.source
                  ? [{
                      label: `Abrir origem${c.source.title ? `: ${c.source.title}` : ''}`,
                      icon: <SourceIcon kind={c.source.kind} />,
                      onClick: () => openCardSource(c.source!),
                    }]
                  : []),
                {
                  label: 'Editar flashcard',
                  icon: <Pencil size={14} />,
                  onClick: () => {
                    if (useFlashcardDraft.getState().draft?.editCard?.id === c.id) closeFlashcardModal();
                    else openFlashcardModal({ editCard: c });
                  },
                },
                {
                  label: group.allSuspended ? 'Reativar nas revisões' : 'Suspender das revisões',
                  icon: group.allSuspended ? <PlayCircle size={14} /> : <PauseCircle size={14} />,
                  onClick: onToggleSuspend,
                },
                ...(group.totalReps > 0
                  ? [{
                      label: 'Reiniciar progresso',
                      icon: <RotateCcw size={14} />,
                      onClick: onReset,
                    }]
                  : []),
                'sep',
                {
                  label: 'Excluir flashcard',
                  icon: <Trash2 size={14} />,
                  danger: true,
                  onClick: onDelete,
                },
              ]);
            }}
            aria-label="Opções do flashcard"
            title="Opções do flashcard"
          >
            <MoreHorizontal size={16} />
          </button>
        ) : (
          <>
            {c.source && (
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => openCardSource(c.source!)}
                title={`Abrir origem: ${c.source.title || 'material'}`}
                aria-label="Abrir origem"
              >
                <SourceIcon kind={c.source.kind} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn sm"
              onClick={() => {
                if (useFlashcardDraft.getState().draft?.editCard?.id === c.id) closeFlashcardModal();
                else openFlashcardModal({ editCard: c });
              }}
              title="Editar flashcard"
              aria-label="Editar flashcard"
            >
              <Pencil size={14} />
            </button>
            <button
              type="button"
              className="icon-btn sm"
              onClick={onToggleSuspend}
              title={group.allSuspended ? 'Reativar nas revisões' : 'Suspender das revisões'}
              aria-label={group.allSuspended ? 'Reativar' : 'Suspender'}
            >
              {group.allSuspended ? <PlayCircle size={14} /> : <PauseCircle size={14} />}
            </button>
            {group.totalReps > 0 && (
              <button
                type="button"
                className="icon-btn sm"
                onClick={onReset}
                title="Reiniciar progresso FSRS"
                aria-label="Reiniciar progresso"
              >
                <RotateCcw size={14} />
              </button>
            )}
            <button
              type="button"
              className="icon-btn sm"
              onClick={onDelete}
              title="Excluir flashcard"
              aria-label="Excluir flashcard"
            >
              <Trash2 size={14} />
            </button>
          </>
        )}
      </div>
      {rowMenu.node}
    </div>
  );
});

// =============================================================================
// Modais de Renomear e Ajustes por Baralho
// =============================================================================

function DeckRenameModal({
  deckId,
  initialName,
  onClose,
  onSave,
}: {
  deckId: string;
  initialName: string;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const [name, setName] = useState(initialName);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 20);
  }, []);

  const canSave = name.trim().length > 0;

  return (
    <Modal
      title={deckId === NO_SUBJECT ? 'Nomear baralho' : 'Renomear baralho'}
      onClose={onClose}
      footer={(closeModal) => (
        <>
          <button type="button" className="btn ghost" onClick={closeModal}>Cancelar</button>
          <button
            type="button"
            className="btn primary"
            disabled={!canSave}
            onClick={() => onSave(name)}
          >
            Salvar nome
          </button>
        </>
      )}
    >
      <div className="fc-field-wrap">
        <div className="fc-field-head">
          <label>Nome do baralho</label>
        </div>
        <input
          ref={inputRef}
          className="field"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSave) onSave(name);
          }}
          placeholder="Ex.: Direito Constitucional"
        />
        <p className="muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
          {deckId === NO_SUBJECT
            ? 'Cria ou vincula uma matéria e move os cards sem matéria para ela.'
            : 'Atualiza o nome do baralho e da matéria correspondente.'}
        </p>
      </div>
    </Modal>
  );
}

function TagRenameModal({
  node,
  existingPaths,
  onClose,
  onSave,
}: {
  node: TagTreeNode;
  existingPaths: string[];
  onClose: () => void;
  onSave: (nextPath: string) => void;
}) {
  const [value, setValue] = useState(node.fullPath);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => {
      const inp = inputRef.current;
      if (!inp) return;
      inp.focus();
      const lastSep = node.fullPath.lastIndexOf('::');
      if (lastSep >= 0) {
        inp.setSelectionRange(lastSep + 2, node.fullPath.length);
      } else {
        inp.select();
      }
    }, 20);
  }, [node.fullPath]);

  const normalized = normalizeTagPath(value);
  const changed = Boolean(normalized && normalized !== node.fullPath);
  const willMerge = useMemo(() => {
    if (!normalized) return false;
    const normLower = normalized.toLowerCase();
    const origLower = node.fullPath.toLowerCase();
    if (normLower === origLower) return false;
    return existingPaths.some((p) => p.toLowerCase() === normLower);
  }, [normalized, node.fullPath, existingPaths]);
  const hasChildren = node.children.length > 0;
  const countLabel = node.count === 1 ? '1 card' : `${node.count} cards`;

  return (
    <Modal
      title="Renomear tag"
      onClose={onClose}
      footer={(closeModal) => (
        <>
          <button type="button" className="btn ghost" onClick={closeModal}>Cancelar</button>
          <button
            type="button"
            className="btn primary"
            disabled={!changed}
            onClick={() => onSave(normalized)}
          >
            {willMerge ? 'Mesclar tag' : 'Renomear tag'}
          </button>
        </>
      )}
    >
      <div className="fc-field-wrap">
        <div className="fc-field-head">
          <label>Nome ou caminho da tag</label>
        </div>
        <input
          ref={inputRef}
          className="field"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && changed) onSave(normalized);
          }}
          placeholder="Ex.: Direito Administrativo::Atos"
        />
        <p className="fc-tag-modal-hint">
          {hasChildren
            ? `Atualiza ${countLabel} e todas as subtags dentro de #${node.fullPath}. Use "::" para organizar em subníveis.`
            : `Atualiza ${countLabel}. Use "::" para mover para outro grupo de tags.`}
        </p>
        {willMerge && (
          <p className="fc-tag-modal-warn">
            A tag #{normalized} já existe — os cards serão mesclados sem duplicar tags.
          </p>
        )}
      </div>
    </Modal>
  );
}

function BulkTagsModal({
  groups,
  allTagPaths,
  onClose,
  onApply,
}: {
  groups: BrowseCardGroup[];
  allTagPaths: string[];
  onClose: () => void;
  onApply: (opts: { add?: string[]; remove?: string[] }) => void;
}) {
  const [addText, setAddText] = useState('');
  const [toRemove, setToRemove] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setTimeout(() => inputRef.current?.focus(), 20);
  }, []);

  const presentTags = useMemo(() => {
    const counts = new Map<string, { label: string; count: number }>();
    for (let i = 0; i < groups.length; i++) {
      const seen = new Set<string>();
      for (const raw of groups[i].tags) {
        const norm = normalizeTagPath(raw);
        if (!norm) continue;
        const key = norm.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        const cur = counts.get(key);
        if (cur) cur.count += 1;
        else counts.set(key, { label: norm, count: 1 });
      }
    }
    return Array.from(counts.values()).sort(
      (a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' }),
    );
  }, [groups]);

  const parsedAdd = useMemo(() => parseTagInput(addText), [addText]);
  const addLowerSet = useMemo(() => new Set(parsedAdd.map((t) => t.toLowerCase())), [parsedAdd]);
  const removeLowerSet = useMemo(() => new Set(toRemove.map((t) => t.toLowerCase())), [toRemove]);

  const quickSuggestions = useMemo(() => {
    const universal = new Set(
      presentTags.filter((item) => item.count === groups.length).map((item) => item.label.toLowerCase()),
    );
    return allTagPaths
      .filter((t) => {
        const lower = t.toLowerCase();
        return !universal.has(lower) && !addLowerSet.has(lower);
      })
      .slice(0, 10);
  }, [allTagPaths, presentTags, groups.length, addLowerSet]);

  const toggleRemove = (tag: string) => {
    const lower = tag.toLowerCase();
    setToRemove((prev) =>
      prev.some((t) => t.toLowerCase() === lower)
        ? prev.filter((t) => t.toLowerCase() !== lower)
        : [...prev, tag],
    );
  };

  const appendAddTag = (tag: string) => {
    const trimmed = addText.trim();
    const sep = trimmed && !trimmed.endsWith(';') ? '; ' : '';
    setAddText(`${trimmed}${sep}${tag}`);
    inputRef.current?.focus();
  };

  const canApply = parsedAdd.length > 0 || toRemove.length > 0;
  const countLabel = groups.length === 1 ? '1 card filtrado' : `${groups.length} cards filtrados`;

  const submit = () => {
    if (!canApply) return;
    onApply({
      add: parsedAdd.length ? parsedAdd : undefined,
      remove: toRemove.length ? toRemove : undefined,
    });
  };

  return (
    <Modal
      title="Editar tags em lote"
      onClose={onClose}
      footer={(closeModal) => (
        <>
          <button type="button" className="btn ghost" onClick={closeModal}>Cancelar</button>
          <button
            type="button"
            className="btn primary"
            disabled={!canApply}
            onClick={submit}
          >
            Aplicar alterações
          </button>
        </>
      )}
    >
      <div className="fc-bulk-tags-body">
        <p className="fc-tag-modal-hint">
          As alterações abaixo serão aplicadas em <strong>{countLabel}</strong>.
        </p>

        <div className="fc-field-wrap">
          <div className="fc-field-head">
            <label>Adicionar tags (separadas por ponto e vírgula)</label>
          </div>
          <input
            ref={inputRef}
            className="field"
            value={addText}
            onChange={(e) => setAddText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canApply) submit();
            }}
            placeholder="Ex.: revisao-final; Direito::Atos"
          />
          {quickSuggestions.length > 0 && (
            <div className="fc-bulk-tag-chips" aria-label="Sugestões de tags existentes">
              {quickSuggestions.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  className="fc-bulk-tag-chip sug"
                  onClick={() => appendAddTag(tag)}
                  title={`Adicionar #${tag}`}
                >
                  <span>+ #{tag}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        {presentTags.length > 0 && (
          <div className="fc-field-wrap">
            <div className="fc-field-head">
              <label>Tags atuais (clique para remover)</label>
            </div>
            <div className="fc-bulk-tag-chips" role="group" aria-label="Remover tags dos cards filtrados">
              {presentTags.map((item) => {
                const marked = removeLowerSet.has(item.label.toLowerCase());
                return (
                  <button
                    key={item.label}
                    type="button"
                    className={`fc-bulk-tag-chip${marked ? ' removing' : ''}`}
                    aria-pressed={marked}
                    onClick={() => toggleRemove(item.label)}
                    title={marked ? `Manter #${item.label}` : `Remover #${item.label}`}
                  >
                    <span>#{item.label}</span>
                    {groups.length > 1 && <span className="fc-bulk-tag-cnt num">{item.count}</span>}
                    <X size={11} aria-hidden="true" />
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function DeckStepper({
  value,
  onChange,
  min,
  max,
  step = 1,
  fmt,
}: {
  value: number;
  onChange: (v: number) => void;
  min: number;
  max: number;
  step?: number;
  fmt?: (v: number) => string;
}) {
  return (
    <div className="stepper">
      <button type="button" onClick={() => onChange(Math.max(min, value - step))} aria-label="Diminuir">−</button>
      <span className="num">{fmt ? fmt(value) : value}</span>
      <button type="button" onClick={() => onChange(Math.min(max, value + step))} aria-label="Aumentar">+</button>
    </div>
  );
}

function DeckSettingsModal({
  deckId,
  deckName,
  globalSettings,
  override,
  onClose,
  onSave,
  onOpenGlobalSettings,
}: {
  deckId: string;
  deckName: string;
  globalSettings: FlashcardSettings;
  override?: FlashcardDeckOverride;
  onClose: () => void;
  onSave: (override: FlashcardDeckOverride | null) => void;
  onOpenGlobalSettings: () => void;
}) {
  const effective = resolveDeckFlashcardSettings(globalSettings, deckId);
  const [dailyNewLimit, setDailyNewLimit] = useState(effective.dailyNewLimit);
  const [dailyReviewLimit, setDailyReviewLimit] = useState(effective.dailyReviewLimit);
  const [desiredRetention, setDesiredRetention] = useState(effective.desiredRetention);
  const [maxIntervalDraft, setMaxIntervalDraft] = useState(String(effective.maxIntervalDays));
  const [learningSteps, setLearningSteps] = useState(effective.learningSteps);
  const [stepsError, setStepsError] = useState<string | null>(null);
  const [burySiblings, setBurySiblings] = useState(effective.burySiblings);

  const hasCustom = Boolean(override);

  const handleSave = () => {
    const next: FlashcardDeckOverride = {};
    if (dailyNewLimit !== globalSettings.dailyNewLimit) next.dailyNewLimit = dailyNewLimit;
    if (dailyReviewLimit !== globalSettings.dailyReviewLimit) next.dailyReviewLimit = dailyReviewLimit;
    if (desiredRetention !== globalSettings.desiredRetention) next.desiredRetention = desiredRetention;
    const parsedMax = Number.parseInt(maxIntervalDraft.trim(), 10);
    const resolvedMax = Number.isFinite(parsedMax) && parsedMax >= 1
      ? Math.max(1, Math.min(36500, parsedMax))
      : effective.maxIntervalDays;
    if (resolvedMax !== globalSettings.maxIntervalDays) next.maxIntervalDays = resolvedMax;
    const cleanSteps = learningSteps.trim();
    if (cleanSteps) {
      const parsedSteps = parseLearningStepsDetailed(cleanSteps);
      if (!parsedSteps.valid) {
        const msg = parsedSteps.error || 'Passos inválidos. Use m, h ou d (ex.: 1m 10m ou 10m 1d).';
        setStepsError(msg);
        useStore.getState().notify(msg);
        return;
      }
      setStepsError(null);
      if (parsedSteps.normalized !== globalSettings.learningSteps) {
        next.learningSteps = parsedSteps.normalized;
      }
    }
    if (burySiblings !== globalSettings.burySiblings) next.burySiblings = burySiblings;
    onSave(Object.keys(next).length > 0 ? next : null);
  };

  return (
    <Modal
      title={`Ajustes · ${deckName}`}
      onClose={onClose}
      footer={(closeModal) => (
        <>
          <button
            type="button"
            className="btn ghost"
            style={{ marginRight: 'auto' }}
            onClick={onOpenGlobalSettings}
          >
            <Settings2 size={14} />Ajustes gerais
          </button>
          {hasCustom && (
            <button type="button" className="btn ghost" onClick={() => onSave(null)}>
              Usar padrão
            </button>
          )}
          <button type="button" className="btn ghost" onClick={closeModal}>Cancelar</button>
          <button type="button" className="btn primary" onClick={handleSave}>Salvar ajustes</button>
        </>
      )}
    >
      <div className="fc-deck-set-form">
        <p className="muted" style={{ margin: 0, fontSize: 12.5 }}>
          Personalize os limites e o algoritmo FSRS apenas para <b>{deckName}</b>. Campos iguais ao padrão acompanham os ajustes globais.
        </p>
        <div className="fc-deck-set-row">
          <div>
            <div className="t">Novos cards por dia</div>
            <div className="d">Padrão global: {globalSettings.dailyNewLimit}</div>
          </div>
          <DeckStepper value={dailyNewLimit} min={0} max={200} step={5} onChange={setDailyNewLimit} />
        </div>
        <div className="fc-deck-set-row">
          <div>
            <div className="t">Limite diário de revisões</div>
            <div className="d">Padrão global: {globalSettings.dailyReviewLimit}</div>
          </div>
          <DeckStepper value={dailyReviewLimit} min={20} max={1000} step={20} onChange={setDailyReviewLimit} />
        </div>
        <div className="fc-deck-set-row">
          <div>
            <div className="t">Retenção alvo (FSRS)</div>
            <div className="d">Padrão global: {Math.round(globalSettings.desiredRetention * 100)}%</div>
          </div>
          <DeckStepper
            value={Math.round(desiredRetention * 100)}
            min={80}
            max={97}
            step={1}
            fmt={(v) => `${v}%`}
            onChange={(v) => setDesiredRetention(Number((v / 100).toFixed(2)))}
          />
        </div>
        <div className="fc-deck-set-row">
          <div>
            <div className="t">Intervalo máximo (dias)</div>
            <div className="d">
              Padrão global: {globalSettings.maxIntervalDays}{' '}
              {globalSettings.maxIntervalDays === 1 ? 'dia' : 'dias'}
            </div>
          </div>
          <input
            type="number"
            min={1}
            max={36500}
            className="field num"
            style={{ width: 110 }}
            value={maxIntervalDraft}
            onChange={(e) => setMaxIntervalDraft(e.target.value)}
            onBlur={() => {
              const parsed = Number.parseInt(maxIntervalDraft.trim(), 10);
              if (!Number.isFinite(parsed) || parsed < 1) {
                setMaxIntervalDraft(String(effective.maxIntervalDays));
              } else {
                setMaxIntervalDraft(String(Math.max(1, Math.min(36500, parsed))));
              }
            }}
            placeholder={String(globalSettings.maxIntervalDays)}
          />
        </div>
        <div className="fc-deck-set-row">
          <div>
            <div className="t">Passos de aprendizagem</div>
            <div className="d">Aceita m, h e d (ex.: 10m 1d). Padrão global: {globalSettings.learningSteps}</div>
            {stepsError && <div className="d" style={{ color: 'var(--red)', marginTop: 4 }}>{stepsError}</div>}
          </div>
          <input
            className="field"
            style={{ width: 120 }}
            value={learningSteps}
            onChange={(e) => { setLearningSteps(e.target.value); if (stepsError) setStepsError(null); }}
            placeholder="1m 10m"
          />
        </div>
        <div className="fc-deck-set-row">
          <div>
            <div className="t">Enterrar cards irmãos no mesmo dia</div>
            <div className="d">Evita revisar duas omissões da mesma nota no mesmo dia.</div>
          </div>
          <Toggle label="Enterrar irmãos" on={burySiblings} onChange={setBurySiblings} />
        </div>
      </div>
    </Modal>
  );
}

// =============================================================================
// Player de Revisão FSRS-5 (atalhos iguais aos do Anki: Espaço, 1–4, Ctrl+Z, E)
// =============================================================================

type SessionUndoItem =
  | { kind: 'review'; snap: FlashcardUndoSnapshot; rating: FlashcardRating }
  | { kind: 'skip'; cardId: string };

function ReviewSession({
  scope,
  allCards,
  allLogs,
  fcSettings,
  subjectMap,
  onExit,
  onReview,
  onUndo,
  onUpdateCard,
  onToggleSuspend,
  onReset,
  onDeleteCard,
  onDeleteCloze,
  onChangeFontScale,
  onChangeCardStyle,
}: {
  scope: ReviewScope;
  allCards: Flashcard[];
  allLogs: ReturnType<typeof useStore.getState>['data']['flashcardLogs'];
  fcSettings: ReturnType<typeof resolveFlashcardSettings>;
  subjectMap: Map<string, Subject>;
  onExit: () => void;
  onReview: (id: string, rating: FlashcardRating, durationMs?: number) => FlashcardUndoSnapshot | null;
  onUndo: (snap: FlashcardUndoSnapshot) => void;
  onUpdateCard: ReturnType<typeof useStore.getState>['updateFlashcard'];
  onToggleSuspend: (id: string) => void;
  onReset: (id: string) => void;
  onDeleteCard: (id: string) => void;
  onDeleteCloze: (card: Flashcard) => void;
  onChangeFontScale: (scale: number) => void;
  onChangeCardStyle: (style: FlashcardCardStyle) => void;
}) {
  const [revealed, setRevealed] = useState(false);
  const [sessionDone, setSessionDone] = useState(0);
  const [sessionRight, setSessionRight] = useState(0);
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  const [undoStack, setUndoStack] = useState<SessionUndoItem[]>([]);
  const [now, setNow] = useState(() => Date.now());
  const [cardPhase, setCardPhase] = useState<'idle' | 'leaving-next' | 'leaving-prev'>('idle');
  const [enterDir, setEnterDir] = useState<'initial' | 'next' | 'prev'>('initial');
  const [transitionSeq, setTransitionSeq] = useState(0);
  const cardStageRef = useRef<HTMLElement>(null);
  const cardShownAtRef = useRef<number>(Date.now());
  const initialTotalRef = useRef<number>(0);
  const transitionTimerRef = useRef<number | null>(null);
  const pendingCommitRef = useRef<(() => void) | null>(null);
  const isMobile = useIsMobile();
  const fcImgVersion = useSyncExternalStore(subscribeWebFcImages, getWebFcImageVersion, getWebFcImageVersion);
  void fcImgVersion;
  const cardCtxMenu = useMenu();

  const flushPendingTransition = () => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    const pending = pendingCommitRef.current;
    if (pending) {
      pendingCommitRef.current = null;
      pending();
    }
  };

  useEffect(() => () => {
    if (transitionTimerRef.current !== null) {
      window.clearTimeout(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    const pending = pendingCommitRef.current;
    if (pending) {
      pendingCommitRef.current = null;
      pending();
    }
  }, []);

  const runCardTransition = (dir: 'next' | 'prev', commit: () => void) => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      commit();
      setEnterDir(dir);
      setTransitionSeq((s) => s + 1);
      setCardPhase('idle');
      return;
    }
    // Se o usuário já disparou outra ação enquanto o card anterior estava saindo, conclui logo sem atraso
    if (pendingCommitRef.current) {
      flushPendingTransition();
      commit();
      setEnterDir(dir);
      setTransitionSeq((s) => s + 1);
      setCardPhase('idle');
      return;
    }
    setCardPhase(dir === 'next' ? 'leaving-next' : 'leaving-prev');
    pendingCommitRef.current = () => {
      commit();
      setEnterDir(dir);
      setTransitionSeq((s) => s + 1);
      setCardPhase('idle');
    };
    transitionTimerRef.current = window.setTimeout(() => {
      transitionTimerRef.current = null;
      const fn = pendingCommitRef.current;
      pendingCommitRef.current = null;
      fn?.();
    }, 85);
  };

  const scopeCards = useMemo(() => {
    if (scope.subjectIds?.length) {
      const allowed = new Set(scope.subjectIds);
      return allCards.filter((c) => {
        const deckKey = c.subjectId || NO_SUBJECT;
        if (!allowed.has(deckKey)) return false;
        if (scope.topicId && c.topicId !== scope.topicId) return false;
        return true;
      });
    }
    if (!scope.subjectId && !scope.topicId) return allCards;
    return allCards.filter((c) => {
      if (scope.subjectId === NO_SUBJECT) {
        if (c.subjectId) return false;
      } else if (scope.subjectId && c.subjectId !== scope.subjectId) {
        return false;
      }
      if (scope.topicId && c.topicId !== scope.topicId) return false;
      return true;
    });
  }, [allCards, scope.subjectId, scope.subjectIds, scope.topicId]);

  const shouldRandomize = Boolean(
    scope.randomize || (!scope.subjectId && !scope.topicId) || (scope.subjectIds?.length ?? 0) > 1,
  );
  const [orderMaps] = useState<ReviewOrderMaps | null>(() =>
    shouldRandomize ? createReviewOrderMaps(scopeCards) : null,
  );

  const queueSettings = useMemo(
    () => resolveDeckFlashcardSettings(fcSettings, scope.subjectId),
    [fcSettings, scope.subjectId],
  );

  const examDate = useStore((s) => s.data.settings.examDate);

  const scopeTodayCounts = useMemo(() => {
    const idx = indexTodayLogsByDeck(allLogs || [], now, fcSettings.dayRolloverHour);
    if (scope.subjectIds?.length) return todayCountsForDecks(idx, scope.subjectIds);
    if (scope.subjectId) return todayCountsForDecks(idx, [scope.subjectId]);
    return idx.all;
  }, [allLogs, now, fcSettings.dayRolloverHour, scope.subjectId, scope.subjectIds]);

  const breakdown = useMemo(
    () =>
      buildReviewQueue(
        scopeCards,
        allLogs || [],
        queueSettings,
        now,
        scopeTodayCounts,
        orderMaps ? { orderMaps } : undefined,
      ),
    [scopeCards, allLogs, queueSettings, now, scopeTodayCounts, orderMaps],
  );

  const skippedSet = useMemo(() => new Set(skippedIds), [skippedIds]);
  const activeQueue = useMemo(
    () => (skippedSet.size ? breakdown.queue.filter((c) => !skippedSet.has(c.id)) : breakdown.queue),
    [breakdown.queue, skippedSet],
  );

  const waitingLearning = useMemo(() => {
    let count = 0;
    let soonestDueAt = Infinity;
    const cutoff = now + 20 * 60 * 1000;
    for (let i = 0; i < scopeCards.length; i++) {
      const c = scopeCards[i];
      if (c.suspended || isBuriedToday(c, scopeTodayCounts.todayStr)) continue;
      if ((c.state === 'learning' || c.state === 'relearning') && c.dueAt > cutoff) {
        count++;
        if (c.dueAt < soonestDueAt) soonestDueAt = c.dueAt;
      }
    }
    return { count, soonestDueAt };
  }, [scopeCards, now, scopeTodayCounts.todayStr]);

  // Atualiza automaticamente se restarem cards em aprendizagem com passo > 20 min
  useEffect(() => {
    if (activeQueue.length > 0 || waitingLearning.count === 0) return;
    const id = window.setInterval(() => setNow(Date.now()), 15000);
    return () => window.clearInterval(id);
  }, [activeQueue.length, waitingLearning.count]);

  const queueCounts = useMemo(() => {
    let n = 0;
    let l = 0;
    let r = 0;
    for (let i = 0; i < activeQueue.length; i++) {
      const st = activeQueue[i].state;
      if (st === 'new') n++;
      else if (st === 'learning' || st === 'relearning') l++;
      else r++;
    }
    return { newCount: n, learnCount: l, revCount: r };
  }, [activeQueue]);

  if (initialTotalRef.current === 0 && breakdown.totalDue > 0) {
    initialTotalRef.current = breakdown.totalDue;
  }

  const currentCard = activeQueue[0] ?? null;
  // Usa exatamente a mesma resolução por baralho que store.reviewFlashcard para manter prévia e agendamento 100% idênticos
  const currentCardSettings = useMemo(
    () => (currentCard ? resolveDeckFlashcardSettings(fcSettings, currentCard.subjectId || NO_SUBJECT) : fcSettings),
    [fcSettings, currentCard],
  );
  const previews = useMemo(
    () => (currentCard ? previewRatings(currentCard, now, currentCardSettings, examDate) : null),
    [currentCard, now, currentCardSettings, examDate],
  );

  const scopeFallbackSubjectId =
    scope.subjectId && scope.subjectId !== NO_SUBJECT ? scope.subjectId : undefined;

  useEffect(() => {
    setRevealed(false);
    cardShownAtRef.current = Date.now();
  }, [currentCard?.id]);

  useEffect(() => {
    const subjectsList = useStore.getState().data.subjects;
    const resolved = resolveFlashcardStudyContext(currentCard, subjectsList, scopeFallbackSubjectId).subjectId;
    if (resolved) {
      useStore.getState().reportStudySubject(resolved);
    }
  }, [
    currentCard?.id,
    currentCard?.subjectId,
    currentCard?.topicId,
    currentCard?.header,
    currentCard?.tags,
    scopeFallbackSubjectId,
    subjectMap,
  ]);

  const handleRate = (rating: FlashcardRating) => {
    if (!currentCard) return;
    if (pendingCommitRef.current) {
      flushPendingTransition();
      return;
    }
    const cardId = currentCard.id;
    const elapsed = Date.now() - cardShownAtRef.current;
    runCardTransition('next', () => {
      const snap = onReview(cardId, rating, elapsed);
      if (snap) {
        setUndoStack((prev) => [...prev.slice(-19), { kind: 'review', snap, rating }]);
        setSessionDone((n) => n + 1);
        if (rating >= 2) setSessionRight((n) => n + 1);
        setRevealed(false);
        setNow(Date.now());
      }
    });
  };

  const handleSkip = () => {
    if (!currentCard) return;
    if (pendingCommitRef.current) {
      flushPendingTransition();
      return;
    }
    const id = currentCard.id;
    runCardTransition('next', () => {
      setSkippedIds((prev) => (prev.includes(id) ? prev : [...prev, id]));
      setUndoStack((prev) => [...prev.slice(-19), { kind: 'skip', cardId: id }]);
      setRevealed(false);
    });
  };

  const handleUndo = () => {
    if (pendingCommitRef.current) flushPendingTransition();
    const last = undoStack[undoStack.length - 1];
    if (!last) return;
    runCardTransition('prev', () => {
      if (last.kind === 'skip') {
        setSkippedIds((prev) => prev.filter((id) => id !== last.cardId));
        setUndoStack((prev) => prev.slice(0, -1));
        setRevealed(false);
        return;
      }
      onUndo(last.snap);
      setUndoStack((prev) => prev.slice(0, -1));
      setSessionDone((n) => Math.max(0, n - 1));
      if (last.rating >= 2) setSessionRight((n) => Math.max(0, n - 1));
      setRevealed(false);
      setNow(Date.now());
    });
  };

  const fontScale = fcSettings.fontScale ?? 1;
  const fontScaleRef = useRef(fontScale);
  fontScaleRef.current = fontScale;
  const wheelAccumRef = useRef(0);

  const setCardScale = (target: number) => {
    const next = Math.max(FC_FONT_SCALE_MIN, Math.min(FC_FONT_SCALE_MAX, Number(target.toFixed(2))));
    if (next !== fontScaleRef.current) {
      fontScaleRef.current = next;
      onChangeFontScale(next);
    }
  };

  const stepCardScale = (delta: number) => {
    setCardScale(fontScaleRef.current + delta);
  };

  const keybindings = useStore((s) => s.data.settings.keybindings);

  // Atalhos de teclado configuráveis na revisão
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.kb-row.recording, .kb-capture-pad.recording')) return;
      const t = e.target as HTMLElement | null;
      if (shouldIgnoreViewShortcut(t, { blockWhenDrawerOpen: true, allowSearchDrawer: true })) return;
      if (t?.closest?.('.ui-select-trigger, [role="combobox"], [role="listbox"], [role="menu"]')) return;

      if (matchesKeybinding('fc-rev:undo', e, keybindings)) {
        if (undoStack.length > 0) {
          e.preventDefault();
          handleUndo();
        }
        return;
      }

      if (!currentCard) return;

      if (matchesKeybinding('fc-rev:zoom-in', e, keybindings)) { e.preventDefault(); stepCardScale(0.1); return; }
      if (matchesKeybinding('fc-rev:zoom-out', e, keybindings)) { e.preventDefault(); stepCardScale(-0.1); return; }
      if (matchesKeybinding('fc-rev:zoom-reset', e, keybindings)) { e.preventDefault(); setCardScale(1); return; }

      const isPlainActivation = !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'Space' || e.key === ' ' || e.key === 'Enter' || e.code === 'NumpadEnter');
      if (isPlainActivation && t?.closest?.('button, a[href], summary, [role="button"]')) return;

      if (matchesKeybinding('fc-rev:edit', e, keybindings)) {
        e.preventDefault();
        openFlashcardModal({ editCard: currentCard });
        return;
      }

      if (matchesKeybinding('fc-rev:skip', e, keybindings)) {
        e.preventDefault();
        handleSkip();
        return;
      }

      if (matchesKeybinding('fc-rev:suspend', e, keybindings)) {
        e.preventDefault();
        onToggleSuspend(currentCard.id);
        setNow(Date.now());
        return;
      }

      if (!revealed) {
        if (matchesKeybinding('fc-rev:reveal', e, keybindings)) {
          e.preventDefault();
          if (e.repeat) return;
          if (pendingCommitRef.current) {
            flushPendingTransition();
            return;
          }
          t?.blur?.();
          setRevealed(true);
        }
      } else {
        if (matchesKeybinding('fc-rev:rate-1', e, keybindings)) { e.preventDefault(); t?.blur?.(); handleRate(1); }
        else if (matchesKeybinding('fc-rev:rate-2', e, keybindings)) { e.preventDefault(); t?.blur?.(); handleRate(2); }
        else if (matchesKeybinding('fc-rev:rate-3', e, keybindings) || matchesKeybinding('fc-rev:reveal', e, keybindings)) {
          e.preventDefault();
          if (e.repeat) return;
          t?.blur?.();
          handleRate(3);
        }
        else if (matchesKeybinding('fc-rev:rate-4', e, keybindings)) { e.preventDefault(); t?.blur?.(); handleRate(4); }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  // Ctrl + scroll do mouse para aumentar/diminuir o cartão e a fonte proporcionalmente
  useEffect(() => {
    const onWheel = (e: WheelEvent) => {
      if (!currentCard) return;
      if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
      if (hasOpenBlockingOverlay() || hasOpenBlockingPopup() || hasOpenFlashcardEditorDrawer()) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('.fc-drawer, .web-ai-widget, .tasks-pad')) return;
      if (e.deltaY === 0) return;
      e.preventDefault();
      if (Math.abs(e.deltaY) >= 40) {
        wheelAccumRef.current = 0;
        stepCardScale(e.deltaY < 0 ? 0.1 : -0.1);
      } else {
        wheelAccumRef.current += e.deltaY;
        if (Math.abs(wheelAccumRef.current) >= 40) {
          stepCardScale(wheelAccumRef.current < 0 ? 0.1 : -0.1);
          wheelAccumRef.current = 0;
        }
      }
    };
    window.addEventListener('wheel', onWheel, { passive: false });
    return () => window.removeEventListener('wheel', onWheel);
  });

  const isPaper = (fcSettings.cardStyle ?? 'paper') === 'paper';
  const paperCardVars = useMemo(
    () => (isPaper ? (flashcardColorVars(fcSettings, 'light') as CSSProperties) : undefined),
    [fcSettings, isPaper],
  );

  const remainingDue = activeQueue.length;
  const skippedRemaining = breakdown.queue.length - remainingDue;
  const denom = Math.max(1, sessionDone + remainingDue);
  const progressPct = Math.min(100, Math.round((sessionDone / denom) * 100));

  const subj = currentCard?.subjectId ? subjectMap.get(currentCard.subjectId) : undefined;
  const deckLabel = subj?.name;
  const topic = subj && currentCard?.topicId ? subj.topics.find((t) => t.id === currentCard.topicId) : undefined;
  const headerLabel = currentCard?.header && currentCard.header !== topic?.title ? currentCard.header : undefined;
  const currentSiblingsCount = useMemo(() => {
    if (!currentCard || (currentCard.kind !== 'cloze' && currentCard.kind !== 'occlusion')) return 0;
    let count = 0;
    for (let i = 0; i < allCards.length; i++) {
      const c = allCards[i];
      if (c.id === currentCard.id || isSameMultiCardNote(c, currentCard)) count++;
    }
    return count;
  }, [allCards, currentCard]);

  const handleReviewContextMenu = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')) return;
    const sel = window.getSelection();
    const selectedText =
      sel && !sel.isCollapsed
        ? sel.toString().replace(/\s+/g, ' ').trim()
        : '';
    e.preventDefault();
    e.stopPropagation();
    const ctxParts = [deckLabel, topic?.title || headerLabel].filter(Boolean);
    const ctxLabel = ctxParts.length ? `Flashcard · ${ctxParts.join(' · ')}` : 'Flashcard';
    const ctxTitle = deckLabel || scope.label || 'Flashcard';
    const items: MenuItem[] = [];

    if (selectedText) {
      const short = selectedText.length > 36 ? `${selectedText.slice(0, 36)}…` : selectedText;
      items.push(
        {
          label: 'Copiar',
          icon: <Copy />,
          shortcut: 'Ctrl+C',
          onClick: () => {
            navigator.clipboard?.writeText(selectedText).catch(() => {});
            useStore.getState().notify('Trecho copiado.');
          },
        },
        'sep',
        {
          label: 'Perguntar à IA',
          icon: <Sparkles />,
          tone: 'fire',
          onClick: () => {
            openAiWidget({
              text: selectedText,
              title: ctxTitle,
              sourceLabel: ctxLabel,
            });
          },
        },
        {
          label: 'Recortar print para IA',
          icon: <Crop />,
          tone: 'fire',
          onClick: () => {
            startSnipToAi({
              hint: 'Arraste no flashcard para recortar o print para a IA',
              title: ctxTitle,
              sourceLabel: ctxLabel,
            });
          },
        },
        {
          label: 'Procurar em cards',
          icon: <ScanSearch />,
          tone: 'amber',
          onClick: () => useStore.getState().searchFlashcards(selectedText),
        },
        {
          label: 'Criar flashcard',
          icon: <Layers />,
          tone: 'amber',
          onClick: () => {
            openFlashcardModal({
              front: selectedText,
              aiSourceText: selectedText,
              subjectId: currentCard?.subjectId,
              topicId: currentCard?.topicId,
            });
          },
        },
        'sep',
        {
          label: 'Pesquisar no Google',
          icon: <Search />,
          onClick: () => {
            useWeb.getState().open(googleSearchUrl(selectedText), { title: `Google · ${short}` });
            useStore.getState().go('web');
          },
        },
      );
    } else {
      items.push(
        {
          label: 'Perguntar à IA',
          icon: <Sparkles />,
          tone: 'fire',
          onClick: () => {
            openAiWidget({
              text: '',
              title: ctxTitle,
              sourceLabel: ctxLabel,
            });
          },
        },
        {
          label: 'Recortar print para IA',
          icon: <Crop />,
          tone: 'fire',
          onClick: () => {
            startSnipToAi({
              hint: 'Arraste no flashcard para recortar o print para a IA',
              title: ctxTitle,
              sourceLabel: ctxLabel,
            });
          },
        },
        {
          label: 'Procurar em cards',
          icon: <ScanSearch />,
          tone: 'amber',
          onClick: () => useStore.getState().searchFlashcards(''),
        },
        {
          label: 'Criar flashcard',
          icon: <Layers />,
          tone: 'amber',
          onClick: () => {
            openFlashcardModal(
              currentCard?.subjectId || currentCard?.topicId
                ? { subjectId: currentCard?.subjectId, topicId: currentCard?.topicId }
                : undefined,
            );
          },
        },
      );
    }

    cardCtxMenu.open(e, items);
  };

  const openMobileReviewMenu = (e: React.MouseEvent) => {
    const items: MenuItem[] = [
      {
        label: isPaper ? 'Estilo: Tema do app' : 'Estilo: Papel claro',
        icon: <Settings2 />,
        onClick: () => onChangeCardStyle(isPaper ? 'theme' : 'paper'),
      },
      {
        label: 'Diminuir fonte',
        icon: <ArrowDown />,
        onClick: () => onChangeFontScale(Math.max(FC_FONT_SCALE_MIN, Number(((fcSettings.fontScale ?? 1) - 0.1).toFixed(2)))),
      },
      {
        label: 'Aumentar fonte',
        icon: <ArrowUp />,
        onClick: () => onChangeFontScale(Math.min(FC_FONT_SCALE_MAX, Number(((fcSettings.fontScale ?? 1) + 0.1).toFixed(2)))),
      },
    ];
    if (currentCard) {
      items.push(
        'sep',
        {
          label: 'Editar card',
          icon: <Pencil />,
          onClick: () => openFlashcardModal({ editCard: currentCard }),
        },
        {
          label: 'Pular nesta sessão',
          icon: <SkipForward />,
          onClick: handleSkip,
        },
        {
          label: 'Suspender card',
          icon: <PauseCircle />,
          onClick: () => {
            onToggleSuspend(currentCard.id);
            setNow(Date.now());
          },
        },
      );
      if (currentCard.reps > 0) {
        items.push({
          label: 'Reiniciar progresso',
          icon: <RotateCcw />,
          onClick: async () => {
            if (await ask('Reiniciar este card?', { text: 'O intervalo será zerado para Novo.', action: 'Reiniciar' })) {
              onReset(currentCard.id);
              setNow(Date.now());
            }
          },
        });
      }
      items.push(
        'sep',
        {
          label: 'Excluir card',
          icon: <Trash2 />,
          danger: true,
          onClick: async () => {
            const ok = await ask('Excluir este flashcard?', {
              text: 'Esta ação não pode ser desfeita.',
              action: 'Excluir',
              danger: true,
            });
            if (ok) {
              onDeleteCard(currentCard.id);
              setRevealed(false);
              setNow(Date.now());
            }
          },
        },
      );
    }
    cardCtxMenu.open(e, items);
  };

  return (
    <div className="fc-review-shell" onContextMenu={handleReviewContextMenu}>
      {isMobile ? (
        <div className="fc-review-top fc-m-review-top">
          <button type="button" className="m-icon-box" onClick={onExit} aria-label="Voltar aos baralhos">
            <ArrowLeft size={18} />
          </button>
          <span className="fc-m-review-title">{scope.label}</span>
          <div className="fc-queue-counters num" title="Novos · Aprendendo · Revisão">
            <span className={`q-new${currentCard?.state === 'new' ? ' q-cur' : ''}`}>
              {queueCounts.newCount}
            </span>
            <span className={`q-learn${currentCard && (currentCard.state === 'learning' || currentCard.state === 'relearning') ? ' q-cur' : ''}`}>
              {queueCounts.learnCount}
            </span>
            <span className={`q-rev${currentCard?.state === 'review' ? ' q-cur' : ''}`}>
              {queueCounts.revCount}
            </span>
          </div>
          <button type="button" className="m-icon-box" onClick={openMobileReviewMenu} aria-label="Opções do cartão">
            <MoreHorizontal size={18} />
          </button>
        </div>
      ) : (
        <div className="fc-review-top">
          <div className="fc-review-meta">
            <button type="button" className="btn sm" onClick={onExit}>
              <ArrowLeft size={14} />Voltar
            </button>
            <span className="sep">·</span>
            <span>{scope.label}</span>
          </div>
          <div className="fc-review-right">
            <div className="fc-style-ctrl" role="group" aria-label="Estilo do cartão">
              <button
                type="button"
                className="fc-font-btn"
                aria-pressed={isPaper}
                onClick={() => onChangeCardStyle('paper')}
                title="Cartão em papel claro com cabeçalho azul"
              >
                Papel
              </button>
              <button
                type="button"
                className="fc-font-btn"
                aria-pressed={!isPaper}
                onClick={() => onChangeCardStyle('theme')}
                title="Cartão seguindo o tema do app"
              >
                Tema
              </button>
            </div>
            <div className="fc-queue-counters num" title="Novos · Aprendendo · Revisão">
              <span className={`q-new${currentCard?.state === 'new' ? ' q-cur' : ''}`}>
                {queueCounts.newCount}
              </span>
              <span className={`q-learn${currentCard && (currentCard.state === 'learning' || currentCard.state === 'relearning') ? ' q-cur' : ''}`}>
                {queueCounts.learnCount}
              </span>
              <span className={`q-rev${currentCard?.state === 'review' ? ' q-cur' : ''}`}>
                {queueCounts.revCount}
              </span>
            </div>
          </div>
        </div>
      )}

      <div className="fc-progress-track" aria-hidden="true">
        <div className="fc-progress-fill" style={{ width: `${currentCard ? progressPct : 100}%` }} />
      </div>

      {!currentCard ? (
        <div className="fc-done-box">
          <div className="fc-done-ico"><CheckCircle2 size={24} /></div>
          <h2>{skippedRemaining > 0 ? 'Fila restante concluída' : 'Revisão concluída'}</h2>
          <p>
            {skippedRemaining > 0
              ? <>Você pulou <b>{skippedRemaining}</b> {skippedRemaining === 1 ? 'card' : 'cards'} nesta sessão de <b>{scope.label}</b>. Pode revisá-los agora ou deixar para depois.</>
              : waitingLearning.count > 0
                ? <>Todos os cards imediatos de <b>{scope.label}</b> foram concluídos. Há <b>{waitingLearning.count}</b> {waitingLearning.count === 1 ? 'card em aprendizagem aguardando' : 'cards em aprendizagem aguardando'} o próximo passo (próximo em {formatIntervalPt(Math.max(60_000, waitingLearning.soonestDueAt - now))}).</>
                : <>Você zerou os flashcards pendentes de <b>{scope.label}</b> por hoje. O algoritmo FSRS já agendou cada card para o momento ideal antes do esquecimento.</>}
          </p>
          {sessionDone > 0 && (
            <div className="fc-done-stats num">
              <span><b>{sessionDone}</b> {sessionDone === 1 ? 'revisão' : 'revisões'}</span>
              <span>·</span>
              <span><b>{Math.round((sessionRight / sessionDone) * 100)}%</b> de acerto</span>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
            {skippedRemaining > 0 && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSkippedIds([]);
                  setNow(Date.now());
                }}
              >
                <RotateCcw size={14} />Revisar pulados ({skippedRemaining})
              </button>
            )}
            <button type="button" className="btn primary" onClick={onExit}>
              Voltar aos baralhos <ArrowRight size={14} />
            </button>
          </div>
        </div>
      ) : (() => {
        const hasPocketAnswer = currentCard.kind === 'basic' || Boolean(currentCard.extra);
        const cardFoot = (
          <div className="fc-card-foot">
            <div className="fc-card-foot-left">
              {currentCard.source && revealed && (
                <button
                  type="button"
                  className="fc-source-link"
                  onClick={() => openCardSource(currentCard.source!)}
                  title="Abrir material de origem deste flashcard"
                >
                  <SourceIcon kind={currentCard.source.kind} />
                  <span>
                    Ver origem: {currentCard.source.title || 'Material'}
                    {currentCard.source.page ? ` (p. ${currentCard.source.page})` : ''}
                  </span>
                </button>
              )}
            </div>
            <div className="fc-card-tools">
              <button
                type="button"
                className="icon-btn sm"
                onClick={handleSkip}
                title={(() => {
                  const k = getBindingLabel('fc-rev:skip', keybindings);
                  return k ? `Pular card nesta sessão (${k})` : 'Pular card nesta sessão';
                })()}
                aria-label="Pular card"
              >
                <SkipForward size={14} />
              </button>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => {
                  if (useFlashcardDraft.getState().draft?.editCard?.id === currentCard.id) closeFlashcardModal();
                  else openFlashcardModal({ editCard: currentCard });
                }}
                title={(() => {
                  const k = getBindingLabel('fc-rev:edit', keybindings);
                  return k ? `Abrir ou fechar edição do card (${k})` : 'Abrir ou fechar edição do card';
                })()}
                aria-label="Editar card"
              >
                <Pencil size={14} />
              </button>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => {
                  onToggleSuspend(currentCard.id);
                  setNow(Date.now());
                }}
                title={(() => {
                  const k = getBindingLabel('fc-rev:suspend', keybindings);
                  return k ? `Suspender este card (${k})` : 'Suspender este card';
                })()}
                aria-label="Suspender card"
              >
                <PauseCircle size={14} />
              </button>
              {currentCard.reps > 0 && (
                <button
                  type="button"
                  className="icon-btn sm"
                  onClick={async () => {
                    if (await ask('Reiniciar este card?', { text: 'O intervalo será zerado para Novo.', action: 'Reiniciar' })) {
                      onReset(currentCard.id);
                      setNow(Date.now());
                    }
                  }}
                  title="Reiniciar progresso FSRS"
                  aria-label="Reiniciar progresso"
                >
                  <RotateCcw size={14} />
                </button>
              )}
              <button
                type="button"
                className="icon-btn sm fc-cloze-del"
                onClick={async () => {
                  if ((currentCard.kind === 'cloze' || currentCard.kind === 'occlusion') && currentSiblingsCount > 1) {
                    const idx = currentCard.clozeIndex || 1;
                    const remaining = currentSiblingsCount - 1;
                    let ok: boolean;
                    if (currentCard.kind === 'occlusion') {
                      ok = await ask(`Excluir apenas o grupo #${idx}?`, {
                        text: `O cartão do grupo #${idx} será retirado, mantendo ${remaining === 1 ? 'o outro grupo' : `os outros ${remaining} grupos`} desta imagem.`,
                        action: `Excluir #${idx}`,
                        danger: true,
                      });
                    } else {
                      const terms = extractClozeTerms(currentCard.front, idx);
                      const joined = terms.join(' · ');
                      const snippet = joined ? ` (“${joined.slice(0, 64)}${joined.length > 64 ? '…' : ''}”)` : '';
                      ok = await ask(`Excluir apenas a omissão c${idx}?`, {
                        text: `O cartão c${idx}${snippet} será retirado e o texto continuará normal ${remaining === 1 ? 'na outra omissão' : `nas outras ${remaining} omissões`} desta nota.`,
                        action: `Excluir c${idx}`,
                        danger: true,
                      });
                    }
                    if (ok) {
                      onDeleteCloze(currentCard);
                      setRevealed(false);
                      setNow(Date.now());
                    }
                  } else {
                    const ok = await ask('Excluir este flashcard?', {
                      text: 'Esta ação não pode ser desfeita.',
                      action: 'Excluir',
                      danger: true,
                    });
                    if (ok) {
                      onDeleteCard(currentCard.id);
                      setRevealed(false);
                      setNow(Date.now());
                    }
                  }
                }}
                title={
                  (currentCard.kind === 'cloze' || currentCard.kind === 'occlusion') && currentSiblingsCount > 1
                    ? `Excluir apenas ${currentCard.kind === 'occlusion' ? `#${currentCard.clozeIndex || 1}` : `c${currentCard.clozeIndex || 1}`}`
                    : 'Excluir este flashcard'
                }
                aria-label={
                  (currentCard.kind === 'cloze' || currentCard.kind === 'occlusion') && currentSiblingsCount > 1
                    ? `Excluir apenas ${currentCard.kind === 'occlusion' ? `#${currentCard.clozeIndex || 1}` : `c${currentCard.clozeIndex || 1}`}`
                    : 'Excluir flashcard'
                }
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>
        );

        const handleResizeReviewImage = (img: HTMLImageElement, widthPct: number | null) => {
          const fieldEl = img.closest('[data-fc-field]') as HTMLElement | null;
          const field = fieldEl?.dataset.fcField as 'front' | 'back' | 'extra' | undefined;
          const rawIdx = Number(img.dataset.fcIdx);
          if (!field || !Number.isInteger(rawIdx) || rawIdx < 0) return;
          const sourceHtml =
            field === 'front' ? currentCard.front : field === 'back' ? currentCard.back : (currentCard.extra || '');
          const nextHtml = updateFlashcardImageWidthInHtml(sourceHtml, rawIdx, widthPct);
          if (nextHtml === sourceHtml) return;
          onUpdateCard(currentCard.id, { [field]: nextHtml });
        };

        const transitionCls =
          cardPhase === 'leaving-next'
            ? ' leaving-next'
            : cardPhase === 'leaving-prev'
              ? ' leaving-prev'
              : enterDir === 'next'
                ? ' enter-next'
                : enterDir === 'prev'
                  ? ' enter-prev'
                  : '';

        return (
          <>
            <article
              ref={cardStageRef}
              key={`${currentCard.id}-${transitionSeq}`}
              className={`fc-card-stage${isPaper ? ' paper' : ''}${revealed ? ' revealed' : ''}${hasPocketAnswer ? ' has-pocket' : ''}${transitionCls}`}
              style={paperCardVars}
              onCopy={handleFlashcardRichCopy}
            >
              <div className="fc-card-kicker">
                <div className="fc-card-kicker-left">
                  {deckLabel && <span className="fc-kicker-subj">{deckLabel}</span>}
                  {topic && (
                    <>
                      <span className="sep">·</span>
                      <span className="fc-kicker-sub" title={topic.title}>{topic.title}</span>
                    </>
                  )}
                  {headerLabel && (
                    <>
                      <span className="sep">·</span>
                      <span className="fc-kicker-sub" title={headerLabel}>{headerLabel}</span>
                    </>
                  )}
                  {!deckLabel && !headerLabel && <span className="fc-kicker-subj">Sem matéria</span>}
                </div>
              </div>

              <div className="fc-card-body">
                {currentCard.kind === 'occlusion' && currentCard.occlusion ? (
                  <div className="fc-front occlusion">
                    {currentCard.front && (
                      <div
                        className="fc-rich fc-occ-prompt"
                        data-fc-field="front"
                        dangerouslySetInnerHTML={{ __html: renderInteractiveFlashcardHtml(currentCard.front) }}
                      />
                    )}
                    <ImageOcclusionView
                      occlusion={currentCard.occlusion}
                      activeGroup={currentCard.clozeIndex || 1}
                      revealed={revealed}
                      variant="review"
                    />
                  </div>
                ) : currentCard.kind === 'cloze' ? (
                  <div
                    className="fc-rich fc-front cloze"
                    data-fc-field="front"
                    dangerouslySetInnerHTML={{
                      __html: renderInteractiveFlashcardHtml(currentCard.front, {
                        activeIndex: currentCard.clozeIndex || 1,
                        reveal: revealed,
                      }),
                    }}
                  />
                ) : (
                  <div
                    className="fc-rich fc-front"
                    data-fc-field="front"
                    dangerouslySetInnerHTML={{ __html: renderInteractiveFlashcardHtml(currentCard.front) }}
                  />
                )}

                {(!revealed || !hasPocketAnswer) && cardFoot}
              </div>

              <div
                className={`fc-answer-pocket${revealed && hasPocketAnswer ? ' open' : ''}${revealed && !hasPocketAnswer ? ' collapsed' : ''}`}
              >
                <div className={`fc-reveal-flap-wrap${revealed ? ' closed' : ''}`} aria-hidden={revealed}>
                  <div className="fc-reveal-flap-inner">
                    <button
                      type="button"
                      className="fc-reveal-flap"
                      tabIndex={revealed ? -1 : 0}
                      onClick={() => setRevealed(true)}
                    >
                      <ChevronDown size={15} className="fc-reveal-flap-ic" aria-hidden="true" />
                      <span>Mostrar resposta</span>
                      {!isMobile && (() => {
                        const k = getBindingLabel('fc-rev:reveal', keybindings);
                        return k ? <kbd>{k}</kbd> : null;
                      })()}
                    </button>
                  </div>
                </div>

                {hasPocketAnswer && (
                  <Collapse open={revealed}>
                    <div className="fc-answer-pocket-inner">
                      {currentCard.kind === 'basic' && (
                        <div
                          className="fc-rich fc-back"
                          data-fc-field="back"
                          dangerouslySetInnerHTML={{ __html: renderInteractiveFlashcardHtml(currentCard.back) }}
                        />
                      )}
                      {currentCard.extra && (
                        <div className={`fc-extra${currentCard.kind !== 'basic' ? ' standalone' : ''}`}>
                          <span className="fc-extra-label">Observações</span>
                          <div
                            className="fc-rich"
                            data-fc-field="extra"
                            dangerouslySetInnerHTML={{ __html: renderInteractiveFlashcardHtml(currentCard.extra) }}
                          />
                        </div>
                      )}
                      {cardFoot}
                    </div>
                  </Collapse>
                )}
              </div>

              <FlashcardImageResizer
                containerRef={cardStageRef}
                zIndex={44}
                resetKey={`${currentCard.id}:${revealed ? 1 : 0}`}
                onCommitSize={handleResizeReviewImage}
              />
            </article>

            <Collapse open={Boolean(revealed && previews && cardPhase === 'idle')} className="fc-answer-collapse">
              {previews && (
                <div className="fc-answer-bar">
                  <div className="fc-rate-grid" role="group" aria-label="Avaliar lembrança">
                    <button type="button" className="fc-rate-btn again" onClick={() => handleRate(1)}>
                      <span className="fc-rate-int num">{previews[1].label}</span>
                      <span className="fc-rate-lbl">
                        {getBindingLabel('fc-rev:rate-1', keybindings) && <kbd>{getBindingLabel('fc-rev:rate-1', keybindings)}</kbd>} Errei
                      </span>
                    </button>
                    <button type="button" className="fc-rate-btn hard" onClick={() => handleRate(2)}>
                      <span className="fc-rate-int num">{previews[2].label}</span>
                      <span className="fc-rate-lbl">
                        {getBindingLabel('fc-rev:rate-2', keybindings) && <kbd>{getBindingLabel('fc-rev:rate-2', keybindings)}</kbd>} Difícil
                      </span>
                    </button>
                    <button
                      type="button"
                      className="fc-rate-btn good"
                      onClick={() => handleRate(3)}
                      title={(() => {
                        const k3 = getBindingLabel('fc-rev:rate-3', keybindings);
                        const kr = getBindingLabel('fc-rev:reveal', keybindings);
                        const parts = [k3, kr].filter(Boolean);
                        return parts.length ? `Avaliar como Bom (${parts.join(' ou ')})` : 'Avaliar como Bom';
                      })()}
                    >
                      <span className="fc-rate-int num">{previews[3].label}</span>
                      <span className="fc-rate-lbl">
                        {getBindingLabel('fc-rev:rate-3', keybindings) && <kbd>{getBindingLabel('fc-rev:rate-3', keybindings)}</kbd>} Bom
                      </span>
                    </button>
                    <button type="button" className="fc-rate-btn easy" onClick={() => handleRate(4)}>
                      <span className="fc-rate-int num">{previews[4].label}</span>
                      <span className="fc-rate-lbl">
                        {getBindingLabel('fc-rev:rate-4', keybindings) && <kbd>{getBindingLabel('fc-rev:rate-4', keybindings)}</kbd>} Fácil
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </Collapse>
          </>
        );
      })()}
      {cardCtxMenu.node}
    </div>
  );
}
