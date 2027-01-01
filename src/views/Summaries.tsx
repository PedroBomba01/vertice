import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpAZ,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Columns2,
  Copy,
  Crop,
  Download,
  Eraser,
  ExternalLink,
  FileText,
  FolderArchive,
  FolderOpen,
  GripVertical,
  Highlighter,
  ImagePlus,
  Layers,
  ListChecks,
  Maximize2,
  Minus,
  MoreHorizontal,
  MousePointer2,
  NotebookText,
  Pencil,
  Plus,
  Redo2,
  RotateCcw,
  ScanSearch,
  Search,
  Sparkles,
  Trash2,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge, type SummaryAssetFile, type SummaryImportResult } from '../lib/bridge';
import { useWeb, normalizeUrl } from '../lib/web';
import { openAiWidget, startSnipToAi } from '../lib/aiWidget';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { flashcardImageHtml } from '../lib/fsrs';
import { imageElementToDataUrl, startScreenSnip } from '../lib/snip';
import { HL_COLORS } from '../lib/pdf';
import type { Subject, Summary, SummaryHighlight, SummarySource, SummaryStatus, Topic } from '../lib/types';
import {
  SUMMARY_SOURCES,
  blocksToMarkdown,
  buildSummaryExportMarkdown,
  buildTocFromBlocks,
  defaultStatusForSource,
  detectHiddenQuestionAnswers,
  extractSelectionHighlight,
  matchFrontmatterToEdital,
  parseMarkdownBlocks,
  parseSummaryFrontmatter,
  renderSummaryMarkdown,
  slugifyFileName,
  summarySourceLabel,
  type SummaryBlock,
  type TocHeading,
} from '../lib/summary';
import SummaryBlockEditor, { type SummaryTool } from '../components/SummaryBlocks';
import { Collapse, Empty, Mark, Modal, Select, inkVar, useMenu, type MenuItem } from '../components/ui';
import { ask } from '../lib/confirm';
import { googleSearchUrl, inkHex, uid } from '../lib/util';
import { shouldIgnoreViewShortcut } from '../lib/uiGuards';
import { resolveSummaryStudyContext } from '../lib/studyDetect';
import { getBindingLabel, matchesKeybinding } from '../lib/keybindings';
import { useIsMobile } from '../lib/useIsMobile';

const FONT_STORAGE_KEY = 'vertice-summary-font';
const MIN_FONT = 13;
const MAX_FONT = 21;
const DEFAULT_FONT = 15;

function readSavedFont(): number {
  try {
    const v = Number(localStorage.getItem(FONT_STORAGE_KEY));
    if (Number.isFinite(v) && v >= MIN_FONT && v <= MAX_FONT) return v;
  } catch {}
  return DEFAULT_FONT;
}

function insertImageMarkdown(current: string, assets: SummaryAssetFile[]): string {
  const snippet = assets
    .map((a) => {
      const base = a.relPath.split('/').pop()?.replace(/\.[^.]+$/, '') || 'imagem';
      return `![${base}](${a.relPath})`;
    })
    .join('\n\n');
  if (!current.trim()) return snippet;
  return `${current.trimEnd()}\n\n${snippet}\n`;
}

const GENERIC_MD_NAMES = new Set(['resumo', 'index', 'readme', 'texto', 'conteudo', 'nota', 'notas']);

function fallbackSummaryTitle(fileName: string, folderName?: string): string {
  const base = fileName.replace(/\.(md|zip)$/i, '').trim();
  if (folderName && (!base || GENERIC_MD_NAMES.has(base.toLowerCase()))) {
    return folderName.replace(/[-_]+/g, ' ').trim();
  }
  return base || folderName || 'Resumo importado';
}

interface BatchImportEntry {
  id: string;
  title: string;
  folderName?: string;
  assetsCount: number;
  subjectId?: string;
  topicIds: string[];
  unmatchedSubject?: string;
  unmatchedTopics: string[];
}

interface BatchImportReport {
  sourceName: string;
  entries: BatchImportEntry[];
}

