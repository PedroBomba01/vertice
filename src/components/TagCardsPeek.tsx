import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Pencil, Tag } from 'lucide-react';
import {
  groupFlashcardsForBrowse,
  renderAllClozesHtml,
  renderFlashcardHtml,
  type BrowseCardGroup,
} from '../lib/fsrs';
import { handleFlashcardRichCopy } from '../lib/flashcardCopy';
import type { Flashcard } from '../lib/types';
import { matchesTagPath } from './FlashcardFilterPopovers';
import { ImageOcclusionView } from './ImageOcclusion';
import { Collapse } from './ui';

const INITIAL_LIMIT = 20;
const LOAD_MORE_STEP = 20;

function isSameAsEditing(card: Flashcard, editing?: Flashcard): boolean {
  if (!editing) return false;
  if (card.id === editing.id) return true;
  if (editing.noteId && card.noteId && card.noteId === editing.noteId) return true;
  return false;
}

function stateBadge(group: BrowseCardGroup): { label: string; cls: string } {
  if (group.allSuspended) return { label: 'Suspenso', cls: 'suspended' };
  const states = group.cards.filter((c) => !c.suspended).map((c) => c.state);
  if (states.some((s) => s === 'learning' || s === 'relearning')) return { label: 'Aprendendo', cls: 'learning' };
  if (states.some((s) => s === 'review')) return { label: 'Revisão', cls: 'review' };
  return { label: 'Novo', cls: 'new' };
}

export function TagCardsPeek({
  tags,
  allCards,
  editingCard,
  onEditCard,
}: {
  tags: string[];
  allCards: Flashcard[];
  editingCard?: Flashcard;
  onEditCard: (card: Flashcard) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selectedTag, setSelectedTag] = useState<string>('');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(() => new Set());
  const [visibleLimit, setVisibleLimit] = useState(INITIAL_LIMIT);
  const rootRef = useRef<HTMLDivElement>(null);

  const activeTag = useMemo(() => {
    if (!tags.length) return '';
    const match = tags.find((t) => t.toLowerCase() === selectedTag.toLowerCase());
    return match || tags[0];
  }, [tags, selectedTag]);

  useEffect(() => {
    setVisibleLimit(INITIAL_LIMIT);
    setExpandedKeys(new Set());
  }, [activeTag, editingCard?.id]);

  // Grupos por tag (exclui o card em edição e seus irmãos de mesma nota)
  const groupsByTag = useMemo(() => {
    const map = new Map<string, BrowseCardGroup[]>();
    if (!tags.length) return map;

    const eligible = allCards.filter((c) => !isSameAsEditing(c, editingCard) && c.tags && c.tags.length > 0);
    for (const tag of tags) {
      const matched = eligible.filter((c) => matchesTagPath(c.tags || [], tag));
      const grouped = groupFlashcardsForBrowse(matched);
      grouped.sort((a, b) => (b.primary.createdAt || 0) - (a.primary.createdAt || 0));
      map.set(tag, grouped);
    }
    return map;
  }, [allCards, editingCard, tags]);

  if (!tags.length || !activeTag) return null;

  const groups = groupsByTag.get(activeTag) || [];
  const totalCount = groups.length;
  const visibleGroups = open ? groups.slice(0, visibleLimit) : [];
  const remaining = groups.length - visibleGroups.length;

  const toggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        requestAnimationFrame(() => {
          rootRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      }
      return next;
    });
  };

  const toggleExpandedCard = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const buttonLabel = open
    ? 'Ocultar cards desta tag'
    : editingCard
      ? 'Ver outros cards desta tag'
      : 'Ver cards desta tag';

  return (
    <div ref={rootRef} className={`fc-tag-peek${open ? ' open' : ''}`}>
      <button
        type="button"
        className="fc-tag-peek-toggle"
        onClick={toggleOpen}
        aria-expanded={open}
      >
        <span className="fc-tag-peek-toggle-left">
          <ChevronRight size={14} className={`fc-tag-peek-chev${open ? ' open' : ''}`} aria-hidden="true" />
          <Tag size={13} className="fc-tag-peek-ico" aria-hidden="true" />
          <span className="fc-tag-peek-lbl">{buttonLabel}</span>
        </span>
        <span className={`fc-tag-peek-count num${totalCount === 0 ? ' empty' : ''}`}>
          {totalCount}
        </span>
      </button>

      <Collapse open={open}>
        <div className="fc-tag-peek-panel" onCopy={handleFlashcardRichCopy}>
          {tags.length > 1 ? (
            <div className="fc-tag-peek-chips" role="tablist" aria-label="Filtrar por tag deste card">
              {tags.map((tag) => {
                const count = (groupsByTag.get(tag) || []).length;
                const isActive = tag === activeTag;
                return (
                  <button
                    key={tag}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`fc-tag-peek-chip${isActive ? ' on' : ''}`}
                    onClick={() => setSelectedTag(tag)}
                    title={tag}
                  >
                    <span className="fc-tag-peek-chip-name">{tag}</span>
                    <span className="fc-tag-peek-chip-num num">{count}</span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="fc-tag-peek-path" title={activeTag}>
              <Tag size={11} aria-hidden="true" />
              <span>{activeTag}</span>
            </div>
          )}

          {totalCount === 0 ? (
            <p className="fc-tag-peek-empty">
              {editingCard
                ? 'Nenhum outro card encontrado com esta tag.'
                : 'Ainda não há nenhum card com esta tag.'}
            </p>
          ) : (
            <div className="fc-tag-peek-list">
              {visibleGroups.map((group) => {
                const card = group.primary;
                const isOpen = expandedKeys.has(group.key);
                const badge = stateBadge(group);
                const hasMoreContent = Boolean(
                  (group.kind === 'basic' && card.back) || card.extra || group.tags.length > 1,
                );
                const frontHtml =
                  group.kind === 'cloze'
                    ? renderAllClozesHtml(card.front)
                    : renderFlashcardHtml(card.front);

                return (
                  <article
                    key={group.key}
                    className={`fc-sr-item fc-tag-peek-card${group.allSuspended ? ' suspended' : ''}${isOpen ? ' open' : ''}`}
                  >
                    <div className="fc-sr-item-head">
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
                      <button
                        type="button"
                        className="icon-btn sm"
                        onClick={() => onEditCard(card)}
                        title="Abrir este card para edição"
                        aria-label="Editar este card"
                      >
                        <Pencil size={13} />
                      </button>
                    </div>

                    {group.kind === 'occlusion' && card.occlusion ? (
                      <div
                        className={`fc-sr-front fc-sr-occ${isOpen ? ' expanded' : ''}`}
                        onClick={() => {
                          if (window.getSelection()?.toString().trim()) return;
                          toggleExpandedCard(group.key);
                        }}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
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
                          if (window.getSelection()?.toString().trim()) return;
                          toggleExpandedCard(group.key);
                        }}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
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

                    {hasMoreContent && (
                      <div className="fc-sr-item-foot">
                        <button
                          type="button"
                          className="fc-sr-toggle"
                          onClick={() => toggleExpandedCard(group.key)}
                        >
                          {isOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                          <span>{isOpen ? 'Recolher' : 'Ver verso e detalhes'}</span>
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}

              {remaining > 0 && (
                <button
                  type="button"
                  className="btn fc-sr-more"
                  onClick={() => setVisibleLimit((n) => n + LOAD_MORE_STEP)}
                >
                  Mostrar mais ({remaining} restantes)
                </button>
              )}
            </div>
          )}
        </div>
      </Collapse>
    </div>
  );
}
