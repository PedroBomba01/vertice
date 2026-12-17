import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Pencil, Search, Trash2, X } from 'lucide-react';
import { normalizeTagPath } from '../lib/fsrs';

export { normalizeTagPath };

export interface FilterSelectOption {
  value: string;
  label: string;
  depth?: number;
  dotColor?: string;
  count?: number;
}

export interface TagTreeNode {
  segment: string;
  fullPath: string;
  count: number;
  children: TagTreeNode[];
}

export function matchesTagPath(cardTags: string[], selectedPath: string): boolean {
  if (selectedPath === 'all') return true;
  const target = normalizeTagPath(selectedPath);
  if (!target) return true;
  const targetLower = target.toLowerCase();
  const prefixLower = `${targetLower}::`;
  for (let i = 0; i < cardTags.length; i++) {
    const normLower = normalizeTagPath(cardTags[i]).toLowerCase();
    if (normLower === targetLower || normLower.startsWith(prefixLower)) return true;
  }
  return false;
}

interface MutableTagNode {
  segment: string;
  fullPath: string;
  count: number;
  childrenMap: Map<string, MutableTagNode>;
}

function finalizeTagNodes(map: Map<string, MutableTagNode>): TagTreeNode[] {
  const out: TagTreeNode[] = [];
  for (const node of map.values()) {
    out.push({
      segment: node.segment,
      fullPath: node.fullPath,
      count: node.count,
      children: finalizeTagNodes(node.childrenMap),
    });
  }
  out.sort((a, b) =>
    a.segment.localeCompare(b.segment, 'pt-BR', { sensitivity: 'base', numeric: true }),
  );
  return out;
}

/**
 * Constrói uma árvore hierárquica de tags separadas por `::` (padrão Anki).
 * Cada nó conta quantos cards (grupos) possuem aquela tag ou qualquer subtag dela.
 */
export function buildTagTree(groups: readonly { tags: string[] }[]): TagTreeNode[] {
  const rootMap = new Map<string, MutableTagNode>();
  const allNodes = new Map<string, MutableTagNode>();

  for (let i = 0; i < groups.length; i++) {
    const tags = groups[i].tags;
    if (!tags || tags.length === 0) continue;

    const seenInGroup = new Set<string>();
    for (let j = 0; j < tags.length; j++) {
      const parts = tags[j]
        .split('::')
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length === 0) continue;

      let parentMap = rootMap;
      let displayPath = '';
      let pathKey = '';
      for (let k = 0; k < parts.length; k++) {
        const seg = parts[k];
        const segKey = seg.toLowerCase();
        pathKey = k === 0 ? segKey : `${pathKey}::${segKey}`;
        let node = parentMap.get(segKey);
        if (!node) {
          displayPath = k === 0 ? seg : `${displayPath}::${seg}`;
          node = {
            segment: seg,
            fullPath: displayPath,
            count: 0,
            childrenMap: new Map(),
          };
          parentMap.set(segKey, node);
          allNodes.set(pathKey, node);
        } else {
          displayPath = node.fullPath;
        }
        seenInGroup.add(pathKey);
        parentMap = node.childrenMap;
      }
    }

    for (const key of seenInGroup) {
      const node = allNodes.get(key);
      if (node) node.count += 1;
    }
  }

  return finalizeTagNodes(rootMap);
}

function filterTagTreeNodes(nodes: TagTreeNode[], q: string): TagTreeNode[] {
  const out: TagTreeNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const selfMatches =
      node.segment.toLowerCase().includes(q) || node.fullPath.toLowerCase().includes(q);
    const matchedChildren = filterTagTreeNodes(node.children, q);
    if (selfMatches || matchedChildren.length > 0) {
      out.push({
        ...node,
        children: selfMatches && matchedChildren.length === 0 ? node.children : matchedChildren,
      });
    }
  }
  return out;
}

function ancestorPaths(fullPath: string): string[] {
  const parts = fullPath.split('::').filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    out.push(parts.slice(0, i).join('::'));
  }
  return out;
}