export default function Summaries({ tabsNode, embedded = false }: { tabsNode?: ReactNode; embedded?: boolean } = {}) {
  const summaries = useStore((s) => s.data.summaries) || [];
  const subjects = useStore((s) => s.data.subjects);
  const summaryOpen = useStore((s) => s.summaryOpen);
  const summaryDraft = useStore((s) => s.summaryDraft);
  const returnTopic = useStore((s) => s.returnTopic);
  const { openSummary, openWebSummary, clearSummaryDraft, addSummary, updateSummary, removeSummary, moveSummary, sortSummariesAlphabetically, returnToTopic, openLibrary, go, notify } = useStore.getState();

  const [query, setQuery] = useState('');
  const [filterSubject, setFilterSubject] = useState<string>('all');
  const [filterSource, setFilterSource] = useState<'all' | SummarySource>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | SummaryStatus>('all');
  const [dragRowId, setDragRowId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; after: boolean } | null>(null);
  const [createModal, setCreateModal] = useState<null | {
    subjectId?: string;
    topicIds?: string[];
    imported?: SummaryImportResult;
  }>(null);
  const [batchReport, setBatchReport] = useState<BatchImportReport | null>(null);
  const [importingBatch, setImportingBatch] = useState(false);
  const importMenu = useMenu();
  const rowMenu = useMenu();

  // Abre o modal automaticamente quando acionado pela tela Matérias ("Adicionar resumo")
  useEffect(() => {
    if (!summaryDraft) return;
    setCreateModal({
      subjectId: summaryDraft.subjectId,
      topicIds: summaryDraft.topicIds,
    });
    clearSummaryDraft();
  }, [summaryDraft, clearSummaryDraft]);

  const activeSummary = useMemo(
    () => (summaryOpen ? summaries.find((s) => s.id === summaryOpen) ?? null : null),
    [summaries, summaryOpen],
  );

  // Se o resumo aberto não existir mais, volta para a lista
  useEffect(() => {
    if (summaryOpen && !activeSummary) openSummary(null);
  }, [summaryOpen, activeSummary, openSummary]);

  useEffect(() => {
    const activeSid = resolveSummaryStudyContext(activeSummary, subjects).subjectId;
    const filterSid = filterSubject !== 'all' && filterSubject !== '__none__' ? filterSubject : undefined;
    const id = activeSid || filterSid;
    if (id) useStore.getState().reportStudySubject(id);
  }, [activeSummary, filterSubject, subjects]);

  const subjectMap = useMemo(() => {
    const m = new Map<string, Subject>();
    for (const s of subjects) m.set(s.id, s);
    return m;
  }, [subjects]);

  const counts = useMemo(() => {
    let pending = 0;
    let verified = 0;
    for (const s of summaries) {
      if (s.status === 'conferido') verified++;
      else pending++;
    }
    return { total: summaries.length, pending, verified };
  }, [summaries]);

  const compareSummaryOrder = (a: Summary, b: Summary) => {
    const ao = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
    const bo = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base', numeric: true });
  };

  // Posição real (1, 2, 3…) e vizinhos de cada resumo dentro de sua matéria (mesmo quando filtrado)
  const groupOrderMeta = useMemo(() => {
    const bySubj = new Map<string, Summary[]>();
    for (const s of summaries) {
      const key = s.subjectId && subjectMap.has(s.subjectId) ? s.subjectId : '__none__';
      const list = bySubj.get(key) || [];
      list.push(s);
      bySubj.set(key, list);
    }
    const numberById = new Map<string, number>();
    const prevIdById = new Map<string, string | null>();
    const nextIdById = new Map<string, string | null>();
    const groupKeyById = new Map<string, string>();
    for (const [k, list] of bySubj) {
      list.sort(compareSummaryOrder);
      list.forEach((s, idx) => {
        numberById.set(s.id, idx + 1);
        prevIdById.set(s.id, idx > 0 ? list[idx - 1].id : null);
        nextIdById.set(s.id, idx < list.length - 1 ? list[idx + 1].id : null);
        groupKeyById.set(s.id, k);
      });
    }
    return { numberById, prevIdById, nextIdById, groupKeyById };
  }, [summaries, subjectMap]);

  // Ordenação personalizada (com fallback alfabético)
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return summaries
      .filter((s) => (filterSubject === 'all' ? true : filterSubject === '__none__' ? !s.subjectId : s.subjectId === filterSubject))
      .filter((s) => (filterSource === 'all' ? true : s.source === filterSource))
      .filter((s) => (filterStatus === 'all' ? true : s.status === filterStatus))
      .filter((s) => {
        if (!q) return true;
        if (s.title.toLowerCase().includes(q)) return true;
        if (s.content.toLowerCase().includes(q)) return true;
        const subj = s.subjectId ? subjectMap.get(s.subjectId) : undefined;
        if (subj?.name.toLowerCase().includes(q)) return true;
        if (subj) {
          for (const tid of s.topicIds) {
            const tp = subj.topics.find((t) => t.id === tid);
            if (tp?.title.toLowerCase().includes(q)) return true;
          }
        }
        return false;
      })
      .sort(compareSummaryOrder);
  }, [summaries, query, filterSubject, filterSource, filterStatus, subjectMap]);

  const groups = useMemo(() => {
    const bySubj = new Map<string, Summary[]>();
    for (const s of filtered) {
      const key = s.subjectId && subjectMap.has(s.subjectId) ? s.subjectId : '__none__';
      const list = bySubj.get(key) || [];
      list.push(s);
      bySubj.set(key, list);
    }
    const ordered: { subject?: Subject; key: string; items: Summary[] }[] = [];
    for (const subj of subjects) {
      const items = bySubj.get(subj.id);
      if (items?.length) ordered.push({ subject: subj, key: subj.id, items });
    }
    const orphan = bySubj.get('__none__');
    if (orphan?.length) ordered.push({ key: '__none__', items: orphan });
    return ordered;
  }, [filtered, subjects, subjectMap]);

  const handleImport = async (kind: 'file' | 'folder') => {
    const res = await bridge.summaryPickImport(kind);
    if (!res) return;
    if ('error' in res) {
      notify(res.error);
      return;
    }
    setCreateModal({ imported: res });
  };

  const handleBatchImport = async (kind: 'zip' | 'folder') => {
    if (importingBatch) return;
    setImportingBatch(true);
    try {
      const res = await bridge.summaryPickImportBatch(kind);
      if (!res) return;
      if ('error' in res) {
        notify(res.error);
        return;
      }
      if (!res.items.length) {
        notify('Nenhum resumo encontrado para importar.');
        return;
      }
      const entries: BatchImportEntry[] = [];
      for (const item of res.items) {
        const parsed = parseSummaryFrontmatter(item.markdown);
        const matched = matchFrontmatterToEdital(parsed, subjects);
        const id = uid();
        const title = parsed.title?.trim() || fallbackSummaryTitle(item.fileName, item.folderName);
        const source: SummarySource = parsed.source || 'claude';

        if (item.assets.length > 0) {
          await bridge.summarySaveAssets(id, item.assets);
        }

        addSummary(
          {
            title,
            subjectId: matched.subjectId,
            topicIds: matched.subjectId ? matched.topicIds : [],
            source,
            sourceLabel: parsed.sourceLabel,
            content: parsed.body.trim(),
            status: defaultStatusForSource(source),
          },
          id,
        );

        entries.push({
          id,
          title,
          folderName: item.folderName,
          assetsCount: item.assets.length,
          subjectId: matched.subjectId,
          topicIds: matched.subjectId ? matched.topicIds : [],
          unmatchedSubject: matched.unmatchedSubject,
          unmatchedTopics: matched.unmatchedTopics,
        });
      }

      setBatchReport({ sourceName: res.sourceName, entries });
      notify(`${entries.length} ${entries.length === 1 ? 'resumo importado' : 'resumos importados'}.`);
    } finally {
      setImportingBatch(false);
    }
  };

  const openImportMenu = (e: React.MouseEvent) => {
    importMenu.open(e, [
      { label: 'Um resumo (.md ou .zip)…', icon: <FileText />, onClick: () => handleImport('file') },
      { label: 'Uma pasta com imagens…', icon: <FolderOpen />, onClick: () => handleImport('folder') },
      'sep',
      { label: 'Vários de um arquivo .zip…', icon: <FolderArchive />, onClick: () => handleBatchImport('zip') },
      { label: 'Vários de uma pasta com subpastas…', icon: <FolderOpen />, onClick: () => handleBatchImport('folder') },
    ]);
  };

  const handleRowContextMenu = (e: React.MouseEvent, item: Summary) => {
    e.preventDefault();
    const prevId = groupOrderMeta.prevIdById.get(item.id);
    const nextId = groupOrderMeta.nextIdById.get(item.id);
    const gKey = groupOrderMeta.groupKeyById.get(item.id);
    const menuItems: (MenuItem | 'sep')[] = [
      { label: 'Abrir resumo', icon: <NotebookText />, onClick: () => openSummary(item.id) },
      { label: 'Abrir ao lado do navegador', icon: <Columns2 />, onClick: () => { openWebSummary(item.id); go('web'); } },
    ];
    if (prevId || nextId) {
      menuItems.push('sep');
      if (prevId) {
        menuItems.push({ label: 'Mover para cima', icon: <ArrowUp />, onClick: () => moveSummary(item.id, prevId, false) });
      }
      if (nextId) {
        menuItems.push({ label: 'Mover para baixo', icon: <ArrowDown />, onClick: () => moveSummary(item.id, nextId, true) });
      }
      menuItems.push({
        label: 'Ordenar matéria de A a Z',
        icon: <ArrowUpAZ />,
        onClick: () => {
          sortSummariesAlphabetically(gKey === '__none__' ? '' : gKey);
          notify('Resumos ordenados em ordem alfabética.');
        },
      });
    }
    menuItems.push(
      'sep',
      {
        label: 'Mover para a lixeira',
        icon: <Trash2 />,
        danger: true,
        onClick: async () => {
          const confirmed = await ask(`Mover “${item.title}” para a lixeira?`, {
            text: 'O resumo e as imagens vinculadas ficarão guardados na aba Lixeira da Biblioteca caso queira recuperá-lo depois.',
            action: 'Mover para a lixeira',
            danger: true,
          });
          if (!confirmed) return;
          removeSummary(item.id);
          notify('Resumo enviado para a lixeira.');
        },
      },
    );
    rowMenu.open(e, menuItems);
  };

  const returnTopicTitle = useMemo(() => {
    if (!returnTopic) return null;
    const s = subjects.find((x) => x.id === returnTopic.subjectId);
    const t = s?.topics.find((x) => x.id === returnTopic.topicId);
    return t ? t.title : s?.name || null;
  }, [returnTopic, subjects]);

  if (activeSummary) {
    return (
      <div className="page sum-page-reader">
        <SummaryReader
          key={activeSummary.id}
          summary={activeSummary}
          subject={activeSummary.subjectId ? subjectMap.get(activeSummary.subjectId) : undefined}
          subjects={subjects}
          backLabel={returnTopicTitle || 'Resumos'}
          onBack={() => {
            if (returnTopic) returnToTopic();
            else openLibrary('resumos');
          }}
        />
        {createModal && (
          <CreateSummaryModal
            subjects={subjects}
            initialSubjectId={createModal.subjectId}
            initialTopicIds={createModal.topicIds}
            imported={createModal.imported}
            onClose={() => setCreateModal(null)}
          />
        )}
      </div>
    );
  }

  return (
    <div className={embedded ? 'lib-embedded' : 'page'}>
      {embedded ? (
        <div className="q-emb-bar">
          <div className="q-emb-meta num">
            <span><b>{counts.total}</b> {counts.total === 1 ? 'resumo' : 'resumos'}</span>
            {counts.total > 0 && (
              <>
                <span className="sep">·</span>
                <span>{counts.pending > 0 ? `${counts.pending} a conferir` : 'tudo conferido'}</span>
              </>
            )}
          </div>
          <div className="actions">
            <button className="btn sm" onClick={openImportMenu} disabled={importingBatch}>
              <Upload />{importingBatch ? 'Importando…' : 'Importar arquivos'}
            </button>
            <button className="btn sm primary" onClick={() => setCreateModal({})}>
              <Plus />Colar resumo
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="page-head">
            <div>
              <h1>{tabsNode ? 'Materiais' : 'Resumos'}</h1>
              <p>
                {counts.total === 0
                  ? 'Guarde resumos de IA e anotações ligados ao seu edital.'
                  : `${counts.total} ${counts.total === 1 ? 'resumo' : 'resumos'}${counts.pending > 0 ? ` · ${counts.pending} a conferir` : ' · tudo conferido'}.`}
              </p>
            </div>
            <div className="actions">
              <button className="btn" onClick={() => openLibrary('marcacoes')}>
                <Highlighter />Marcações
              </button>
              <button className="btn" onClick={openImportMenu} disabled={importingBatch}>
                <Upload />{importingBatch ? 'Importando…' : 'Importar arquivos'}
              </button>
              <button className="btn primary" onClick={() => setCreateModal({})}>
                <Plus />Colar resumo
              </button>
            </div>
          </div>
          {tabsNode}
        </>
      )}

      {summaries.length === 0 ? (
        <Empty
          icon={<NotebookText size={20} />}
          title="Guarde seus resumos para o estudo reverso"
          text="Cole resumos feitos pelo Claude, ChatGPT, Gemini ou escritos por você, ligados às matérias e tópicos do edital para revisar rápido depois das questões."
        >
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn" onClick={() => setCreateModal({})}>
              <Plus />Colar resumo
            </button>
            <button className="btn" onClick={openImportMenu} disabled={importingBatch}>
              <Upload />{importingBatch ? 'Importando…' : 'Importar arquivos'}
            </button>
          </div>
        </Empty>
      ) : (
        <>
          <div className="sum-filters">
            <div className="sum-search">
              <Search size={15} />
              <input
                className="field"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar no título, conteúdo ou tópico…"
                aria-label="Buscar resumos"
              />
              {query && (
                <button className="icon-btn sm sum-search-clear" onClick={() => setQuery('')} aria-label="Limpar busca">
                  <X />
                </button>
              )}
            </div>

            <Select
              className="sum-filter-select"
              value={filterSubject}
              onChange={setFilterSubject}
              ariaLabel="Filtrar por matéria"
              options={[
                { value: 'all', label: 'Todas as matérias' },
                ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                ...(summaries.some((s) => !s.subjectId || !subjectMap.has(s.subjectId))
                  ? [{ value: '__none__', label: 'Sem matéria' }]
                  : []),
              ]}
            />

            <Select
              className="sum-filter-select"
              value={filterSource}
              onChange={(val) => setFilterSource(val as 'all' | SummarySource)}
              ariaLabel="Filtrar por fonte"
              options={[
                { value: 'all', label: 'Todas as fontes' },
                ...SUMMARY_SOURCES.map((src) => ({ value: src.id, label: src.label })),
              ]}
            />

            <div className="seg" role="group" aria-label="Filtrar por status">
              <button aria-pressed={filterStatus === 'all'} onClick={() => setFilterStatus('all')}>
                Todos<span className="count">{counts.total}</span>
              </button>
              <button aria-pressed={filterStatus === 'a-conferir'} onClick={() => setFilterStatus('a-conferir')}>
                A conferir<span className="count">{counts.pending}</span>
              </button>
              <button aria-pressed={filterStatus === 'conferido'} onClick={() => setFilterStatus('conferido')}>
                Conferido<span className="count">{counts.verified}</span>
              </button>
            </div>
          </div>

          {groups.length === 0 ? (
            <div className="sum-no-results">
              <p className="muted">Nenhum resumo encontrado com esses filtros.</p>
              <button
                className="btn ghost"
                onClick={() => {
                  setQuery('');
                  setFilterSubject('all');
                  setFilterSource('all');
                  setFilterStatus('all');
                }}
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            <div className="sum-groups">
              {groups.map(({ subject, key, items }) => (
                <section key={key} className="sum-group" style={subject ? inkVar(subject.ink) : undefined}>
                  <div className="sum-group-head">
                    {subject ? (
                      <Mark ink={subject.ink} progress={1}>{subject.name}</Mark>
                    ) : (
                      <span className="sum-group-orphan">Sem matéria</span>
                    )}
                    <div className="sum-group-right">
                      {items.length > 1 && (
                        <button
                          type="button"
                          className="btn ghost sm sum-sort-az-btn"
                          onClick={() => {
                            sortSummariesAlphabetically(key === '__none__' ? '' : key);
                            notify('Resumos ordenados de A a Z.');
                          }}
                          title="Ordenar resumos desta matéria em ordem alfabética"
                        >
                          <ArrowUpAZ size={13} />A–Z
                        </button>
                      )}
                      <span className="faint num" style={{ fontSize: 12 }}>
                        {items.length} {items.length === 1 ? 'resumo' : 'resumos'}
                      </span>
                    </div>
                  </div>
                  <div className="sum-list">
                    {items.map((item, idx) => {
                      const topics = subject
                        ? item.topicIds
                            .map((tid) => subject.topics.find((t) => t.id === tid))
                            .filter((t): t is Topic => Boolean(t))
                        : [];
                      const hlCount = item.highlights?.length || 0;
                      const displayNum = groupOrderMeta.numberById.get(item.id) ?? idx + 1;
                      const prevId = groupOrderMeta.prevIdById.get(item.id) ?? null;
                      const nextId = groupOrderMeta.nextIdById.get(item.id) ?? null;
                      const canDragSameGroup = Boolean(
                        dragRowId &&
                        dragRowId !== item.id &&
                        groupOrderMeta.groupKeyById.get(dragRowId) === key,
                      );
                      const isDropBefore = canDragSameGroup && dropTarget?.id === item.id && !dropTarget.after;
                      const isDropAfter = canDragSameGroup && dropTarget?.id === item.id && dropTarget.after;

                      return (
                        <div
                          key={item.id}
                          role="button"
                          tabIndex={0}
                          draggable
                          className={`sum-row${dragRowId === item.id ? ' dragging' : ''}${isDropBefore ? ' drop-before' : ''}${isDropAfter ? ' drop-after' : ''}`}
                          onClick={() => openSummary(item.id)}
                          onContextMenu={(e) => handleRowContextMenu(e, item)}
                          onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', item.id);
                            setDragRowId(item.id);
                          }}
                          onDragEnd={() => {
                            setDragRowId(null);
                            setDropTarget(null);
                          }}
                          onDragOver={(e) => {
                            if (!dragRowId || dragRowId === item.id) return;
                            if (groupOrderMeta.groupKeyById.get(dragRowId) !== key) return;
                            e.preventDefault();
                            const rect = e.currentTarget.getBoundingClientRect();
                            const after = e.clientY > rect.top + rect.height / 2;
                            if (dropTarget?.id !== item.id || dropTarget.after !== after) {
                              setDropTarget({ id: item.id, after });
                            }
                          }}
                          onDrop={(e) => {
                            if (!dragRowId || dragRowId === item.id) return;
                            if (groupOrderMeta.groupKeyById.get(dragRowId) !== key) return;
                            e.preventDefault();
                            const rect = e.currentTarget.getBoundingClientRect();
                            const after = e.clientY > rect.top + rect.height / 2;
                            moveSummary(dragRowId, item.id, after);
                            setDragRowId(null);
                            setDropTarget(null);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              openSummary(item.id);
                            }
                          }}
                        >
                          <span
                            className="sum-row-grip"
                            title="Arraste para alterar a ordem do resumo"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <GripVertical size={14} />
                          </span>
                          <span className="sum-row-num num">{displayNum}.</span>
                          <div className="sum-row-main">
                            <span className="sum-row-title">{item.title}</span>
                            {topics.length > 0 && (
                              <span className="sum-row-topics">
                                {topics.slice(0, 3).map((t) => t.title).join(' · ')}
                                {topics.length > 3 ? ` · +${topics.length - 3}` : ''}
                              </span>
                            )}
                          </div>

                          <div className="sum-row-meta">
                            {hlCount > 0 && (
                              <span className="sum-meta-item num" title={`${hlCount} ${hlCount === 1 ? 'marcação' : 'marcações'}`}>
                                <Highlighter size={12} />{hlCount}
                              </span>
                            )}
                            <span className="sum-source-pill">{summarySourceLabel(item.source, item.sourceLabel)}</span>
                            <span className={`sum-status ${item.status}`}>
                              {item.status === 'conferido' ? 'Conferido' : 'A conferir'}
                            </span>
                            {(prevId || nextId) && (
                              <span className="sum-row-order-btns" onClick={(e) => e.stopPropagation()}>
                                <button
                                  type="button"
                                  className="icon-btn sm"
                                  disabled={!prevId}
                                  onClick={() => prevId && moveSummary(item.id, prevId, false)}
                                  title="Subir posição"
                                  aria-label="Subir posição"
                                >
                                  <ChevronUp />
                                </button>
                                <button
                                  type="button"
                                  className="icon-btn sm"
                                  disabled={!nextId}
                                  onClick={() => nextId && moveSummary(item.id, nextId, true)}
                                  title="Descer posição"
                                  aria-label="Descer posição"
                                >
                                  <ChevronDown />
                                </button>
                              </span>
                            )}
                            <button
                              type="button"
                              className="icon-btn sm sum-row-split-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                openWebSummary(item.id);
                                go('web');
                              }}
                              title="Abrir ao lado do navegador"
                              aria-label="Abrir ao lado do navegador"
                            >
                              <Columns2 />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
      )}

      {createModal && (
        <CreateSummaryModal
          subjects={subjects}
          initialSubjectId={createModal.subjectId}
          initialTopicIds={createModal.topicIds}
          imported={createModal.imported}
          onClose={() => {
            setCreateModal(null);
            if (returnTopic && !useStore.getState().summaryOpen) returnToTopic();
          }}
        />
      )}
      {batchReport && (
        <BatchImportReportModal
          report={batchReport}
          subjects={subjects}
          onUpdateEntry={(id, patch) => {
            updateSummary(id, {
              ...(patch.subjectId !== undefined ? { subjectId: patch.subjectId } : {}),
              ...(patch.topicIds !== undefined ? { topicIds: patch.topicIds } : {}),
            });
            setBatchReport((cur) => {
              if (!cur) return cur;
              return {
                ...cur,
                entries: cur.entries.map((entry) => {
                  if (entry.id !== id) return entry;
                  const nextSubjectId = patch.subjectId !== undefined ? patch.subjectId : entry.subjectId;
                  const nextTopicIds = patch.topicIds !== undefined ? patch.topicIds : entry.topicIds;
                  const nextUnmatchedTopics = patch.unmatchedTopics !== undefined ? patch.unmatchedTopics : entry.unmatchedTopics;
                  return {
                    ...entry,
                    subjectId: nextSubjectId,
                    topicIds: nextTopicIds,
                    unmatchedSubject: nextSubjectId ? undefined : entry.unmatchedSubject,
                    unmatchedTopics: nextUnmatchedTopics,
                  };
                }),
              };
            });
          }}
          onDismissUnmatched={(id) => {
            setBatchReport((cur) => {
              if (!cur) return cur;
              return {
                ...cur,
                entries: cur.entries.map((e) => (e.id === id ? { ...e, unmatchedSubject: undefined, unmatchedTopics: [] } : e)),
              };
            });
          }}
          onOpenSummary={(id) => {
            setBatchReport(null);
            openSummary(id);
          }}
          onClose={() => setBatchReport(null)}
        />
      )}
      {importMenu.node}
      {rowMenu.node}
    </div>
  );
}

interface ReaderSnapshot {
  blocks: SummaryBlock[];
  highlights: SummaryHighlight[];
}

export function SummaryReader({
  summary,
  subject,
  subjects,
  onBack,
  backLabel = 'Resumos',
  inBrowser = false,
  isFocused = true,
  onCloseSplit,
}: {
  summary: Summary;
  subject?: Subject;
  subjects: Subject[];
  onBack?: () => void;
  backLabel?: string;
  inBrowser?: boolean;
  isFocused?: boolean;
  onCloseSplit?: () => void;
}) {
  const summaryJump = useStore((s) => s.summaryJump);
  const isMobile = useIsMobile();
  const keybindings = useStore((s) => s.data.settings.keybindings);
  const { updateSummary, removeSummary, addTask, openSummary, openWebSummary, setSummaryScroll, go, notify } = useStore.getState();

  const [assets, setAssets] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [fontSize, setFontSize] = useState<number>(readSavedFont);
  const [activeHeading, setActiveHeading] = useState<string>('');
  const [editingCheckNotes, setEditingCheckNotes] = useState(false);
  const [checkNotesDraft, setCheckNotesDraft] = useState(summary.checkNotes || '');
  const [titleDraft, setTitleDraft] = useState(summary.title);

  // Ferramentas de marcação (iguais ao PDF)
  const [tool, setTool] = useState<SummaryTool>('select');
  const [hlColor, setHlColor] = useState<string>(HL_COLORS[0]);
  const [showHlDrawer, setShowHlDrawer] = useState(false);

  // Blocos editáveis (Notion)
  const [blocks, setBlocks] = useState<SummaryBlock[]>(() => parseMarkdownBlocks(summary.content));
  const lastSerializedRef = useRef<string>(summary.content);

  // Histórico desfazer/refazer (blocos + marcações)
  const undoRef = useRef<ReaderSnapshot[]>([]);
  const redoRef = useRef<ReaderSnapshot[]>([]);
  const [, setHistTick] = useState(0);

  const articleRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const latestScrollRef = useRef<number>(0);
  const lastHandledJumpSeq = useRef<number>(0);
  const tecMenu = useMenu();
  const ctxMenu = useMenu();
  const readerMenu = useMenu();

  const highlights = summary.highlights || [];
  const scrollKey = inBrowser ? `web:${summary.id}` : summary.id;

  // Garante reconhecimento automático da matéria ao abrir ou focar o resumo (tela cheia ou lado a lado no navegador)
  useEffect(() => {
    if (!isFocused) return;
    const sid = resolveSummaryStudyContext(summary, subjects).subjectId;
    if (sid) useStore.getState().reportStudySubject(sid);
  }, [isFocused, summary, subjects]);

  // Carrega imagens vinculadas
  useEffect(() => {
    let alive = true;
    bridge.summaryLoadAssets(summary.id).then((map) => {
      if (alive) setAssets(map || {});
    });
    return () => {
      alive = false;
    };
  }, [summary.id]);

  // Sincroniza blocos caso summary.content mude por fora (ex.: modal Markdown ou outro painel)
  useEffect(() => {
    if (summary.content !== lastSerializedRef.current) {
      lastSerializedRef.current = summary.content;
      setBlocks(parseMarkdownBlocks(summary.content));
    }
  }, [summary.content]);

  useEffect(() => {
    setTitleDraft(summary.title);
  }, [summary.title]);

  useEffect(() => {
    setCheckNotesDraft(summary.checkNotes || '');
  }, [summary.checkNotes]);

  // Auto-ajuste de altura do título editável
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [titleDraft, editing, inBrowser]);

  const linkedTopics = useMemo(() => {
    if (!subject) return [];
    return summary.topicIds
      .map((tid) => subject.topics.find((t) => t.id === tid))
      .filter((t): t is Topic => Boolean(t));
  }, [subject, summary.topicIds]);

  const tecTopics = useMemo(
    () => linkedTopics.filter((t) => Boolean(t.tecUrl)),
    [linkedTopics],
  );

  const { toc, headingIds } = useMemo(
    () => buildTocFromBlocks(blocks, detectHiddenQuestionAnswers(blocks).hiddenBlockIds),
    [blocks],
  );

  const changeFont = (delta: number) => {
    setFontSize((cur) => {
      const next = Math.max(MIN_FONT, Math.min(MAX_FONT, cur + delta));
      try { localStorage.setItem(FONT_STORAGE_KEY, String(next)); } catch {}
      return next;
    });
  };

  // Salva e restaura posição de rolagem ao trocar de aba e voltar
  const getScrollContainer = (): HTMLElement | null => {
    if (inBrowser) return scrollRef.current;
    return document.querySelector<HTMLElement>('.main');
  };

  useLayoutEffect(() => {
    if (editing) return;
    const targetJump = summaryJump && summaryJump.id === summary.id && (summaryJump.target === 'web') === inBrowser && summaryJump.highlightId;
    if (targetJump) return;

    const saved = useStore.getState().summaryScrolls[scrollKey];
    if (typeof saved !== 'number' || saved <= 0) return;

    const apply = () => {
      const container = getScrollContainer();
      if (container) container.scrollTop = saved;
    };
    apply();
    const raf = requestAnimationFrame(apply);
    const t = window.setTimeout(apply, 90);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [summary.id, scrollKey, inBrowser, editing]);

  useEffect(() => {
    if (editing) return;
    const container = getScrollContainer();
    if (!container) return;

    let saveTimer: number | null = null;
    const onScroll = () => {
      const top = container.scrollTop;
      latestScrollRef.current = top;
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        setSummaryScroll(scrollKey, top);
      }, 120);

      if (!inBrowser && toc.length) {
        const topOffset = 120;
        let current = toc[0]?.id || '';
        for (const h of toc) {
          const el = document.getElementById(h.id);
          if (!el) continue;
          if (el.getBoundingClientRect().top <= topOffset) current = h.id;
        }
        setActiveHeading(current);
      }
    };

    latestScrollRef.current = container.scrollTop;
    if (!inBrowser && toc.length) {
      const topOffset = 120;
      let current = toc[0]?.id || '';
      for (const h of toc) {
        const el = document.getElementById(h.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= topOffset) current = h.id;
      }
      setActiveHeading(current);
    }

    container.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      if (saveTimer !== null) window.clearTimeout(saveTimer);
      container.removeEventListener('scroll', onScroll);
      setSummaryScroll(scrollKey, latestScrollRef.current);
    };
  }, [editing, toc, scrollKey, inBrowser, setSummaryScroll]);

  // Pula para uma marcação específica (vindo da tela Marcações ou do painel interno)
  const scrollToHighlight = (hlId: string) => {
    const root = articleRef.current;
    if (!root) return;
    const marks = [...root.querySelectorAll<HTMLElement>(`mark.sum-hl[data-hl-id="${CSS.escape(hlId)}"]`)];
    if (!marks.length) return;
    marks[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    marks.forEach((m) => m.classList.add('hl-flash'));
    window.setTimeout(() => {
      marks.forEach((m) => m.classList.remove('hl-flash'));
    }, 1600);
  };

  useEffect(() => {
    if (!summaryJump || summaryJump.id !== summary.id) return;
    if ((summaryJump.target === 'web') !== inBrowser) return;
    if (summaryJump.seq === lastHandledJumpSeq.current) return;
    lastHandledJumpSeq.current = summaryJump.seq;
    if (!summaryJump.highlightId) return;
    const hlId = summaryJump.highlightId;
    const t = window.setTimeout(() => scrollToHighlight(hlId), 80);
    return () => window.clearTimeout(t);
  }, [summaryJump, summary.id, inBrowser]);

  // Gerenciamento de blocos, marcações e histórico
  const pushUndo = () => {
    undoRef.current = [...undoRef.current.slice(-49), { blocks, highlights }];
    redoRef.current = [];
    setHistTick((n) => n + 1);
  };

  const handleBlocksChange = (nextBlocks: SummaryBlock[], recordHistory = true) => {
    if (recordHistory) pushUndo();
    setBlocks(nextBlocks);
    const md = blocksToMarkdown(nextBlocks);
    lastSerializedRef.current = md;
    updateSummary(summary.id, { content: md });
  };

  const commitHighlights = (nextHighlights: SummaryHighlight[]) => {
    pushUndo();
    updateSummary(summary.id, { highlights: nextHighlights });
  };

  const handleHighlightSelection = (range: Range, colorOverride?: string) => {
    const container = articleRef.current;
    if (!container) return;
    const created = extractSelectionHighlight(container, range, colorOverride || hlColor);
    if (!created) return;
    commitHighlights([...highlights, created]);
  };

  const handleEraseHighlight = (hlId: string) => {
    const next = highlights.filter((h) => h.id !== hlId);
    if (next.length === highlights.length) return;
    commitHighlights(next);
  };

  const handleRecolorHighlight = (hlId: string, color: string) => {
    const next = highlights.map((h) => (h.id === hlId ? { ...h, color } : h));
    commitHighlights(next);
  };

  const undo = () => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push({ blocks, highlights });
    setBlocks(prev.blocks);
    const md = blocksToMarkdown(prev.blocks);
    lastSerializedRef.current = md;
    updateSummary(summary.id, { content: md, highlights: prev.highlights });
    setHistTick((n) => n + 1);
  };

  const redo = () => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push({ blocks, highlights });
    setBlocks(next.blocks);
    const md = blocksToMarkdown(next.blocks);
    lastSerializedRef.current = md;
    updateSummary(summary.id, { content: md, highlights: next.highlights });
    setHistTick((n) => n + 1);
  };

  // Atalhos de teclado configuráveis quando focado fora de campos de texto
  useEffect(() => {
    if (!isFocused || editing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.kb-row.recording, .kb-capture-pad.recording')) return;
      if (shouldIgnoreViewShortcut(e.target, { blockWhenDrawerOpen: true })) {
        return;
      }
      const hasMod = Boolean(e.ctrlKey || e.metaKey || e.altKey);
      if (matchesKeybinding('sum:undo', e, keybindings)) {
        if (undoRef.current.length) {
          e.preventDefault();
          undo();
        }
        return;
      }
      if (matchesKeybinding('sum:redo', e, keybindings)) {
        if (redoRef.current.length) {
          e.preventDefault();
          redo();
        }
        return;
      }
      if (matchesKeybinding('sum:tool-select', e, keybindings)) { e.preventDefault(); setTool('select'); return; }
      if (matchesKeybinding('sum:tool-hl', e, keybindings)) { e.preventDefault(); setTool('hl'); return; }
      if (matchesKeybinding('sum:tool-eraser', e, keybindings)) { e.preventDefault(); setTool('eraser'); return; }
      if (matchesKeybinding('sum:toggle-edit', e, keybindings)) { e.preventDefault(); setEditing(true); return; }
      if (matchesKeybinding('sum:toggle-highlights', e, keybindings)) { e.preventDefault(); setShowHlDrawer((v) => !v); return; }
      if (matchesKeybinding('sum:toggle-status', e, keybindings)) { e.preventDefault(); toggleStatus(); return; }
      if (!hasMod && e.key === 'Escape') setTool('select');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFocused, editing, blocks, highlights, keybindings]);

  const handlePickImagesInline = async (): Promise<SummaryAssetFile[]> => {
    const picked = await bridge.summaryPickImages();
    if (!picked.length) return [];
    await bridge.summarySaveAssets(summary.id, picked);
    setAssets((cur) => {
      const next = { ...cur };
      for (const a of picked) next[a.relPath] = a.dataUrl;
      return next;
    });
    notify(`${picked.length} ${picked.length === 1 ? 'imagem adicionada' : 'imagens adicionadas'}.`);
    return picked;
  };

  const commitTitle = () => {
    const clean = titleDraft.trim();
    if (!clean) {
      setTitleDraft(summary.title);
      return;
    }
    if (clean !== summary.title) {
      updateSummary(summary.id, { title: clean });
    }
  };

  const scrollToHeading = (id: string) => {
    const root = inBrowser ? scrollRef.current : document;
    const el = root?.querySelector<HTMLElement>(`#${CSS.escape(id)}`);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActiveHeading(id);
  };

  const openTecUrl = (t: Topic) => {
    if (!t.tecUrl) return;
    const url = normalizeUrl(t.tecUrl);
    const w = useWeb.getState();
    const existing = w.tabs.find((tab) => !tab.closing && tab.current === url);
    if (existing) w.activate(existing.id);
    else w.open(url, { title: `Tec · ${t.title}` });
    go('web');
  };

  const handleSolveQuestions = (e: React.MouseEvent) => {
    if (tecTopics.length === 1) {
      openTecUrl(tecTopics[0]);
      return;
    }
    if (tecTopics.length > 1) {
      tecMenu.open(
        e,
        tecTopics.map((t) => ({
          label: `Tec · ${t.title}`,
          icon: <ExternalLink />,
          onClick: () => openTecUrl(t),
        })),
      );
      return;
    }
    const st = useStore.getState();
    if (summary.subjectId && summary.topicIds[0]) {
      st.openTopic(summary.subjectId, summary.topicIds[0], { tab: 'questoes' });
    } else {
      st.go('questoes');
    }
    notify('Nenhum tópico deste resumo tem caderno do TecConcursos vinculado.');
  };

  const handleCreateReviewTask = () => {
    addTask({
      title: `Revisar resumo: ${summary.title}`,
      subjectId: summary.subjectId,
      priority: 0,
    });
    notify('Tarefa de revisão criada em Tarefas.');
  };

  const handleExport = async () => {
    const md = buildSummaryExportMarkdown(summary, subject, linkedTopics);
    const ok = await bridge.summaryExport({
      summaryId: summary.id,
      fileName: slugifyFileName(summary.title),
      markdown: md,
    });
    if (ok) notify('Resumo exportado.');
  };

  const handleDelete = async () => {
    const confirmed = await ask(`Mover “${summary.title}” para a lixeira?`, {
      text: 'O resumo e as imagens vinculadas ficarão guardados na aba Lixeira em Materiais caso queira recuperá-lo depois.',
      action: 'Mover para a lixeira',
      danger: true,
    });
    if (!confirmed) return;
    removeSummary(summary.id);
    notify('Resumo enviado para a lixeira.');
  };

  const toggleStatus = () => {
    const next: SummaryStatus = summary.status === 'conferido' ? 'a-conferir' : 'conferido';
    updateSummary(summary.id, { status: next });
    notify(next === 'conferido' ? 'Resumo marcado como conferido.' : 'Resumo voltou para a conferir.');
  };

  const handleLinkClick = (e: React.MouseEvent, href: string, text: string) => {
    e.preventDefault();
    if (href.startsWith('#')) {
      scrollToHeading(href.slice(1));
      return;
    }
    if (/^mailto:/i.test(href)) {
      bridge.external(href);
      return;
    }
    if (/^https?:\/\//i.test(href)) {
      if (e.ctrlKey || e.metaKey) {
        bridge.external(href);
      } else {
        const w = useWeb.getState();
        w.open(href, { title: text || href });
        if (!inBrowser) go('web');
      }
    }
  };

  const summaryCardSource = () => ({ kind: 'summary' as const, id: summary.id, title: summary.title });

  const createCardFromSummary = () => {
    const sel = window.getSelection();
    const text = sel && sel.rangeCount && articleRef.current?.contains(sel.anchorNode) ? sel.toString().trim() : '';
    openFlashcardModal({
      front: text || undefined,
      aiSourceText: text || undefined,
      subjectId: summary.subjectId,
      topicId: summary.topicIds[0],
      source: summaryCardSource(),
    });
  };

  const snipCardFromSummary = () => {
    startScreenSnip({
      hint: 'Arraste no resumo para recortar o print do flashcard',
      subjectId: summary.subjectId,
      topicId: summary.topicIds[0],
      source: summaryCardSource(),
    });
  };

  const snipAiFromSummary = () => {
    startSnipToAi({
      hint: 'Arraste no resumo para recortar o print para a IA',
      title: summary.title,
      sourceLabel: summary.title,
    });
  };

  // Menu de contexto (botão direito) no conteúdo do resumo: Copiar, Perguntar à IA, Criar flashcard, Print, Pesquisar no Google
  const handleContentContextMenu = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
    const sel = window.getSelection();
    const selectedText = sel && !sel.isCollapsed ? sel.toString().trim() : '';
    const markEl = target?.closest<HTMLElement>('mark.sum-hl') || null;
    const markId = markEl?.dataset.hlId;
    const imgEl = target?.closest<HTMLImageElement>('img') || null;

    e.preventDefault();
    const items: MenuItem[] = [];

    if (selectedText) {
      const short = selectedText.length > 36 ? `${selectedText.slice(0, 36)}…` : selectedText;
      items.push(
        {
          label: 'Copiar',
          icon: <Copy />,
          onClick: () => {
            navigator.clipboard?.writeText(selectedText).catch(() => {});
            notify('Trecho copiado.');
          },
          shortcut: 'Ctrl+C',
        },
        'sep',
        {
          label: 'Perguntar à IA',
          icon: <Sparkles />,
          tone: 'fire',
          onClick: () => {
            openAiWidget({
              text: selectedText,
              title: summary.title,
              sourceLabel: summary.title,
            });
          },
        },
        {
          label: 'Recortar print para IA',
          icon: <Crop />,
          tone: 'fire',
          onClick: snipAiFromSummary,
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
              subjectId: summary.subjectId,
              topicId: summary.topicIds[0],
              source: summaryCardSource(),
            });
          },
        },
        {
          label: 'Recortar print para flashcard',
          icon: <Crop />,
          tone: 'water',
          onClick: snipCardFromSummary,
        },
        'sep',
        {
          label: 'Pesquisar no Google',
          icon: <Search />,
          onClick: () => {
            useWeb.getState().open(googleSearchUrl(selectedText), { title: `Google · ${short}` });
            if (!inBrowser) {
              openWebSummary(summary.id);
              go('web');
            }
          },
        },
      );
    } else if (markId) {
      const hl = highlights.find((h) => h.id === markId);
      if (hl?.text) {
        const short = hl.text.length > 36 ? `${hl.text.slice(0, 36)}…` : hl.text;
        items.push(
          {
            label: 'Copiar',
            icon: <Copy />,
            shortcut: 'Ctrl+C',
            onClick: () => {
              navigator.clipboard?.writeText(hl.text).catch(() => {});
              notify('Marcação copiada.');
            },
          },
          'sep',
          {
            label: 'Perguntar à IA',
            icon: <Sparkles />,
            tone: 'fire',
            onClick: () => {
              openAiWidget({
                text: hl.text,
                title: summary.title,
                sourceLabel: summary.title,
              });
            },
          },
          {
            label: 'Recortar print para IA',
            icon: <Crop />,
            tone: 'fire',
            onClick: snipAiFromSummary,
          },
          {
            label: 'Procurar em cards',
            icon: <ScanSearch />,
            tone: 'amber',
            onClick: () => useStore.getState().searchFlashcards(hl.text),
          },
          {
            label: 'Criar flashcard',
            icon: <Layers />,
            tone: 'amber',
            onClick: () => {
              openFlashcardModal({
                front: hl.text,
                aiSourceText: hl.text,
                subjectId: summary.subjectId,
                topicId: summary.topicIds[0],
                source: summaryCardSource(),
              });
            },
          },
          {
            label: 'Pesquisar no Google',
            icon: <Search />,
            onClick: () => {
              useWeb.getState().open(googleSearchUrl(hl.text), { title: `Google · ${short}` });
              if (!inBrowser) {
                openWebSummary(summary.id);
                go('web');
              }
            },
          },
          'sep',
        );
      }
      HL_COLORS.forEach((c, idx) => {
        const names = ['Amarelo', 'Laranja', 'Vermelho', 'Verde', 'Azul'];
        items.push({
          label: `Cor: ${names[idx] || c}`,
          icon: <span className="sum-ctx-dot" style={{ background: c }} />,
          onClick: () => handleRecolorHighlight(markId, c),
        });
      });
      items.push('sep');
      items.push({
        label: 'Apagar marcação',
        icon: <Trash2 />,
        danger: true,
        onClick: () => handleEraseHighlight(markId),
      });
    } else {
      items.push(
        {
          label: 'Perguntar à IA',
          icon: <Sparkles />,
          tone: 'fire',
          onClick: () => {
            openAiWidget({
              text: '',
              title: summary.title,
              sourceLabel: summary.title,
            });
          },
        },
        {
          label: 'Recortar print para IA',
          icon: <Crop />,
          tone: 'fire',
          onClick: snipAiFromSummary,
        },
        {
          label: 'Procurar em cards',
          icon: <ScanSearch />,
          tone: 'amber',
          onClick: () => useStore.getState().searchFlashcards(''),
        },
      );
      if (imgEl) {
        items.push({
          label: 'Criar flashcard com esta imagem',
          icon: <ImagePlus />,
          tone: 'amber',
          onClick: () => {
            const dataUrl = imageElementToDataUrl(imgEl);
            if (!dataUrl) {
              snipCardFromSummary();
              return;
            }
            const html = flashcardImageHtml(dataUrl, imgEl.alt || 'Imagem');
            openFlashcardModal({
              front: html || undefined,
              subjectId: summary.subjectId,
              topicId: summary.topicIds[0],
              source: summaryCardSource(),
            });
          },
        });
      }
      items.push(
        {
          label: 'Criar flashcard',
          icon: <Layers />,
          tone: 'amber',
          onClick: createCardFromSummary,
        },
        {
          label: 'Recortar print para flashcard',
          icon: <Crop />,
          tone: 'water',
          onClick: snipCardFromSummary,
        },
      );
    }

    ctxMenu.open(e, items);
  };

  if (editing) {
    return (
      <div className={inBrowser ? 'sum-browser-pane' : undefined}>
        <div className={inBrowser ? 'sum-browser-scroll' : undefined}>
          <SummaryEditor
            summary={summary}
            subjects={subjects}
            assets={assets}
            onAssetsChange={setAssets}
            onCancel={() => setEditing(false)}
            onSaved={() => setEditing(false)}
          />
        </div>
      </div>
    );
  }

  const tipWithKb = (base: string, kbId: string) => {
    const k = getBindingLabel(kbId, keybindings);
    return k ? `${base} (${k})` : base;
  };
  const hlShortcutLabel = getBindingLabel('sum:tool-hl', keybindings);

  const toolsBar = (
    <div className="sum-tools-bar">
      <div className="tools" role="toolbar" aria-label="Ferramentas do resumo">
        <button
          className={`tool${tool === 'select' ? ' on' : ''}`}
          onClick={() => setTool('select')}
          title={tipWithKb('Selecionar e editar', 'sum:tool-select')}
          aria-label="Selecionar e editar"
        >
          <MousePointer2 />
        </button>
        <button
          className={`tool${tool === 'hl' ? ' on' : ''}`}
          onClick={() => setTool(tool === 'hl' ? 'select' : 'hl')}
          title={tipWithKb('Marca-texto', 'sum:tool-hl')}
          aria-label="Marca-texto"
        >
          <Highlighter />
        </button>
        {tool === 'hl' && (
          <div className="colors" role="group" aria-label="Cor do marca-texto">
            {HL_COLORS.map((c) => (
              <button
                key={c}
                className={`cdot${hlColor === c ? ' on' : ''}`}
                style={{ background: c }}
                onClick={() => setHlColor(c)}
                aria-label={`Cor ${c}`}
              />
            ))}
          </div>
        )}
        <button
          className={`tool${tool === 'eraser' ? ' on' : ''}`}
          onClick={() => setTool(tool === 'eraser' ? 'select' : 'eraser')}
          title={tipWithKb('Apagar marcação', 'sum:tool-eraser')}
          aria-label="Apagar marcação"
        >
          <Eraser />
        </button>
        <span className="sep" />
        <button
          className="tool"
          disabled={undoRef.current.length === 0}
          onClick={undo}
          title={tipWithKb('Desfazer', 'sum:undo')}
          aria-label="Desfazer"
        >
          <Undo2 />
        </button>
        <button
          className="tool"
          disabled={redoRef.current.length === 0}
          onClick={redo}
          title={tipWithKb('Refazer', 'sum:redo')}
          aria-label="Refazer"
        >
          <Redo2 />
        </button>
      </div>

      <button
        className={`btn sm${showHlDrawer ? ' active-filter' : ''}`}
        onClick={() => setShowHlDrawer((v) => !v)}
        title={tipWithKb('Ver marcações deste resumo', 'sum:toggle-highlights')}
      >
        <Highlighter size={13} />
        <span className="num">{highlights.length}</span>
      </button>

      <div className="sum-font-ctl" role="group" aria-label="Tamanho da fonte">
        <button
          className="icon-btn sm"
          onClick={() => changeFont(-1)}
          disabled={fontSize <= MIN_FONT}
          aria-label="Diminuir fonte"
          title="Diminuir fonte"
        >
          <Minus />
        </button>
        <span className="num" title="Tamanho da fonte">{fontSize}px</span>
        <button
          className="icon-btn sm"
          onClick={() => changeFont(1)}
          disabled={fontSize >= MAX_FONT}
          aria-label="Aumentar fonte"
          title="Aumentar fonte"
        >
          <Plus />
        </button>
      </div>
    </div>
  );

  const highlightsDrawer = (
    <Collapse open={showHlDrawer}>
      <div className="sum-hl-drawer">
        <div className="sum-hl-drawer-head">
          <span>
            <Highlighter size={13} />
            Marcações neste resumo ({highlights.length})
          </span>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <button
              className="btn ghost sm"
              onClick={() => useStore.getState().openLibrary('marcacoes')}
            >
              Ver todas em Marcações
            </button>
            <button className="icon-btn sm" onClick={() => setShowHlDrawer(false)} aria-label="Fechar painel de marcações">
              <X />
            </button>
          </div>
        </div>
        {highlights.length === 0 ? (
          <p className="sum-hl-empty">
            Ative o Marca-texto{hlShortcutLabel ? ` (${hlShortcutLabel})` : ''} e arraste sobre um trecho, ou selecione um texto e clique com o botão direito.
          </p>
        ) : (
          <div className="sum-hl-list">
            {highlights.map((hl) => (
              <div key={hl.id} className="sum-hl-item" style={{ '--hl': hl.color } as any}>
                <button
                  type="button"
                  className="sum-hl-item-btn"
                  onClick={() => scrollToHighlight(hl.id)}
                  title="Ir para esta marcação"
                >
                  <span className="sum-hl-item-bar" />
                  <span className="sum-hl-item-body">
                    <span className="sum-hl-item-text">{hl.text}</span>
                    {hl.headingText && <span className="sum-hl-item-sec">{hl.headingText}</span>}
                  </span>
                </button>
                <button
                  type="button"
                  className="icon-btn sm"
                  onClick={() => { navigator.clipboard?.writeText(hl.text).catch(() => {}); notify('Trecho copiado.'); }}
                  title="Copiar trecho"
                  aria-label="Copiar trecho"
                >
                  <Copy />
                </button>
                <button
                  type="button"
                  className="icon-btn sm"
                  onClick={() => handleEraseHighlight(hl.id)}
                  title="Apagar marcação"
                  aria-label="Apagar marcação"
                >
                  <Trash2 />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </Collapse>
  );

  const contentBody = (
    <div className={inBrowser ? 'sum-reader-grid compact' : 'sum-reader-grid'}>
      <article className="sum-reader-col">
        <header className="sum-reader-head">
          <div className="sum-reader-meta-top">
            {subject && <Mark ink={subject.ink} progress={1}>{subject.name}</Mark>}
            <span className={`sum-status ${summary.status}`}>
              {summary.status === 'conferido' ? 'Conferido' : 'A conferir'}
            </span>
            <span className="sum-source-pill">{summarySourceLabel(summary.source, summary.sourceLabel)}</span>
            {highlights.length > 0 && (
              <span className="sum-meta-item num">
                <Highlighter size={13} />{highlights.length} {highlights.length === 1 ? 'marcação' : 'marcações'}
              </span>
            )}
          </div>

          <textarea
            ref={titleRef}
            rows={1}
            className="sum-reader-title sum-title-input"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onBlur={commitTitle}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                setTitleDraft(summary.title);
                e.currentTarget.blur();
              }
            }}
            placeholder="Título do resumo"
            aria-label="Título do resumo"
          />

          {linkedTopics.length > 0 && (
            <div className="sum-card-topics">
              {linkedTopics.map((t) => (
                <span key={t.id} className="sum-topic-chip">{t.title}</span>
              ))}
            </div>
          )}

          {(summary.checkNotes || editingCheckNotes) && (
            <div className="sum-check-box">
              <div className="sum-check-head">
                <span><AlertTriangle size={14} />Pontos a conferir</span>
                {!editingCheckNotes && (
                  <button className="btn ghost sm" onClick={() => setEditingCheckNotes(true)}>
                    Editar
                  </button>
                )}
              </div>
              {editingCheckNotes ? (
                <div className="sum-check-edit">
                  <textarea
                    className="field"
                    rows={3}
                    value={checkNotesDraft}
                    onChange={(e) => setCheckNotesDraft(e.target.value)}
                    placeholder="Artigos, súmulas ou prazos para conferir na lei seca…"
                  />
                  <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}>
                    <button className="btn ghost sm" onClick={() => { setCheckNotesDraft(summary.checkNotes || ''); setEditingCheckNotes(false); }}>
                      Cancelar
                    </button>
                    <button
                      className="btn primary sm"
                      onClick={() => {
                        updateSummary(summary.id, { checkNotes: checkNotesDraft.trim() || undefined });
                        setEditingCheckNotes(false);
                        notify('Pontos a conferir salvos.');
                      }}
                    >
                      Salvar pontos
                    </button>
                  </div>
                </div>
              ) : (
                <p>{summary.checkNotes}</p>
              )}
            </div>
          )}
        </header>

        {highlightsDrawer}

        <SummaryBlockEditor
          blocks={blocks}
          headingIds={headingIds}
          assets={assets}
          highlights={highlights}
          tool={tool}
          fontSize={fontSize}
          onChangeBlocks={handleBlocksChange}
          onPickImages={handlePickImagesInline}
          onLinkClick={handleLinkClick}
          onHighlightSelection={(range) => handleHighlightSelection(range)}
          onEraseHighlight={handleEraseHighlight}
          onContextMenu={handleContentContextMenu}
          containerRef={articleRef}
        />
      </article>

      {!inBrowser && toc.length > 0 && (
        <aside className="sum-toc" aria-label="Sumário">
          <div className="sum-toc-inner">
            <div className="sum-toc-title">Neste resumo</div>
            <nav>
              {toc.map((h: TocHeading) => (
                <button
                  key={h.id}
                  className={`sum-toc-item l${h.level}${activeHeading === h.id ? ' active' : ''}`}
                  onClick={() => scrollToHeading(h.id)}
                >
                  {h.text}
                </button>
              ))}
            </nav>
          </div>
        </aside>
      )}
    </div>
  );

  if (inBrowser) {
    return (
      <div className="sum-browser-pane">
        <div className="sum-browser-bar">
          {toolsBar}
          <div className="sum-browser-right">
            <button
              className="icon-btn sm"
              onClick={toggleStatus}
              title={tipWithKb(summary.status === 'conferido' ? 'Voltar para a conferir' : 'Marcar como conferido', 'sum:toggle-status')}
              aria-label={summary.status === 'conferido' ? 'Voltar para a conferir' : 'Marcar como conferido'}
            >
              {summary.status === 'conferido' ? <RotateCcw /> : <CheckCircle2 />}
            </button>
            <button
              className="icon-btn sm"
              onClick={() => setEditing(true)}
              title={tipWithKb('Detalhes e Markdown', 'sum:toggle-edit')}
              aria-label="Detalhes e Markdown"
            >
              <Pencil />
            </button>
            <button
              className="icon-btn sm"
              onClick={() => openSummary(summary.id)}
              title="Abrir resumo em tela cheia"
              aria-label="Abrir resumo em tela cheia"
            >
              <Maximize2 />
            </button>
            {onCloseSplit && (
              <button
                className="icon-btn sm"
                onClick={onCloseSplit}
                title="Fechar resumo lateral"
                aria-label="Fechar resumo lateral"
              >
                <X />
              </button>
            )}
          </div>
        </div>
        <div ref={scrollRef} className="sum-browser-scroll">
          {contentBody}
        </div>
        {tecMenu.node}
        {ctxMenu.node}
      </div>
    );
  }

  const openReaderMoreMenu = (e: React.MouseEvent) => {
    readerMenu.open(e, [
      ...(isMobile ? [
        {
          label: `Marcações (${highlights.length})`,
          icon: <Highlighter />,
          onClick: () => setShowHlDrawer((v) => !v),
        },
        {
          label: 'Diminuir fonte',
          icon: <Minus />,
          onClick: () => changeFont(-1),
        },
        {
          label: 'Aumentar fonte',
          icon: <Plus />,
          onClick: () => changeFont(1),
        },
        'sep' as const,
      ] : [
        {
          label: 'Abrir ao lado do navegador',
          icon: <Columns2 />,
          onClick: () => { openWebSummary(summary.id); go('web'); },
        },
      ]),
      {
        label: 'Detalhes / Markdown',
        icon: <Pencil />,
        onClick: () => setEditing(true),
      },
      {
        label: 'Criar tarefa de revisão',
        icon: <CheckSquare />,
        onClick: handleCreateReviewTask,
      },
      {
        label: 'Exportar .md',
        icon: <Download />,
        onClick: handleExport,
      },
      'sep',
      {
        label: 'Excluir resumo',
        icon: <Trash2 />,
        danger: true,
        onClick: handleDelete,
      },
    ]);
  };

  if (isMobile) {
    return (
      <div className="sum-reader-shell m-sum-reader">
        <div className="m-sum-topbar">
          {onBack && (
            <button type="button" className="m-icon-box" onClick={onBack} aria-label={backLabel}>
              <ArrowLeft size={18} />
            </button>
          )}
          <span className="m-sum-top-title">{summary.title}</span>
          <button
            type="button"
            className={`m-icon-box${tool === 'hl' ? ' active' : ''}`}
            onClick={() => setTool(tool === 'hl' ? 'select' : 'hl')}
            aria-label="Marca-texto"
            title="Marca-texto"
          >
            <Highlighter size={17} />
          </button>
          <button
            type="button"
            className="m-icon-box"
            onClick={openReaderMoreMenu}
            aria-label="Mais ações do resumo"
          >
            <MoreHorizontal size={18} />
          </button>
        </div>
        {(tool === 'hl' || tool === 'eraser') && (
          <div className="m-sum-hl-strip" role="group" aria-label="Cor do marca-texto">
            {HL_COLORS.map((c) => (
              <button
                key={c}
                type="button"
                className={`cdot${tool === 'hl' && hlColor === c ? ' on' : ''}`}
                style={{ background: c }}
                onClick={() => {
                  setHlColor(c);
                  setTool('hl');
                }}
                aria-label={`Cor ${c}`}
              />
            ))}
            <button
              type="button"
              className={`btn sm${tool === 'eraser' ? ' active-filter' : ''}`}
              onClick={() => setTool(tool === 'eraser' ? 'hl' : 'eraser')}
            >
              <Eraser size={14} />Apagar
            </button>
          </div>
        )}
        {contentBody}
        <div className="m-sum-bottom-bar">
          <button type="button" className="btn m-sum-check-btn" onClick={toggleStatus}>
            {summary.status === 'conferido' ? 'A conferir' : 'Conferido'}
          </button>
          <button type="button" className="btn primary m-sum-q-btn" onClick={handleSolveQuestions}>
            Resolver questões
          </button>
        </div>
        {tecMenu.node}
        {ctxMenu.node}
        {readerMenu.node}
      </div>
    );
  }

  return (
    <div className="sum-reader-shell">
      <div className="sum-reader-bar sum-reader-bar-b2">
        <div className="sum-reader-bar-left">
          {onBack && (
            <button className="btn sum-back-btn" onClick={onBack} title={backLabel}>
              <ArrowLeft />
              <span>{backLabel}</span>
            </button>
          )}
          {toolsBar}
        </div>

        <div className="sum-reader-actions">
          <button
            className="btn"
            onClick={toggleStatus}
            title={tipWithKb(summary.status === 'conferido' ? 'Voltar para a conferir' : 'Marcar como conferido', 'sum:toggle-status')}
          >
            {summary.status === 'conferido' ? (
              <><RotateCcw />A conferir</>
            ) : (
              <><CheckCircle2 />Marcar como conferido</>
            )}
          </button>

          <button className="btn primary" onClick={handleSolveQuestions}>
            <ListChecks />Resolver questões
          </button>

          <button
            className="btn icon-only-btn"
            onClick={openReaderMoreMenu}
            aria-label="Mais ações do resumo"
            title="Mais ações (abrir ao lado, Detalhes/Markdown, tarefa, exportar, excluir)"
          >
            <MoreHorizontal />
          </button>
        </div>
      </div>

      {contentBody}
      {tecMenu.node}
      {ctxMenu.node}
      {readerMenu.node}
    </div>
  );
}

