import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  CheckSquare,
  Download,
  ExternalLink,
  Eye,
  FileText,
  FolderArchive,
  FolderOpen,
  ImagePlus,
  ListChecks,
  Minus,
  NotebookText,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge, type SummaryAssetFile, type SummaryImportResult } from '../lib/bridge';
import { useWeb, normalizeUrl } from '../lib/web';
import type { Subject, Summary, SummarySource, SummaryStatus, Topic } from '../lib/types';
import {
  SUMMARY_SOURCES,
  buildSummaryExportMarkdown,
  defaultStatusForSource,
  formatLawDate,
  matchFrontmatterToEdital,
  parseSummaryFrontmatter,
  renderSummaryMarkdown,
  slugifyFileName,
  summarySourceLabel,
  type TocHeading,
} from '../lib/summary';
import { Empty, Mark, Modal, inkVar, useMenu } from '../components/ui';
import { ask } from '../lib/confirm';
import { uid } from '../lib/util';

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

function fmtReads(count: number): string {
  if (!count) return 'Nunca revisado';
  return count === 1 ? '1 revisão' : `${count} revisões`;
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

export default function Summaries() {
  const summaries = useStore((s) => s.data.summaries) || [];
  const subjects = useStore((s) => s.data.subjects);
  const summaryOpen = useStore((s) => s.summaryOpen);
  const summaryDraft = useStore((s) => s.summaryDraft);
  const { openSummary, clearSummaryDraft, addSummary, updateSummary, notify } = useStore.getState();

  const [query, setQuery] = useState('');
  const [filterSubject, setFilterSubject] = useState<string>('all');
  const [filterSource, setFilterSource] = useState<'all' | SummarySource>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | SummaryStatus>('all');
  const [createModal, setCreateModal] = useState<null | {
    subjectId?: string;
    topicIds?: string[];
    imported?: SummaryImportResult;
  }>(null);
  const [batchReport, setBatchReport] = useState<BatchImportReport | null>(null);
  const [importingBatch, setImportingBatch] = useState(false);
  const importMenu = useMenu();
  const batchMenu = useMenu();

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
      .sort((a, b) => (b.lastReadAt || b.updatedAt) - (a.lastReadAt || a.updatedAt));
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
            updatedLawAt: parsed.updatedLawAt,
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
      { label: 'Importar .md ou .zip…', icon: <FileText />, onClick: () => handleImport('file') },
      { label: 'Importar pasta com imagens…', icon: <FolderOpen />, onClick: () => handleImport('folder') },
    ]);
  };

  const openBatchMenu = (e: React.MouseEvent) => {
    batchMenu.open(e, [
      { label: 'De um arquivo .zip…', icon: <FolderArchive />, onClick: () => handleBatchImport('zip') },
      { label: 'De uma pasta com subpastas…', icon: <FolderOpen />, onClick: () => handleBatchImport('folder') },
    ]);
  };

  if (activeSummary) {
    return (
      <div className="page sum-page-reader">
        <SummaryReader
          key={activeSummary.id}
          summary={activeSummary}
          subject={activeSummary.subjectId ? subjectMap.get(activeSummary.subjectId) : undefined}
          subjects={subjects}
          onBack={() => openSummary(null)}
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
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Resumos</h1>
          <p>
            {counts.total === 0
              ? 'Guarde resumos de IA e anotações ligados ao seu edital.'
              : `${counts.total} ${counts.total === 1 ? 'resumo' : 'resumos'}${counts.pending > 0 ? ` · ${counts.pending} a conferir` : ' · tudo conferido'}.`}
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={openBatchMenu} disabled={importingBatch}>
            <FolderArchive />{importingBatch ? 'Importando…' : 'Importar vários…'}
          </button>
          <button className="btn" onClick={openImportMenu}>
            <Upload />Importar arquivo
          </button>
          <button className="btn primary" onClick={() => setCreateModal({})}>
            <Plus />Colar resumo
          </button>
        </div>
      </div>

      {summaries.length === 0 ? (
        <Empty
          icon={<NotebookText size={20} />}
          title="Guarde seus resumos para o estudo reverso"
          text="Cole resumos feitos pelo Claude, ChatGPT, Gemini ou escritos por você, ligados às matérias e tópicos do edital para revisar rápido depois das questões."
        >
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => setCreateModal({})}>
              <Plus />Colar resumo
            </button>
            <button className="btn" onClick={openImportMenu}>
              <Upload />Importar arquivo
            </button>
            <button className="btn" onClick={openBatchMenu} disabled={importingBatch}>
              <FolderArchive />Importar vários…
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

            <select
              className="field sum-filter-select"
              value={filterSubject}
              onChange={(e) => setFilterSubject(e.target.value)}
              aria-label="Filtrar por matéria"
            >
              <option value="all">Todas as matérias</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
              {summaries.some((s) => !s.subjectId || !subjectMap.has(s.subjectId)) && (
                <option value="__none__">Sem matéria</option>
              )}
            </select>

            <select
              className="field sum-filter-select"
              value={filterSource}
              onChange={(e) => setFilterSource(e.target.value as 'all' | SummarySource)}
              aria-label="Filtrar por fonte"
            >
              <option value="all">Todas as fontes</option>
              {SUMMARY_SOURCES.map((src) => (
                <option key={src.id} value={src.id}>{src.label}</option>
              ))}
            </select>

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
                    <span className="faint num" style={{ fontSize: 12 }}>
                      {items.length} {items.length === 1 ? 'resumo' : 'resumos'}
                    </span>
                  </div>
                  <div className="sum-cards">
                    {items.map((item) => {
                      const topics = subject
                        ? item.topicIds
                            .map((tid) => subject.topics.find((t) => t.id === tid))
                            .filter((t): t is Topic => Boolean(t))
                        : [];
                      const lawDate = formatLawDate(item.updatedLawAt);
                      return (
                        <button
                          key={item.id}
                          className="sum-card"
                          onClick={() => openSummary(item.id)}
                        >
                          <div className="sum-card-top">
                            <span className="sum-card-title">{item.title}</span>
                            <span className={`sum-status ${item.status}`}>
                              {item.status === 'conferido' ? 'Conferido' : 'A conferir'}
                            </span>
                          </div>

                          {topics.length > 0 && (
                            <div className="sum-card-topics">
                              {topics.slice(0, 4).map((t) => (
                                <span key={t.id} className="sum-topic-chip">{t.title}</span>
                              ))}
                              {topics.length > 4 && (
                                <span className="sum-topic-chip more">+{topics.length - 4}</span>
                              )}
                            </div>
                          )}

                          <div className="sum-card-meta">
                            <span className="sum-source-pill">{summarySourceLabel(item.source, item.sourceLabel)}</span>
                            {lawDate && (
                              <span className="sum-meta-item num">
                                <CalendarClock size={12} />Atualizado até {lawDate}
                              </span>
                            )}
                            <span className="sum-meta-item num">
                              <Eye size={12} />{fmtReads(item.readCount)}
                            </span>
                          </div>
                        </button>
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
          onClose={() => setCreateModal(null)}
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
      {batchMenu.node}
    </div>
  );
}

function SummaryReader({
  summary,
  subject,
  subjects,
  onBack,
}: {
  summary: Summary;
  subject?: Subject;
  subjects: Subject[];
  onBack: () => void;
}) {
  const { updateSummary, removeSummary, addTask, go, notify } = useStore.getState();
  const [assets, setAssets] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState(false);
  const [fontSize, setFontSize] = useState<number>(readSavedFont);
  const [activeHeading, setActiveHeading] = useState<string>('');
  const [editingCheckNotes, setEditingCheckNotes] = useState(false);
  const [checkNotesDraft, setCheckNotesDraft] = useState(summary.checkNotes || '');
  const articleRef = useRef<HTMLDivElement>(null);
  const tecMenu = useMenu();

  useEffect(() => {
    let alive = true;
    bridge.summaryLoadAssets(summary.id).then((map) => {
      if (alive) setAssets(map || {});
    });
    return () => {
      alive = false;
    };
  }, [summary.id]);

  useEffect(() => {
    setCheckNotesDraft(summary.checkNotes || '');
  }, [summary.checkNotes]);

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

  const rendered = useMemo(
    () => renderSummaryMarkdown(summary.content, assets),
    [summary.content, assets],
  );

  const changeFont = (delta: number) => {
    setFontSize((cur) => {
      const next = Math.max(MIN_FONT, Math.min(MAX_FONT, cur + delta));
      try { localStorage.setItem(FONT_STORAGE_KEY, String(next)); } catch {}
      return next;
    });
  };

  // Acompanha a seção visível no sumário lateral
  useEffect(() => {
    if (editing || !rendered.toc.length) return;
    const container = document.querySelector('.main');
    if (!container) return;
    const onScroll = () => {
      const topOffset = 120;
      let current = rendered.toc[0]?.id || '';
      for (const h of rendered.toc) {
        const el = document.getElementById(h.id);
        if (!el) continue;
        if (el.getBoundingClientRect().top <= topOffset) current = h.id;
      }
      setActiveHeading(current);
    };
    onScroll();
    container.addEventListener('scroll', onScroll, { passive: true });
    return () => container.removeEventListener('scroll', onScroll);
  }, [editing, rendered.toc]);

  const scrollToHeading = (id: string) => {
    const el = document.getElementById(id);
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
    go('questoes');
    notify('Nenhum tópico deste resumo tem caderno do TecConcursos vinculado. Você pode vincular na tela Matérias.');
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
    const confirmed = await ask(`Excluir “${summary.title}”?`, {
      text: 'O resumo e as imagens vinculadas a ele serão removidos deste computador.',
      action: 'Excluir resumo',
      danger: true,
    });
    if (!confirmed) return;
    removeSummary(summary.id);
    notify('Resumo excluído.');
  };

  const toggleStatus = () => {
    const next: SummaryStatus = summary.status === 'conferido' ? 'a-conferir' : 'conferido';
    updateSummary(summary.id, { status: next });
    notify(next === 'conferido' ? 'Resumo marcado como conferido.' : 'Resumo voltou para a conferir.');
  };

  const onMarkdownClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const anchor = (e.target as HTMLElement | null)?.closest('a');
    if (!anchor) return;
    const href = anchor.getAttribute('href') || '';
    if (!href) return;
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
        w.open(href, { title: anchor.textContent?.trim() || href });
        go('web');
      }
    }
  };

  if (editing) {
    return (
      <SummaryEditor
        summary={summary}
        subjects={subjects}
        assets={assets}
        onAssetsChange={setAssets}
        onCancel={() => setEditing(false)}
        onSaved={() => setEditing(false)}
      />
    );
  }

  const lawDate = formatLawDate(summary.updatedLawAt);

  return (
    <div className="sum-reader-shell">
      <div className="sum-reader-bar">
        <button className="btn ghost" onClick={onBack}>
          <ArrowLeft />Resumos
        </button>

        <div className="sum-reader-actions">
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

          <button className="btn" onClick={toggleStatus}>
            {summary.status === 'conferido' ? (
              <><RotateCcw />Voltar para a conferir</>
            ) : (
              <><CheckCircle2 />Marcar como conferido</>
            )}
          </button>

          <button className="btn" onClick={() => setEditing(true)}>
            <Pencil />Editar
          </button>

          <button className="btn primary" onClick={handleSolveQuestions}>
            <ListChecks />Resolver questões
          </button>

          <button className="btn" onClick={handleCreateReviewTask}>
            <CheckSquare />Criar tarefa de revisão
          </button>

          <button className="btn" onClick={handleExport}>
            <Download />Exportar .md
          </button>

          <button className="icon-btn" onClick={handleDelete} aria-label="Excluir resumo" title="Excluir resumo">
            <Trash2 />
          </button>
        </div>
      </div>

      <div className="sum-reader-grid">
        <article className="sum-reader-col">
          <header className="sum-reader-head">
            <div className="sum-reader-meta-top">
              {subject && <Mark ink={subject.ink} progress={1}>{subject.name}</Mark>}
              <span className={`sum-status ${summary.status}`}>
                {summary.status === 'conferido' ? 'Conferido' : 'A conferir'}
              </span>
              <span className="sum-source-pill">{summarySourceLabel(summary.source, summary.sourceLabel)}</span>
              {lawDate && (
                <span className="sum-meta-item num">
                  <CalendarClock size={13} />Atualizado até {lawDate}
                </span>
              )}
              <span className="sum-meta-item num">
                <Eye size={13} />{fmtReads(summary.readCount)}
              </span>
            </div>

            <h1 className="sum-reader-title">{summary.title}</h1>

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

          <div
            ref={articleRef}
            className="sum-md"
            style={{ fontSize }}
            onClick={onMarkdownClick}
            dangerouslySetInnerHTML={{ __html: rendered.html }}
          />
        </article>

        {rendered.toc.length > 0 && (
          <aside className="sum-toc" aria-label="Sumário">
            <div className="sum-toc-inner">
              <div className="sum-toc-title">Neste resumo</div>
              <nav>
                {rendered.toc.map((h: TocHeading) => (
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
      {tecMenu.node}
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
  const [updatedLawAt, setUpdatedLawAt] = useState(summary.updatedLawAt || '');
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
      updatedLawAt: updatedLawAt || undefined,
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
            <select
              id="se-subj"
              className="field"
              value={subjectId}
              onChange={(e) => {
                setSubjectId(e.target.value);
                setTopicIds([]);
              }}
            >
              <option value="">Sem matéria</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="se-src">Fonte</label>
            <select
              id="se-src"
              className="field"
              value={source}
              onChange={(e) => setSource(e.target.value as SummarySource)}
            >
              {SUMMARY_SOURCES.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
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
            <label className="label" htmlFor="se-law">Atualizado até</label>
            <input
              id="se-law"
              type="date"
              className="field"
              value={updatedLawAt}
              onChange={(e) => setUpdatedLawAt(e.target.value)}
            />
          </div>
          <div>
            <label className="label" htmlFor="se-status">Situação</label>
            <select
              id="se-status"
              className="field"
              value={status}
              onChange={(e) => setStatus(e.target.value as SummaryStatus)}
            >
              <option value="a-conferir">A conferir</option>
              <option value="conferido">Conferido</option>
            </select>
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
  const [updatedLawAt, setUpdatedLawAt] = useState(() => initialParsed?.parsed.updatedLawAt || '');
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
    if (parsed.updatedLawAt) setUpdatedLawAt(parsed.updatedLawAt);
    setContent(parsed.body);
    setUnmatchedSubject(matched.unmatchedSubject);
    setUnmatchedTopics(matched.unmatchedTopics);
    setFrontmatterNotice('Cabeçalho detectado e campos preenchidos.');
    return true;
  };

  // Quando o usuário escolhe uma matéria manualmente após uma matéria não bater, tenta casar os tópicos pendentes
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

  const save = async () => {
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
        updatedLawAt: updatedLawAt || undefined,
        checkNotes: checkNotes.trim() || undefined,
      },
      id,
    );
    openSummary(id);
    notify('Resumo salvo.');
    onClose();
  };

  return (
    <Modal
      xl
      title={imported ? `Importar resumo · ${imported.fileName}` : 'Colar resumo'}
      onClose={onClose}
      footer={
        <>
          <span className="left faint" style={{ fontSize: 12 }}>
            {assets.length > 0
              ? `${assets.length} ${assets.length === 1 ? 'imagem anexada' : 'imagens anexadas'}`
              : 'Dica: comece com --- para preencher título, matéria, tópicos e fonte sozinho.'}
          </span>
          <button className="btn ghost" onClick={onClose}>Cancelar</button>
          <button className="btn primary" disabled={!title.trim() || !content.trim()} onClick={save}>
            Salvar resumo
          </button>
        </>
      }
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
          <select
            id="cm-subj"
            className="field"
            value={subjectId}
            onChange={(e) => handleSubjectChange(e.target.value)}
          >
            <option value="">Sem matéria</option>
            {subjects.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="cm-src">Fonte</label>
          <select
            id="cm-src"
            className="field"
            value={source}
            onChange={(e) => setSource(e.target.value as SummarySource)}
          >
            {SUMMARY_SOURCES.map((s) => (
              <option key={s.id} value={s.id}>{s.label}</option>
            ))}
          </select>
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
        <div>
          <label className="label" htmlFor="cm-law">Atualizado até (opcional)</label>
          <input
            id="cm-law"
            type="date"
            className="field"
            value={updatedLawAt}
            onChange={(e) => setUpdatedLawAt(e.target.value)}
          />
        </div>
        <div className="sum-span-2">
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
            placeholder={'Cole o resumo em Markdown aqui.\n\nSe começar com cabeçalho --- (titulo, materia, topicos, fonte, atualizado_em), os campos são preenchidos sozinhos.'}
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
      footer={
        <>
          <span className="left faint" style={{ fontSize: 12 }}>
            As alterações de matéria e tópicos são salvas automaticamente.
          </span>
          <button className="btn primary" onClick={onClose}>Concluir</button>
        </>
      }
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
                    <select
                      id={`bs-${entry.id}`}
                      className="field"
                      value={entry.subjectId || ''}
                      onChange={(e) => handleSubjectPick(entry, e.target.value)}
                    >
                      <option value="">Sem matéria</option>
                      {subjects.map((s) => (
                        <option key={s.id} value={s.id}>{s.name}</option>
                      ))}
                    </select>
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