export function FilterSelectPopover({
  open,
  onOpenChange,
  value,
  onChange,
  options,
  defaultValue = 'all',
  searchable = false,
  searchPlaceholder = 'Filtrar…',
  align = 'left',
  ariaLabel,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  value: string;
  onChange: (next: string) => void;
  options: FilterSelectOption[];
  defaultValue?: string;
  searchable?: boolean;
  searchPlaceholder?: string;
  align?: 'left' | 'right';
  ariaLabel: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!open) {
      setSearch('');
      return;
    }
    const onPointer = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onOpenChange(false);
      }
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    if (searchable && options.length > 8) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onOpenChange, searchable, options.length]);

  const selected = useMemo(
    () => options.find((o) => o.value === value) ?? options[0],
    [options, value],
  );
  const isFiltered = value !== defaultValue;

  const visibleOptions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => o.value === defaultValue || o.label.toLowerCase().includes(q));
  }, [options, search, defaultValue]);

  const showSearch = searchable && options.length > 8;

  return (
    <div className="fc-filter-pop-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`fc-filter-trigger${open ? ' open' : ''}${isFiltered ? ' active' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={selected?.label}
        onClick={() => onOpenChange(!open)}
      >
        {selected?.dotColor && (
          <span
            className="fc-filter-dot"
            style={{ background: selected.dotColor }}
            aria-hidden="true"
          />
        )}
        <span className="fc-filter-trigger-lbl">{selected?.label}</span>
        <ChevronDown size={14} className="fc-filter-chev" aria-hidden="true" />
      </button>

      {open && (
        <div
          className={`fc-filter-menu${align === 'right' ? ' right' : ''}`}
          role="listbox"
          aria-label={ariaLabel}
        >
          {showSearch && (
            <div className="fc-filter-menu-search">
              <Search size={13} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
              />
              {search && (
                <button
                  type="button"
                  className="fc-filter-menu-clear"
                  onClick={() => setSearch('')}
                  aria-label="Limpar busca"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}
          <div className="fc-filter-menu-list">
            {visibleOptions.length === 0 ? (
              <div className="fc-filter-menu-empty">Nenhuma opção encontrada</div>
            ) : (
              visibleOptions.map((opt) => {
                const isSelected = opt.value === value;
                const depth = opt.depth ?? 0;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`fc-filter-opt${isSelected ? ' active' : ''}`}
                    style={depth > 0 ? { paddingLeft: 10 + Math.min(depth, 5) * 14 } : undefined}
                    onClick={() => {
                      onChange(opt.value);
                      onOpenChange(false);
                    }}
                  >
                    {depth > 0 && <span className="fc-filter-opt-branch" aria-hidden="true" />}
                    {opt.dotColor && (
                      <span
                        className="fc-filter-dot"
                        style={{ background: opt.dotColor }}
                        aria-hidden="true"
                      />
                    )}
                    <span className="fc-filter-opt-lbl" title={opt.label}>
                      {opt.label}
                    </span>
                    {opt.count !== undefined && (
                      <span className="fc-filter-opt-count num">{opt.count}</span>
                    )}
                    {isSelected && <Check size={13} className="fc-filter-opt-check" aria-hidden="true" />}
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function TagTreePopover({
  open,
  onOpenChange,
  value,
  onChange,
  tree,
  totalCount,
  onRenameTag,
  onDeleteTag,
}: {
  open: boolean;
  onOpenChange: (next: boolean) => void;
  value: string;
  onChange: (next: string) => void;
  tree: TagTreeNode[];
  totalCount: number;
  onRenameTag?: (node: TagTreeNode) => void;
  onDeleteTag?: (node: TagTreeNode) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());

  const hasNested = useMemo(() => tree.some((n) => n.children.length > 0), [tree]);
  const showSearch = hasNested || tree.length > 6;

  useEffect(() => {
    if (!open) {
      setSearch('');
      return;
    }
    if (value !== 'all') {
      const ancestors = ancestorPaths(value);
      if (ancestors.length > 0) {
        setExpanded((prev) => {
          const next = new Set(prev);
          for (const a of ancestors) next.add(a);
          return next;
        });
      }
    }
    const onPointer = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onOpenChange(false);
      }
    };
    window.addEventListener('mousedown', onPointer);
    window.addEventListener('keydown', onKey);
    if (showSearch) {
      requestAnimationFrame(() => searchRef.current?.focus());
    }
    return () => {
      window.removeEventListener('mousedown', onPointer);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, value, onOpenChange, showSearch]);

  const query = search.trim().toLowerCase();
  const visibleTree = useMemo(
    () => (query ? filterTagTreeNodes(tree, query) : tree),
    [tree, query],
  );

  const toggleBranch = (fullPath: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(fullPath)) next.delete(fullPath);
      else next.add(fullPath);
      return next;
    });
  };

  const isFiltered = value !== 'all';
  const triggerText = isFiltered
    ? `#${value.split('::').join(' › ')}`
    : 'Todas as tags';

  const renderNodes = (nodes: TagTreeNode[], depth: number) =>
    nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = Boolean(query) || expanded.has(node.fullPath);
      const valueLower = value.toLowerCase();
      const nodeLower = node.fullPath.toLowerCase();
      const isSelected = isFiltered && valueLower === nodeLower;
      const isAncestorOfSelected =
        isFiltered && !isSelected && valueLower.startsWith(`${nodeLower}::`);

      return (
        <div key={node.fullPath} className="fc-tag-tree-branch">
          <div
            className={`fc-tag-tree-row${isSelected ? ' active' : ''}${isAncestorOfSelected ? ' ancestor' : ''}`}
            style={{ paddingLeft: 6 + Math.min(depth, 6) * 14 }}
          >
            {hasChildren ? (
              <button
                type="button"
                className={`fc-tag-tree-exp${isExpanded ? ' open' : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleBranch(node.fullPath);
                }}
                title={isExpanded ? `Recolher ${node.segment}` : `Expandir ${node.segment}`}
                aria-label={isExpanded ? `Recolher ${node.segment}` : `Expandir ${node.segment}`}
                aria-expanded={isExpanded}
              >
                <ChevronRight size={13} />
              </button>
            ) : (
              <span className="fc-tag-tree-spacer" aria-hidden="true" />
            )}
            <button
              type="button"
              className="fc-tag-tree-btn"
              title={`#${node.fullPath}`}
              onClick={() => {
                onChange(node.fullPath);
                onOpenChange(false);
              }}
            >
              <span className="fc-tag-tree-lbl">
                {depth === 0 && <span className="fc-tag-hash">#</span>}
                {node.segment}
              </span>
              <span className="fc-filter-opt-count num">{node.count}</span>
              {isSelected && <Check size={13} className="fc-filter-opt-check" aria-hidden="true" />}
            </button>
            {(onRenameTag || onDeleteTag) && (
              <span className="fc-tag-tree-actions">
                {onRenameTag && (
                  <button
                    type="button"
                    className="fc-tag-tree-act"
                    title={`Renomear tag #${node.fullPath}`}
                    aria-label={`Renomear tag ${node.fullPath}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenChange(false);
                      onRenameTag(node);
                    }}
                  >
                    <Pencil size={12} />
                  </button>
                )}
                {onDeleteTag && (
                  <button
                    type="button"
                    className="fc-tag-tree-act danger"
                    title={`Excluir tag #${node.fullPath}`}
                    aria-label={`Excluir tag ${node.fullPath}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpenChange(false);
                      onDeleteTag(node);
                    }}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </span>
            )}
          </div>
          {hasChildren && isExpanded && (
            <div className="fc-tag-tree-children">
              {renderNodes(node.children, depth + 1)}
            </div>
          )}
        </div>
      );
    });

  return (
    <div className="fc-filter-pop-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`fc-filter-trigger fc-filter-trigger-tag${open ? ' open' : ''}${isFiltered ? ' active' : ''}`}
        aria-haspopup="tree"
        aria-expanded={open}
        aria-label="Filtrar por tag"
        title={isFiltered ? `#${value}` : 'Todas as tags'}
        onClick={() => onOpenChange(!open)}
      >
        <span className="fc-filter-trigger-lbl">{triggerText}</span>
        <ChevronDown size={14} className="fc-filter-chev" aria-hidden="true" />
      </button>

      {open && (
        <div className="fc-filter-menu fc-tag-menu right" role="tree" aria-label="Filtrar por tag">
          {showSearch && (
            <div className="fc-filter-menu-search">
              <Search size={13} aria-hidden="true" />
              <input
                ref={searchRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar tag…"
              />
              {search && (
                <button
                  type="button"
                  className="fc-filter-menu-clear"
                  onClick={() => setSearch('')}
                  aria-label="Limpar busca"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          )}
          <div className="fc-filter-menu-list">
            {!query && (
              <>
                <button
                  type="button"
                  className={`fc-filter-opt${value === 'all' ? ' active' : ''}`}
                  onClick={() => {
                    onChange('all');
                    onOpenChange(false);
                  }}
                >
                  <span className="fc-filter-opt-lbl">Todas as tags</span>
                  <span className="fc-filter-opt-count num">{totalCount}</span>
                  {value === 'all' && <Check size={13} className="fc-filter-opt-check" aria-hidden="true" />}
                </button>
                <div className="fc-deck-menu-sep" />
              </>
            )}
            {visibleTree.length === 0 ? (
              <div className="fc-filter-menu-empty">Nenhuma tag encontrada</div>
            ) : (
              renderNodes(visibleTree, 0)
            )}
          </div>
        </div>
      )}
    </div>
  );
}