function SummaryEditor({
  summary,
  subjects,
  assets,
  onAssetsChange,
  onCancel,
  onSaved,
}: {
  summary: Summary;
  subjects: Subject[];
  assets: Record<string, string>;
  onAssetsChange: (next: Record<string, string>) => void;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const { updateSummary, notify } = useStore.getState();
  const [title, setTitle] = useState(summary.title);
  const [subjectId, setSubjectId] = useState(summary.subjectId || '');
  const [topicIds, setTopicIds] = useState<string[]>(summary.topicIds);
  const [source, setSource] = useState<SummarySource>(summary.source);
  const [sourceLabel, setSourceLabel] = useState(summary.sourceLabel || '');
  const [status, setStatus] = useState<SummaryStatus>(summary.status);
  const [checkNotes, setCheckNotes] = useState(summary.checkNotes || '');
  const [content, setContent] = useState(summary.content);
  const [pendingAssets, setPendingAssets] = useState<SummaryAssetFile[]>([]);

  const selectedSubject = subjects.find((s) => s.id === subjectId);

  const previewAssets = useMemo(() => {
    const merged = { ...assets };
    for (const a of pendingAssets) merged[a.relPath] = a.dataUrl;
    return merged;
  }, [assets, pendingAssets]);

  const preview = useMemo(
    () => renderSummaryMarkdown(content, previewAssets),
    [content, previewAssets],
  );

  const toggleTopic = (tid: string) => {
    setTopicIds((cur) => (cur.includes(tid) ? cur.filter((x) => x !== tid) : [...cur, tid]));
  };

  const addImages = async () => {
    const picked = await bridge.summaryPickImages();
    if (!picked.length) return;
    setPendingAssets((cur) => [...cur, ...picked]);
    setContent((cur) => insertImageMarkdown(cur, picked));
    notify(`${picked.length} ${picked.length === 1 ? 'imagem adicionada' : 'imagens adicionadas'}.`);
  };

  const save = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) return;
    if (pendingAssets.length) {
      await bridge.summarySaveAssets(summary.id, pendingAssets);
      onAssetsChange(previewAssets);
    }
    updateSummary(summary.id, {
      title: cleanTitle,
      subjectId: subjectId || undefined,
      topicIds: subjectId ? topicIds : [],
      source,
      sourceLabel: sourceLabel.trim() || undefined,
      status,
      checkNotes: checkNotes.trim() || undefined,
      content,
    });
    notify('Resumo salvo.');
    onSaved();
  };

  return (
    <div className="sum-editor-shell">
      <div className="sum-reader-bar">
        <button className="btn ghost" onClick={onCancel}>
          <ArrowLeft />Cancelar
        </button>
        <div className="sum-reader-actions">
          <button className="btn" onClick={addImages}>
            <ImagePlus />Adicionar imagens
          </button>
          <button className="btn primary" disabled={!title.trim()} onClick={save}>
            Salvar resumo
          </button>
        </div>
      </div>

      <div className="sum-meta-form">
        <div className="sum-form-grid">
          <div className="sum-span-2">
            <label className="label" htmlFor="se-title">Título</label>
            <input
              id="se-title"
              className="field"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex.: Atos administrativos"
            />
          </div>
          <div>
            <label className="label" htmlFor="se-subj">Matéria</label>
            <Select
              id="se-subj"
              value={subjectId}
              onChange={(val) => {
                setSubjectId(val);
                setTopicIds([]);
              }}
              ariaLabel="Matéria"
              options={[
                { value: '', label: 'Sem matéria' },
                ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
              ]}
            />
          </div>
          <div>
            <label className="label" htmlFor="se-src">Fonte</label>
            <Select
              id="se-src"
              value={source}
              onChange={(val) => setSource(val as SummarySource)}
              ariaLabel="Fonte"
              options={SUMMARY_SOURCES.map((s) => ({ value: s.id, label: s.label }))}
            />
          </div>
          <div>
            <label className="label" htmlFor="se-srclbl">Detalhe da fonte (opcional)</label>
            <input
              id="se-srclbl"
              className="field"
              value={sourceLabel}
              onChange={(e) => setSourceLabel(e.target.value)}
              placeholder="Ex.: Claude Opus"
            />
          </div>
          <div>
            <label className="label" htmlFor="se-status">Situação</label>
            <Select
              id="se-status"
              value={status}
              onChange={(val) => setStatus(val as SummaryStatus)}
              ariaLabel="Situação"
              options={[
                { value: 'a-conferir', label: 'A conferir' },
                { value: 'conferido', label: 'Conferido' },
              ]}
            />
          </div>
          <div className="sum-span-2">
            <label className="label" htmlFor="se-notes">Pontos a conferir (opcional)</label>
            <input
              id="se-notes"
              className="field"
              value={checkNotes}
              onChange={(e) => setCheckNotes(e.target.value)}
              placeholder="Ex.: Conferir prazo prescricional e súmula mais recente"
            />
          </div>
        </div>

        {selectedSubject && selectedSubject.topics.length > 0 && (
          <TopicMultiSelect
            topics={selectedSubject.topics}
            selectedIds={topicIds}
            onToggle={toggleTopic}
          />
        )}
      </div>

      <div className="sum-split">
        <div className="sum-split-pane">
          <div className="sum-pane-head">Markdown</div>
          <textarea
            className="field sum-md-input"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Escreva ou cole o resumo em Markdown…"
          />
        </div>
        <div className="sum-split-pane">
          <div className="sum-pane-head">Prévia</div>
          <div
            className="sum-md sum-preview-box"
            onClick={(e) => { if ((e.target as HTMLElement | null)?.closest('a')) e.preventDefault(); }}
            dangerouslySetInnerHTML={{ __html: preview.html }}
          />
        </div>
      </div>
    </div>
  );
}

