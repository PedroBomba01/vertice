import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  Globe,
  Layers,
  ListChecks,
  Maximize2,
  Minimize2,
  NotebookText,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  ScanSearch,
  Search,
  X,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { useWeb } from '../lib/web';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { clearFcDrawerLayout, setFcDrawerLayout, useFcDrawerLayout } from '../lib/fcDrawerLayout';
import { useDelayedUnmount } from '../lib/motion';
import { hasOpenBlockingOverlay, hasOpenBlockingPopup } from '../lib/uiGuards';
import {
  flashcardColorVars,
  groupFlashcardsForBrowse,
  renderAllClozesHtml,
  renderFlashcardHtml,
  resolveFlashcardSettings,
  type BrowseCardGroup,
} from '../lib/fsrs';
import type { FlashcardSource, Subject } from '../lib/types';
import { inkHex } from '../lib/util';
import { handleFlashcardRichCopy } from '../lib/flashcardCopy';
import { Select } from './ui';
import { ImageOcclusionView } from './ImageOcclusion';

const SEARCH_DRAWER_WIDTH_KEY = 'vertice-fc-search-drawer-width-v1';
const SEARCH_DRAWER_DEFAULT_W = 480;
const SEARCH_DRAWER_MIN_W = 340;
const SEARCH_DRAWER_MAX_W = 920;
const SIDEBAR_RESERVED_W = 232;
const MAIN_CONTENT_MIN_W = 340;
const INITIAL_RESULTS_LIMIT = 50;
const LOAD_MORE_RESULTS_STEP = 50;

function clampSearchDrawerWidth(w: number): number {
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
  const maxAllowed = Math.max(SEARCH_DRAWER_MIN_W, Math.min(SEARCH_DRAWER_MAX_W, vw - SIDEBAR_RESERVED_W - MAIN_CONTENT_MIN_W));
  return Math.round(Math.max(SEARCH_DRAWER_MIN_W, Math.min(maxAllowed, w)));
}

function loadSearchDrawerWidth(): number {
  try {
    const raw = localStorage.getItem(SEARCH_DRAWER_WIDTH_KEY);
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= SEARCH_DRAWER_MIN_W) return clampSearchDrawerWidth(n);
    }
  } catch {}
  return clampSearchDrawerWidth(SEARCH_DRAWER_DEFAULT_W);
}

function saveSearchDrawerWidth(w: number) {
  try {
    localStorage.setItem(SEARCH_DRAWER_WIDTH_KEY, String(Math.round(w)));
  } catch {}
}

function foldSearchText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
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
  if (kind === 'pdf') return <FileText size={12} />;
  if (kind === 'summary') return <NotebookText size={12} />;
  if (kind === 'question') return <ListChecks size={12} />;
  if (kind === 'web') return <Globe size={12} />;
  return <ExternalLink size={12} />;
}

function stateBadge(group: BrowseCardGroup): { label: string; cls: string } {
  if (group.allSuspended) return { label: 'Suspenso', cls: 'suspended' };
  const states = group.cards.filter((c) => !c.suspended).map((c) => c.state);
  if (states.some((s) => s === 'learning' || s === 'relearning')) return { label: 'Aprendendo', cls: 'learning' };
  if (states.some((s) => s === 'review')) return { label: 'Revisão', cls: 'review' };
  return { label: 'Novo', cls: 'new' };
}