function CreateSummaryModal({
  subjects,
  initialSubjectId,
  initialTopicIds,
  imported,
  onClose,
}: {
  subjects: Subject[];
  initialSubjectId?: string;
  initialTopicIds?: string[];
  imported?: SummaryImportResult;
  onClose: () => void;
}) {
  const { addSummary, openSummary, notify } = useStore.getState();

  const initialParsed = useMemo(() => {
    if (!imported) return null;
    const parsed = parseSummaryFrontmatter(imported.markdown);
    const matched = matchFrontmatterToEdital(parsed, subjects);
    return { parsed, matched };
  }, [imported, subjects]);

  const [title, setTitle] = useState(() => {
    if (initialParsed?.parsed.title) return initialParsed.parsed.title;
    if (imported?.fileName) return imported.fileName.replace(/\.(md|zip)$/i, '');
    return '';
  });
  const [subjectId, setSubjectId] = useState(() => initialParsed?.matched.subjectId || initialSubjectId || '');
  const [topicIds, setTopicIds] = useState<string[]>(() => initialParsed?.matched.topicIds.length ? initialParsed.matched.topicIds : (initialTopicIds || []));
  const [source, setSource] = useState<SummarySource>(() => initialParsed?.parsed.source || 'claude');
  const [sourceLabel, setSourceLabel] = useState(() => initialParsed?.parsed.sourceLabel || '');
  const [checkNotes, setCheckNotes] = useState('');
  const [content, setContent] = useState(() => initialParsed ? initialParsed.parsed.body : '');
  const [assets, setAssets] = useState<SummaryAssetFile[]>(() => imported?.assets || []);
  const [unmatchedSubject, setUnmatchedSubject] = useState<string | undefined>(() => initialParsed?.matched.unmatchedSubject);
  const [unmatchedTopics, setUnmatchedTopics] = useState<string[]>(() => initialParsed?.matched.unmatchedTopics || []);
  const [frontmatterNotice, setFrontmatterNotice] = useState<string | null>(() =>
    initialParsed?.parsed.hasFrontmatter ? 'Cabeçalho do arquivo lido automaticamente.' : null,
  );

  const selectedSubject = subjects.find((s) => s.id === subjectId);

  const assetMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const a of assets) map[a.relPath] = a.dataUrl;
    return map;
  }, [assets]);

  const preview = useMemo(
    () => renderSummaryMarkdown(content, assetMap),
    [content, assetMap],
  );

  const applyFrontmatterFromRaw = (raw: string): boolean => {
    const parsed = parseSummaryFrontmatter(raw);
    if (!parsed.hasFrontmatter) return false;

    const matched = matchFrontmatterToEdital(parsed, subjects);
    if (parsed.title) setTitle(parsed.title);
    if (matched.subjectId) {
      setSubjectId(matched.subjectId);
      setTopicIds(matched.topicIds);
    } else if (parsed.subjectName) {
      setTopicIds([]);
    }
    if (parsed.source) {
      setSource(parsed.source);
      setSourceLabel(parsed.sourceLabel || '');
    }
    setContent(parsed.body);
    setUnmatchedSubject(matched.unmatchedSubject);
    setUnmatchedTopics(matched.unmatchedTopics);
    setFrontmatterNotice('Cabeçalho detectado e campos preenchidos.');
    return true;
  };

  const handleSubjectChange = (nextSubjectId: string) => {
    setSubjectId(nextSubjectId);
    if (unmatchedSubject && nextSubjectId) setUnmatchedSubject(undefined);
    if (nextSubjectId && unmatchedTopics.length > 0) {
      const subj = subjects.find((s) => s.id === nextSubjectId);
      if (subj) {
        const rematch = matchFrontmatterToEdital(
          { subjectName: subj.name, topicNames: unmatchedTopics },
          [subj],
        );
        setTopicIds(rematch.topicIds);
        setUnmatchedTopics(rematch.unmatchedTopics);
        return;
      }
    }
    setTopicIds([]);
  };

  const toggleTopic = (tid: string) => {
    setTopicIds((cur) => (cur.includes(tid) ? cur.filter((x) => x !== tid) : [...cur, tid]));
  };

  const addImages = async () => {
    const picked = await bridge.summaryPickImages();
    if (!picked.length) return;
    setAssets((cur) => [...cur, ...picked]);
    setContent((cur) => insertImageMarkdown(cur, picked));
  };

  const save = async (close: () => void) => {
    const cleanTitle = title.trim();
    if (!cleanTitle || !content.trim()) return;
    const id = uid();
    if (assets.length) {
      await bridge.summarySaveAssets(id, assets);
    }
    addSummary(
      {
        title: cleanTitle,
        subjectId: subjectId || undefined,
        topicIds: subjectId ? topicIds : [],
        source,
        sourceLabel: sourceLabel.trim() || undefined,
        content: content.trim(),
        status: defaultStatusForSource(source),
        checkNotes: checkNotes.trim() || undefined,
      },
      id,
    );
    openSummary(id);
    notify('Resumo salvo.');
    close();
  };

  return (
    <Modal
      xl
      title={imported ? `Importar resumo · ${imported.fileName}` : 'Colar resumo'}
      onClose={onClose}
      footer={(close) => (
        <>
          <span className="left faint" style={{ fontSize: 12 }}>
            {assets.length > 0
              ? `${assets.length} ${assets.length === 1 ? 'imagem anexada' : 'imagens anexadas'}`
              : 'Dica: comece com --- para preencher título, matéria, tópicos e fonte sozinho.'}
          </span>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!title.trim() || !content.trim()} onClick={() => save(close)}>
            Salvar resumo
          </button>
        </>
      )}
    >
      {(unmatchedSubject || unmatchedTopics.length > 0) && (
        <div className="sum-unmatched-banner" role="status">
          <AlertTriangle size={16} />
          <div>
            <b>Alguns nomes do cabeçalho não bateram com o seu edital</b>
            {unmatchedSubject && (
              <p>Matéria não encontrada: <strong>{unmatchedSubject}</strong>. Escolha a matéria correspondente na lista abaixo.</p>
            )}
            {unmatchedTopics.length > 0 && (
              <p>
                {unmatchedTopics.length === 1 ? 'Tópico não encontrado' : 'Tópicos não encontrados'}:{' '}
                <strong>{unmatchedTopics.join(', ')}</strong>. Marque os tópicos certos abaixo antes de salvar.
              </p>
            )}
          </div>
          <button
            className="icon-btn sm"
            onClick={() => { setUnmatchedSubject(undefined); setUnmatchedTopics([]); }}
            aria-label="Dispensar aviso"
          >
            <X />
          </button>
        </div>
      )}

      {frontmatterNotice && !unmatchedSubject && unmatchedTopics.length === 0 && (
        <div className="sum-fm-ok">{frontmatterNotice}</div>
      )}

      <div className="sum-form-grid">
        <div className="sum-span-2">
          <label className="label" htmlFor="cm-title">Título</label>
          <input
            id="cm-title"
            className="field"
            autoFocus={!imported}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Ex.: Atos administrativos"
          />
        </div>
        <div>
          <label className="label" htmlFor="cm-subj">Matéria</label>
          <Select
            id="cm-subj"
            value={subjectId}
            onChange={handleSubjectChange}
            ariaLabel="Matéria"
            options={[
              { value: '', label: 'Sem matéria' },
              ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
            ]}
          />
        </div>
        <div>
          <label className="label" htmlFor="cm-src">Fonte</label>
          <Select
            id="cm-src"
            value={source}
            onChange={(val) => setSource(val as SummarySource)}
            ariaLabel="Fonte"
            options={SUMMARY_SOURCES.map((s) => ({ value: s.id, label: s.label }))}
          />
        </div>
        <div>
          <label className="label" htmlFor="cm-srclbl">Detalhe da fonte (opcional)</label>
          <input
            id="cm-srclbl"
            className="field"
            value={sourceLabel}
            onChange={(e) => setSourceLabel(e.target.value)}
            placeholder="Ex.: Claude Opus"
          />
        </div>
        <div className="sum-span-3">
          <label className="label" htmlFor="cm-notes">Pontos a conferir (opcional)</label>
          <input
            id="cm-notes"
            className="field"
            value={checkNotes}
            onChange={(e) => setCheckNotes(e.target.value)}
            placeholder="Ex.: Conferir súmulas e exceções na lei seca"
          />
        </div>
      </div>

      {selectedSubject && selectedSubject.topics.length > 0 && (
        <TopicMultiSelect
          topics={selectedSubject.topics}
          selectedIds={topicIds}
          onToggle={toggleTopic}
        />
      )}

      <div className="sum-split modal-split">
        <div className="sum-split-pane">
          <div className="sum-pane-head">
            <span>Markdown</span>
            <div style={{ display: 'inline-flex', gap: 6 }}>
              {/^---[ \t]*\r?\n/.test(content.replace(/^\uFEFF/, '')) && (
                <button type="button" className="btn ghost sm" onClick={() => applyFrontmatterFromRaw(content)}>
                  Ler cabeçalho
                </button>
              )}
              <button type="button" className="btn ghost sm" onClick={addImages}>
                <ImagePlus />Adicionar imagens
              </button>
            </div>
          </div>
          <textarea
            className="field sum-md-input"
            value={content}
            onChange={(e) => setContent(e.target.value)}
            onPaste={(e) => {
              const pasted = e.clipboardData.getData('text');
              if (pasted && /^---[ \t]*\r?\n/.test(pasted.replace(/^\uFEFF/, '')) && !content.trim()) {
                e.preventDefault();
                applyFrontmatterFromRaw(pasted);
              }
            }}
            placeholder={'Cole o resumo em Markdown aqui.\n\nSe começar com cabeçalho --- (titulo, materia, topicos, fonte), os campos são preenchidos sozinhos.'}
          />
        </div>
        <div className="sum-split-pane">
          <div className="sum-pane-head">Prévia</div>
          <div
            className="sum-md sum-preview-box"
            onClick={(e) => { if ((e.target as HTMLElement | null)?.closest('a')) e.preventDefault(); }}
            dangerouslySetInnerHTML={{ __html: preview.html || '<p class="sum-empty-preview">A prévia do resumo aparece aqui enquanto você cola ou escreve.</p>' }}
          />
        </div>
      </div>
    </Modal>
  );
}

function TopicMultiSelect({
  topics,
  selectedIds,
  onToggle,
}: {
  topics: Topic[];
  selectedIds: string[];
  onToggle: (id: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return topics;
    return topics.filter((t) => t.title.toLowerCase().includes(q));
  }, [topics, filter]);

  return (
    <div className="sum-topic-picker">
      <div className="sum-topic-picker-head">
        <span className="label" style={{ margin: 0 }}>
          Tópicos do edital ({selectedIds.length} {selectedIds.length === 1 ? 'selecionado' : 'selecionados'})
        </span>
        {topics.length > 8 && (
          <input
            className="field sum-topic-filter"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filtrar tópicos…"
            aria-label="Filtrar tópicos"
          />
        )}
      </div>
      <div className="sum-topic-list" role="group" aria-label="Tópicos do edital">
        {visible.map((t) => {
          const on = selectedIds.includes(t.id);
          return (
            <button
              key={t.id}
              type="button"
              className={`sum-topic-opt${on ? ' on' : ''}`}
              aria-pressed={on}
              onClick={() => onToggle(t.id)}
            >
              <span className="sum-topic-dot" />
              <span>{t.title}</span>
            </button>
          );
        })}
        {visible.length === 0 && <span className="faint" style={{ fontSize: 12, padding: 6 }}>Nenhum tópico encontrado.</span>}
      </div>
    </div>
  );
}