function FlashcardSearchDrawer({
  req,
  closing,
  onClose,
}: {
  req: { query: string; seq: number };
  closing: boolean;
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const allCards = useStore((s) => s.data.flashcards) || [];
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const rawFcSettings = useStore((s) => s.data.settings.flashcards);
  const fcSettings = useMemo(() => resolveFlashcardSettings(rawFcSettings), [rawFcSettings]);
  const colorVars = useMemo(() => flashcardColorVars(fcSettings, theme) as CSSProperties, [fcSettings, theme]);
  const { setFlashcardsSuspendedBatch, openFlashcardsExplore, notify } = useStore.getState();

  const [query, setQuery] = useState(req.query);
  const deferredQuery = useDeferredValue(query);
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_RESULTS_LIMIT);

  const [drawerWidth, setDrawerWidth] = useState<number>(() => loadSearchDrawerWidth());
  const [expanded, setExpanded] = useState(false);
  const [widthAnim, setWidthAnim] = useState(false);
  const [resizing, setResizing] = useState(false);

  const layout = useFcDrawerLayout();
  const inputRef = useRef<HTMLInputElement>(null);
  const widthRef = useRef(drawerWidth);
  const renderedWidthRef = useRef(drawerWidth);
  const prevWidthRef = useRef<number | null>(null);
  const widthTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSeqRef = useRef(req.seq);
  widthRef.current = drawerWidth;
  const effectiveWidth = layout.searchActive ? layout.searchWidth : renderedWidthRef.current;
  if (layout.searchActive) renderedWidthRef.current = layout.searchWidth;

  // Atualiza a busca quando o usuário dispara "Procurar em cards" com o painel já aberto
  useEffect(() => {
    if (req.seq !== lastSeqRef.current) {
      lastSeqRef.current = req.seq;
      setQuery(req.query);
      setVisibleLimit(INITIAL_RESULTS_LIMIT);
    }
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true });
      if (req.query) inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [req.seq, req.query]);

  useEffect(() => {
    setVisibleLimit(INITIAL_RESULTS_LIMIT);
  }, [deferredQuery, subjectFilter]);

  // Mantém largura válida ao redimensionar a janela
  useEffect(() => {
    const onResize = () => setDrawerWidth((cur) => clampSearchDrawerWidth(cur));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => () => {
    if (widthTimerRef.current) clearTimeout(widthTimerRef.current);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('tasks-dragging', resizing);
    return () => {
      document.documentElement.classList.remove('tasks-dragging');
    };
  }, [resizing]);

  // Empurra .main-wrap para o lado enquanto a barra lateral de busca estiver aberta
  useLayoutEffect(() => {
    setFcDrawerLayout('search', !closing, drawerWidth, resizing);
  }, [closing, drawerWidth, resizing]);

  useLayoutEffect(() => () => {
    clearFcDrawerLayout('search');
  }, []);

  // Fecha com Esc quando não houver overlay, popup ou widget de IA ativo por cima
  useEffect(() => {
    if (closing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (hasOpenBlockingOverlay() || hasOpenBlockingPopup()) return;
      if (document.querySelector('.fc-latex-pop, .fc-table-pop, .fc-tag-sugs')) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest?.('.web-ai-widget')) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [closing, onClose]);

  const subjectMap = useMemo(() => {
    const map = new Map<string, Subject>();
    for (const s of subjects) map.set(s.id, s);
    return map;
  }, [subjects]);

  const indexedGroups = useMemo(() => {
    const groups = groupFlashcardsForBrowse(allCards);
    return groups.map((group) => {
      const subj = group.primary.subjectId ? subjectMap.get(group.primary.subjectId) : undefined;
      const topic = subj && group.primary.topicId
        ? subj.topics.find((t) => t.id === group.primary.topicId)
        : undefined;
      const haystack = foldSearchText(
        `${group.searchText} ${subj?.name || ''} ${topic?.title || ''}`,
      );
      return { group, subj, topic, haystack };
    });
  }, [allCards, subjectMap]);

  const results = useMemo(() => {
    const folded = foldSearchText(deferredQuery);
    const words = folded ? folded.split(' ').filter((w) => w.length >= 2) : [];

    const exact: typeof indexedGroups = [];
    const byWords: typeof indexedGroups = [];

    for (let i = 0; i < indexedGroups.length; i++) {
      const item = indexedGroups[i];
      if (subjectFilter !== 'all') {
        if (subjectFilter === '_none') {
          if (item.group.primary.subjectId) continue;
        } else if (item.group.primary.subjectId !== subjectFilter) {
          continue;
        }
      }

      if (!folded) {
        exact.push(item);
        continue;
      }

      if (item.haystack.includes(folded)) {
        exact.push(item);
      } else if (words.length > 1 && words.every((w) => item.haystack.includes(w))) {
        byWords.push(item);
      }
    }

    return [...exact, ...byWords];
  }, [indexedGroups, deferredQuery, subjectFilter]);

  const subjectOptions = useMemo(() => {
    const usedIds = new Set(allCards.map((c) => c.subjectId || '_none'));
    return [
      { value: 'all', label: 'Todas as matérias' },
      ...subjects
        .filter((s) => usedIds.has(s.id))
        .map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
      ...(usedIds.has('_none') ? [{ value: '_none', label: 'Sem matéria' }] : []),
    ];
  }, [subjects, allCards]);

  useEffect(() => {
    if (subjectFilter !== 'all' && !subjectOptions.some((o) => o.value === subjectFilter)) {
      setSubjectFilter('all');
    }
  }, [subjectFilter, subjectOptions]);

  const toggleExpandWidth = () => {
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    const expandedW = clampSearchDrawerWidth(Math.min(SEARCH_DRAWER_MAX_W, Math.round((vw - SIDEBAR_RESERVED_W) * 0.56)));
    setWidthAnim(true);
    if (widthTimerRef.current) clearTimeout(widthTimerRef.current);
    widthTimerRef.current = setTimeout(() => setWidthAnim(false), 260);
    if (!expanded) {
      prevWidthRef.current = widthRef.current;
      setDrawerWidth(expandedW);
      setExpanded(true);
    } else {
      const restored = clampSearchDrawerWidth(prevWidthRef.current ?? SEARCH_DRAWER_DEFAULT_W);
      setDrawerWidth(restored);
      setExpanded(false);
    }
  };

  const startWidthResize = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startW = renderedWidthRef.current || widthRef.current;
    setResizing(true);
    setWidthAnim(false);
    setExpanded(false);

    const onMove = (ev: MouseEvent) => {
      const next = clampSearchDrawerWidth(startW + (startX - ev.clientX));
      setDrawerWidth(next);
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('blur', onUp);
      setResizing(false);
      saveSearchDrawerWidth(renderedWidthRef.current || widthRef.current);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('blur', onUp);
  };

  const toggleExpandedCard = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const visibleResults = results.slice(0, visibleLimit);
  const remaining = results.length - visibleResults.length;

  return (
    <>
      {resizing && (
        <div
          className="fc-widget-shield"
          style={{ cursor: 'ew-resize' }}
          aria-hidden="true"
        />
      )}
      <aside
        tabIndex={-1}
        className={`fc-drawer fc-search-drawer${resizing ? ' dragging' : ''}${widthAnim && !resizing ? ' width-anim' : ''}${closing ? ' closing' : ''}`}
        style={{ width: effectiveWidth, right: layout.searchRight }}
        role="dialog"
        aria-modal="false"
        aria-label="Procurar em cards"
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div
          className="fc-drawer-resizer"
          onMouseDown={startWidthResize}
          title="Arraste para ajustar a largura do painel"
          aria-hidden="true"
        />

        <div className="fc-drawer-head">
          <div className="fc-drawer-title">
            <ScanSearch size={14} className="web-ai-ico" />
            <b>Procurar em cards</b>
          </div>
          <span className="fc-sr-count num">
            {results.length} {results.length === 1 ? 'card' : 'cards'}
          </span>
        </div>

        <div className="fc-sr-controls">
          <div className="fc-sr-input-wrap">
            <Search size={14} className="fc-sr-input-ico" />
            <input
              ref={inputRef}
              className="field fc-sr-input"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar na frente, verso, observações ou tags…"
              aria-label="Buscar nos flashcards"
            />
            {query && (
              <button
                type="button"
                className="fc-sr-clear"
                onClick={() => {
                  setQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Limpar busca"
                title="Limpar busca"
              >
                <X size={13} />
              </button>
            )}
          </div>
          {subjectOptions.length > 2 && (
            <Select
              className="fc-sr-subj"
              value={subjectFilter}
              onChange={setSubjectFilter}
              ariaLabel="Filtrar por matéria"
              options={subjectOptions}
            />
          )}
        </div>

        <div className="fc-drawer-body fc-sr-body" style={colorVars} onCopy={handleFlashcardRichCopy}>
          {allCards.length === 0 ? (
            <div className="fc-sr-empty">
              <Layers size={20} />
              <p>Você ainda não tem flashcards criados.</p>
              <button
                type="button"
                className="btn primary"
                onClick={() => {
                  const front = query.trim();
                  onClose();
                  openFlashcardModal(front ? { front, aiSourceText: front } : undefined);
                }}
              >
                <Plus size={14} />Criar primeiro card
              </button>
            </div>
          ) : results.length === 0 ? (
            <div className="fc-sr-empty">
              <Search size={20} />
              <p>
                Nenhum card encontrado{query.trim() ? <> para <b>“{query.trim().slice(0, 60)}{query.trim().length > 60 ? '…' : ''}”</b></> : ''}.
              </p>
              <div className="fc-sr-empty-acts">
                {(query || subjectFilter !== 'all') && (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setQuery('');
                      setSubjectFilter('all');
                      inputRef.current?.focus();
                    }}
                  >
                    Limpar filtros
                  </button>
                )}
                {query.trim() && (
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => {
                      const front = query.trim();
                      onClose();
                      openFlashcardModal({
                        front,
                        aiSourceText: front,
                        subjectId: subjectFilter !== 'all' && subjectFilter !== '_none' ? subjectFilter : undefined,
                      });
                    }}
                  >
                    <Plus size={14} />Criar card com esse trecho
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="fc-sr-list">
              {visibleResults.map(({ group, subj, topic }) => {
                const card = group.primary;
                const isOpen = expandedKeys.has(group.key);
                const badge = stateBadge(group);
                const hasMoreContent = Boolean(
                  (group.kind === 'basic' && card.back) || card.extra || group.tags.length > 0 || card.source,
                );
                const frontHtml = group.kind === 'cloze'
                  ? renderAllClozesHtml(card.front)
                  : renderFlashcardHtml(card.front);
                const ids = group.cards.map((c) => c.id);

                return (
                  <article
                    key={group.key}
                    className={`fc-sr-item${group.allSuspended ? ' suspended' : ''}${isOpen ? ' open' : ''}`}
                  >
                    <div className="fc-sr-item-head">
                      <div className="fc-sr-item-meta">
                        {subj ? (
                          <span className="fc-sr-subj-pill">
                            <span className="fc-sr-dot" style={{ background: inkHex(subj.ink) }} />
                            <span>{subj.name}</span>
                          </span>
                        ) : (
                          <span className="fc-sr-subj-pill muted">Sem matéria</span>
                        )}
                        {(topic?.title || card.header) && (
                          <span className="fc-sr-topic" title={topic?.title || card.header}>
                            · {topic?.title || card.header}
                          </span>
                        )}
                      </div>
                      <div className="fc-sr-badges">
                        {group.kind === 'cloze' && (
                          <span className="fc-sr-badge cloze num">
                            {group.clozeIndices.length > 1
                              ? `c1–c${group.clozeIndices[group.clozeIndices.length - 1]}`
                              : `c${group.clozeIndices[0] || 1}`}
                          </span>
                        )}
                        {group.kind === 'occlusion' && (
                          <span className="fc-sr-badge cloze num">
                            {group.clozeIndices.length > 1
                              ? `Imagem · ${group.clozeIndices.length}`
                              : 'Imagem'}
                          </span>
                        )}
                        <span className={`fc-sr-badge ${badge.cls}`}>{badge.label}</span>
                      </div>
                    </div>

                    {group.kind === 'occlusion' && card.occlusion ? (
                      <div
                        className={`fc-sr-front fc-sr-occ${isOpen ? ' expanded' : ''}`}
                        onClick={() => {
                          if (!hasMoreContent) return;
                          if (window.getSelection()?.toString().trim()) return;
                          toggleExpandedCard(group.key);
                        }}
                        role={hasMoreContent ? 'button' : undefined}
                        tabIndex={hasMoreContent ? 0 : undefined}
                        onKeyDown={(e) => {
                          if (hasMoreContent && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            toggleExpandedCard(group.key);
                          }
                        }}
                      >
                        {frontHtml && (
                          <div className="fc-rich" dangerouslySetInnerHTML={{ __html: frontHtml }} />
                        )}
                        <ImageOcclusionView
                          occlusion={card.occlusion}
                          variant={isOpen ? 'browse' : 'thumb'}
                        />
                      </div>
                    ) : (
                      <div
                        className={`fc-rich fc-sr-front${isOpen ? ' expanded' : ''}`}
                        onClick={() => {
                          if (!hasMoreContent) return;
                          if (window.getSelection()?.toString().trim()) return;
                          toggleExpandedCard(group.key);
                        }}
                        role={hasMoreContent ? 'button' : undefined}
                        tabIndex={hasMoreContent ? 0 : undefined}
                        onKeyDown={(e) => {
                          if (hasMoreContent && (e.key === 'Enter' || e.key === ' ')) {
                            e.preventDefault();
                            toggleExpandedCard(group.key);
                          }
                        }}
                        dangerouslySetInnerHTML={{ __html: frontHtml }}
                      />
                    )}

                    {isOpen && (
                      <div className="fc-sr-detail">
                        {group.kind === 'basic' && card.back && (
                          <div className="fc-sr-sec">
                            <span className="fc-sr-sec-lbl">Verso</span>
                            <div
                              className="fc-rich fc-sr-back"
                              dangerouslySetInnerHTML={{ __html: renderFlashcardHtml(card.back) }}
                            />
                          </div>
                        )}
                        {card.extra && (
                          <div className="fc-sr-sec">
                            <span className="fc-sr-sec-lbl">Observações</span>
                            <div
                              className="fc-rich fc-sr-extra"
                              dangerouslySetInnerHTML={{ __html: renderFlashcardHtml(card.extra) }}
                            />
                          </div>
                        )}
                        {group.tags.length > 0 && (
                          <div className="fc-sr-tags">
                            {group.tags.slice(0, 6).map((t) => (
                              <span key={t} className="fc-sr-tag">{t}</span>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    <div className="fc-sr-item-foot">
                      {hasMoreContent ? (
                        <button
                          type="button"
                          className="fc-sr-toggle"
                          onClick={() => toggleExpandedCard(group.key)}
                        >
                          {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <span>{isOpen ? 'Recolher' : 'Ver verso e detalhes'}</span>
                        </button>
                      ) : (
                        <span />
                      )}

                      <div className="fc-sr-item-acts">
                        {card.source && (
                          <button
                            type="button"
                            className="icon-btn sm"
                            onClick={() => openCardSource(card.source!)}
                            title={`Abrir origem: ${card.source.title || 'Material'}`}
                            aria-label="Abrir material de origem"
                          >
                            <SourceIcon kind={card.source.kind} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="icon-btn sm"
                          onClick={() => {
                            const nextSuspended = !group.allSuspended;
                            setFlashcardsSuspendedBatch(ids, nextSuspended);
                            notify(nextSuspended ? 'Card suspenso.' : 'Card reativado.');
                          }}
                          title={group.allSuspended ? 'Reativar card' : 'Suspender card'}
                          aria-label={group.allSuspended ? 'Reativar card' : 'Suspender card'}
                        >
                          {group.allSuspended ? <PlayCircle size={14} /> : <PauseCircle size={14} />}
                        </button>
                        <button
                          type="button"
                          className="icon-btn sm"
                          onClick={() => openFlashcardModal({ editCard: card })}
                          title="Editar flashcard ao lado"
                          aria-label="Editar flashcard"
                        >
                          <Pencil size={14} />
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}

              {remaining > 0 && (
                <button
                  type="button"
                  className="btn fc-sr-more"
                  onClick={() => setVisibleLimit((n) => n + LOAD_MORE_RESULTS_STEP)}
                >
                  Mostrar mais ({remaining} restantes)
                </button>
              )}
            </div>
          )}
        </div>

        <div className="fc-drawer-foot">
          <button
            type="button"
            className="btn sm ghost fc-sr-explore-link"
            onClick={() => {
              const q = query.trim();
              onClose();
              openFlashcardsExplore(q);
            }}
            title="Abrir busca na página completa de Flashcards"
          >
            <ExternalLink size={13} />Abrir em Explorar
          </button>
          <div className="fc-drawer-foot-acts">
            <button
              type="button"
              className="icon-btn sm"
              onClick={toggleExpandWidth}
              aria-label={expanded ? 'Restaurar largura do painel' : 'Expandir largura do painel'}
              title={expanded ? 'Restaurar largura' : 'Expandir largura'}
            >
              {expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
            </button>
            <button type="button" className="btn sm ghost" onClick={onClose}>
              Fechar
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}

export function FlashcardSearchDrawerHost() {
  const req = useStore((s) => s.flashcardSearch);
  const close = useStore((s) => s.clearFlashcardSearch);

  const { rendered, closing } = useDelayedUnmount(req, 210);
  if (!rendered) return null;
  return <FlashcardSearchDrawer req={rendered} closing={closing} onClose={close} />;
}