function BatchImportReportModal({
  report,
  subjects,
  onUpdateEntry,
  onDismissUnmatched,
  onOpenSummary,
  onClose,
}: {
  report: BatchImportReport;
  subjects: Subject[];
  onUpdateEntry: (id: string, patch: { subjectId?: string; topicIds?: string[]; unmatchedTopics?: string[] }) => void;
  onDismissUnmatched: (id: string) => void;
  onOpenSummary: (id: string) => void;
  onClose: () => void;
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => {
    const init: Record<string, boolean> = {};
    for (const e of report.entries) {
      if (e.unmatchedSubject || e.unmatchedTopics.length > 0 || !e.subjectId) {
        init[e.id] = true;
      }
    }
    return init;
  });

  const totalImages = report.entries.reduce((sum, e) => sum + e.assetsCount, 0);
  const needsAttentionCount = report.entries.filter(
    (e) => Boolean(e.unmatchedSubject) || e.unmatchedTopics.length > 0,
  ).length;

  const subjectById = useMemo(() => {
    const m = new Map<string, Subject>();
    for (const s of subjects) m.set(s.id, s);
    return m;
  }, [subjects]);

  const handleSubjectPick = (entry: BatchImportEntry, nextSubjectId: string) => {
    const subj = nextSubjectId ? subjectById.get(nextSubjectId) : undefined;
    if (subj && entry.unmatchedTopics.length > 0) {
      const rematch = matchFrontmatterToEdital(
        { subjectName: subj.name, topicNames: entry.unmatchedTopics },
        [subj],
      );
      onUpdateEntry(entry.id, {
        subjectId: subj.id,
        topicIds: rematch.topicIds,
        unmatchedTopics: rematch.unmatchedTopics,
      });
      return;
    }
    onUpdateEntry(entry.id, { subjectId: nextSubjectId || undefined, topicIds: [] });
  };

  const toggleTopic = (entry: BatchImportEntry, topicId: string) => {
    const next = entry.topicIds.includes(topicId)
      ? entry.topicIds.filter((x) => x !== topicId)
      : [...entry.topicIds, topicId];
    onUpdateEntry(entry.id, { topicIds: next });
  };

  return (
    <Modal
      wide
      title={`Resumo da importação · ${report.sourceName}`}
      onClose={onClose}
      footer={(close) => (
        <>
          <span className="left faint" style={{ fontSize: 12 }}>
            As alterações de matéria e tópicos são salvas automaticamente.
          </span>
          <button className="btn primary" onClick={close}>Concluir</button>
        </>
      )}
    >
      <div className={`sum-batch-banner${needsAttentionCount > 0 ? ' warn' : ' ok'}`}>
        {needsAttentionCount > 0 ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
        <div>
          <b>
            {report.entries.length} {report.entries.length === 1 ? 'resumo importado' : 'resumos importados'}
            {totalImages > 0 ? ` · ${totalImages} ${totalImages === 1 ? 'imagem' : 'imagens'}` : ''}
          </b>
          <p>
            {needsAttentionCount > 0
              ? `${needsAttentionCount} ${needsAttentionCount === 1 ? 'resumo teve matéria ou tópico não encontrado' : 'resumos tiveram matéria ou tópicos não encontrados'} no edital. Escolha abaixo para vincular.`
              : 'Todas as matérias e tópicos do cabeçalho foram ligados ao seu edital.'}
          </p>
        </div>
      </div>

      <div className="sum-batch-list">
        {report.entries.map((entry) => {
          const subj = entry.subjectId ? subjectById.get(entry.subjectId) : undefined;
          const hasUnmatched = Boolean(entry.unmatchedSubject) || entry.unmatchedTopics.length > 0;
          const isOpen = Boolean(expanded[entry.id]);

          return (
            <div key={entry.id} className={`sum-batch-row${hasUnmatched ? ' has-warn' : ''}`}>
              <div className="sum-batch-row-head">
                <div className="sum-batch-row-info">
                  <div className="sum-batch-row-title">
                    <span>{entry.title}</span>
                    {entry.folderName && <span className="sum-batch-folder">{entry.folderName}/</span>}
                  </div>
                  <div className="sum-batch-row-meta">
                    {subj ? (
                      <Mark ink={subj.ink} progress={1}>{subj.name}</Mark>
                    ) : (
                      <span className="faint">Sem matéria</span>
                    )}
                    <span className="num">
                      {entry.topicIds.length} {entry.topicIds.length === 1 ? 'tópico ligado' : 'tópicos ligados'}
                    </span>
                    {entry.assetsCount > 0 && (
                      <span className="num">
                        {entry.assetsCount} {entry.assetsCount === 1 ? 'imagem' : 'imagens'}
                      </span>
                    )}
                    {hasUnmatched && (
                      <span className="sum-batch-warn-tag">
                        {entry.unmatchedSubject && entry.unmatchedTopics.length > 0
                          ? 'Matéria e tópicos pendentes'
                          : entry.unmatchedSubject
                            ? 'Matéria não encontrada'
                            : `${entry.unmatchedTopics.length} ${entry.unmatchedTopics.length === 1 ? 'tópico não encontrado' : 'tópicos não encontrados'}`}
                      </span>
                    )}
                  </div>
                </div>
                <div className="sum-batch-row-actions">
                  <button
                    type="button"
                    className="btn ghost sm"
                    onClick={() => setExpanded((cur) => ({ ...cur, [entry.id]: !cur[entry.id] }))}
                  >
                    {isOpen ? 'Recolher' : 'Escolher tópicos'}
                  </button>
                  <button
                    type="button"
                    className="btn sm"
                    onClick={() => onOpenSummary(entry.id)}
                  >
                    Abrir
                  </button>
                </div>
              </div>

              {isOpen && (
                <div className="sum-batch-row-body">
                  {hasUnmatched && (
                    <div className="sum-batch-missing">
                      {entry.unmatchedSubject && (
                        <div>Matéria do cabeçalho não encontrada: <strong>{entry.unmatchedSubject}</strong></div>
                      )}
                      {entry.unmatchedTopics.length > 0 && (
                        <div>
                          {entry.unmatchedTopics.length === 1 ? 'Tópico não encontrado' : 'Tópicos não encontrados'}:{' '}
                          <strong>{entry.unmatchedTopics.join(', ')}</strong>
                        </div>
                      )}
                    </div>
                  )}

                  <div className="sum-batch-subj-row">
                    <label className="label" htmlFor={`bs-${entry.id}`} style={{ margin: 0 }}>Matéria</label>
                    <Select
                      id={`bs-${entry.id}`}
                      value={entry.subjectId || ''}
                      onChange={(val) => handleSubjectPick(entry, val)}
                      ariaLabel="Matéria"
                      options={[
                        { value: '', label: 'Sem matéria' },
                        ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                      ]}
                    />
                    {hasUnmatched && entry.subjectId && (
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => onDismissUnmatched(entry.id)}
                      >
                        Marcar resolvido
                      </button>
                    )}
                  </div>

                  {subj && subj.topics.length > 0 && (
                    <TopicMultiSelect
                      topics={subj.topics}
                      selectedIds={entry.topicIds}
                      onToggle={(tid) => toggleTopic(entry, tid)}
                    />
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
