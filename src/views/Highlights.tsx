import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Columns2, Copy, Crop, ExternalLink, FileText, Globe, Highlighter, Layers, NotebookText, RefreshCw, ScanSearch, Search, Sparkles, Trash2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { HL_COLORS, extractHighlightText, loadPdf, type Note } from '../lib/pdf';
import { useWeb, normalizeUrl } from '../lib/web';
import { openAiWidget, startSnipToAi } from '../lib/aiWidget';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { ask } from '../lib/confirm';
import { googleSearchUrl, inkHex } from '../lib/util';
import type { PdfDoc, Subject, Summary, SummaryHighlight, Topic } from '../lib/types';
import { Empty, Mark, Select, inkVar, useMenu } from '../components/ui';
import { shouldIgnoreViewShortcut } from '../lib/uiGuards';

type HlNote = Extract<Note, { type: 'hl' }>;

type HighlightEntry =
  | {
      kind: 'pdf';
      key: string;
      pdf: PdfDoc;
      note: HlNote;
      subjectId: string | null;
      topicId: string | null;
      excerptLabel?: string;
      text: string;
      color: string;
      docKey: string;
      docTitle: string;
      sortOrder: number;
    }
  | {
      kind: 'summary';
      key: string;
      summary: Summary;
      hl: SummaryHighlight;
      subjectId: string | null;
      topicId: string | null;
      text: string;
      color: string;
      docKey: string;
      docTitle: string;
      sortOrder: number;
    };

const UNLINKED_SUBJ = '__none__';
const GENERAL_TOPIC = '__general__';

export default function Highlights({ embedded = false }: { embedded?: boolean } = {}) {
  const subjects = useStore((s) => s.data.subjects);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const { openPdf, openWebPdf, updatePdf, openSummary, openWebSummary, updateSummary, go, openSummaries, searchFlashcards, notify } = useStore.getState();
  const hlCtxMenu = useMenu();

  const [notesByPdf, setNotesByPdf] = useState<Record<string, Note[]>>({});
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [q, setQ] = useState('');
  const [sourceKind, setSourceKind] = useState<'all' | 'pdf' | 'summary'>('all');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [docFilter, setDocFilter] = useState('all');
  const [colorFilter, setColorFilter] = useState('all');
  const [reloadSeq, setReloadSeq] = useState(0);

  useEffect(() => {
    const hasFilter = Boolean(q) || sourceKind !== 'all' || subjectFilter !== 'all' || docFilter !== 'all' || colorFilter !== 'all';
    if (!hasFilter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (shouldIgnoreViewShortcut(e.target, { blockWhenDrawerOpen: true })) return;
      setQ('');
      setSourceKind('all');
      setSubjectFilter('all');
      setDocFilter('all');
      setColorFilter('all');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [q, sourceKind, subjectFilter, docFilter, colorFilter]);

  // Carrega marcações salvas de todos os PDFs e extrai texto de highlights antigos que ainda não tinham texto salvo
  useEffect(() => {
    let cancelled = false;
    setLoading(true);

    (async () => {
      const map: Record<string, Note[]> = {};
      await Promise.all(
        pdfs.map(async (p) => {
          const saved = await bridge.pdfNotesGet(p.path);
          if (Array.isArray(saved) && saved.length) {
            map[p.id] = saved;
          }
        }),
      );
      if (cancelled) return;
      setNotesByPdf(map);
      setLoading(false);

      const needingExtract = pdfs.filter((p) =>
        (map[p.id] || []).some((n) => n.type === 'hl' && !n.text),
      );
      if (!needingExtract.length) return;

      setExtracting(true);
      for (const p of needingExtract) {
        if (cancelled) break;
        const r = await bridge.pdfRead(p.path);
        if (cancelled || !r.ok) continue;
        let pdfProxy: any = null;
        try {
          pdfProxy = await loadPdf(r.data.slice());
          if (cancelled) { pdfProxy?.loadingTask?.destroy?.(); break; }
          const currentNotes = map[p.id] || [];
          let changed = false;
          const enriched: Note[] = [];
          for (const n of currentNotes) {
            if (n.type === 'hl' && !n.text) {
              const extracted = await extractHighlightText(pdfProxy, n.page, n.rects);
              if (extracted) {
                enriched.push({ ...n, text: extracted });
                changed = true;
                continue;
              }
            }
            enriched.push(n);
          }
          if (changed && !cancelled) {
            map[p.id] = enriched;
            setNotesByPdf((prev) => ({ ...prev, [p.id]: enriched }));
            bridge.pdfNotesSet(p.path, enriched);
          }
        } catch {
          // Ignora PDFs indisponíveis ou com senha
        } finally {
          pdfProxy?.loadingTask?.destroy?.();
        }
      }
      if (!cancelled) setExtracting(false);
    })();

    return () => { cancelled = true; };
  }, [pdfs.map((p) => `${p.id}:${p.notes || 0}`).join('|'), reloadSeq]);

  const entries = useMemo<HighlightEntry[]>(() => {
    const out: HighlightEntry[] = [];

    for (const pdf of pdfs) {
      const list = notesByPdf[pdf.id] || [];
      for (const n of list) {
        if (n.type !== 'hl') continue;
        const matchExcerpt = (pdf.excerpts || []).find(
          (ex) => n.page >= ex.startPage && n.page <= (ex.endPage ?? ex.startPage),
        );
        const subjectId = matchExcerpt?.subjectId || pdf.subjectId || null;
        const topicId = matchExcerpt?.topicId || (subjectId === pdf.subjectId ? pdf.topicId || null : null);
        out.push({
          kind: 'pdf',
          key: `pdf:${pdf.id}:${n.id}`,
          pdf,
          note: n,
          subjectId,
          topicId,
          excerptLabel: matchExcerpt?.label,
          text: n.text?.trim() || '',
          color: n.color,
          docKey: `pdf:${pdf.id}`,
          docTitle: pdf.name,
          sortOrder: n.page,
        });
      }
    }

    for (const sum of summaries) {
      const list = sum.highlights || [];
      for (const hl of list) {
        const subjectId = sum.subjectId || null;
        const topicId = sum.topicIds[0] || null;
        out.push({
          kind: 'summary',
          key: `sum:${sum.id}:${hl.id}`,
          summary: sum,
          hl,
          subjectId,
          topicId,
          text: hl.text.trim(),
          color: hl.color,
          docKey: `sum:${sum.id}`,
          docTitle: sum.title,
          sortOrder: hl.startOffset ?? hl.createdAt,
        });
      }
    }

    out.sort((a, b) => a.docTitle.localeCompare(b.docTitle, 'pt-BR', { sensitivity: 'base', numeric: true }) || a.sortOrder - b.sortOrder);
    return out;
  }, [pdfs, notesByPdf, summaries]);

  const subjectIdSet = useMemo(() => new Set(subjects.map((s) => s.id)), [subjects]);

  useEffect(() => {
    if (subjectFilter !== 'all' && subjectFilter !== UNLINKED_SUBJ) {
      useStore.getState().reportStudySubject(subjectFilter);
    }
  }, [subjectFilter]);

  const kindCounts = useMemo(() => {
    let pdf = 0;
    let summary = 0;
    for (const e of entries) {
      if (e.kind === 'pdf') pdf++;
      else summary++;
    }
    return { all: entries.length, pdf, summary };
  }, [entries]);

  const docsWithHighlights = useMemo(() => {
    const filteredForDocs = entries.filter((e) => {
      if (sourceKind !== 'all' && e.kind !== sourceKind) return false;
      if (subjectFilter === 'all') return true;
      const sid = e.subjectId && subjectIdSet.has(e.subjectId) ? e.subjectId : UNLINKED_SUBJ;
      return sid === subjectFilter;
    });
    const pdfIds = new Set<string>();
    const sumIds = new Set<string>();
    for (const e of filteredForDocs) {
      if (e.kind === 'pdf') pdfIds.add(e.pdf.id);
      else sumIds.add(e.summary.id);
    }
    return {
      pdfs: pdfs
        .filter((p) => pdfIds.has(p.id))
        .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { sensitivity: 'base', numeric: true })),
      summaries: summaries
        .filter((s) => sumIds.has(s.id))
        .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base', numeric: true })),
    };
  }, [entries, pdfs, summaries, sourceKind, subjectFilter, subjectIdSet]);

  const filtered = useMemo(() => {
    const nq = q.trim().toLowerCase();
    return entries.filter((e) => {
      if (sourceKind !== 'all' && e.kind !== sourceKind) return false;
      if (subjectFilter !== 'all') {
        const sid = e.subjectId && subjectIdSet.has(e.subjectId) ? e.subjectId : UNLINKED_SUBJ;
        if (sid !== subjectFilter) return false;
      }
      if (docFilter !== 'all' && e.docKey !== docFilter) return false;
      if (colorFilter !== 'all' && e.color.toLowerCase() !== colorFilter.toLowerCase()) return false;
      if (nq) {
        const subj = subjects.find((s) => s.id === e.subjectId);
        const topic = subj?.topics.find((t) => t.id === e.topicId);
        const extra = e.kind === 'pdf' ? (e.excerptLabel || '') : (e.hl.headingText || '');
        const hay = `${e.text} ${e.docTitle} ${subj?.name || ''} ${topic?.title || ''} ${extra}`.toLowerCase();
        if (!hay.includes(nq)) return false;
      }
      return true;
    });
  }, [entries, sourceKind, subjectFilter, docFilter, colorFilter, q, subjects, subjectIdSet]);

  const grouped = useMemo(() => {
    const bySubj = new Map<string, { subject: Subject | null; topics: Map<string, { topic: Topic | null; items: HighlightEntry[] }> }>();

    for (const item of filtered) {
      const sid = item.subjectId && subjects.some((s) => s.id === item.subjectId) ? item.subjectId : UNLINKED_SUBJ;
      const subject = sid === UNLINKED_SUBJ ? null : (subjects.find((s) => s.id === sid) || null);
      if (!bySubj.has(sid)) bySubj.set(sid, { subject, topics: new Map() });
      const sGroup = bySubj.get(sid)!;

      const tid = subject && item.topicId && subject.topics.some((t) => t.id === item.topicId) ? item.topicId : GENERAL_TOPIC;
      const topic = tid === GENERAL_TOPIC ? null : (subject?.topics.find((t) => t.id === tid) || null);
      if (!sGroup.topics.has(tid)) sGroup.topics.set(tid, { topic, items: [] });
      sGroup.topics.get(tid)!.items.push(item);
    }

    const subjOrder = new Map(subjects.map((s, idx) => [s.id, idx]));
    const list = [...bySubj.entries()].sort(([a], [b]) => {
      if (a === UNLINKED_SUBJ) return 1;
      if (b === UNLINKED_SUBJ) return -1;
      return (subjOrder.get(a) ?? 9999) - (subjOrder.get(b) ?? 9999);
    });

    return list.map(([sid, sGroup]) => {
      const topicOrder = new Map((sGroup.subject?.topics || []).map((t, idx) => [t.id, idx]));
      const topicList = [...sGroup.topics.entries()]
        .sort(([a], [b]) => {
          if (a === GENERAL_TOPIC) return 1;
          if (b === GENERAL_TOPIC) return -1;
          return (topicOrder.get(a) ?? 9999) - (topicOrder.get(b) ?? 9999);
        })
        .map(([tid, tGroup]) => ({
          id: tid,
          topic: tGroup.topic,
          items: [...tGroup.items].sort(
            (a, b) => a.docTitle.localeCompare(b.docTitle, 'pt-BR', { sensitivity: 'base', numeric: true }) || a.sortOrder - b.sortOrder,
          ),
        }));
      const total = topicList.reduce((acc, tg) => acc + tg.items.length, 0);
      return { id: sid, subject: sGroup.subject, topics: topicList, total };
    });
  }, [filtered, subjects]);

  const handleDelete = async (entry: HighlightEntry) => {
    const label = entry.kind === 'pdf' ? 'Apagar esta marcação do PDF?' : 'Apagar esta marcação do resumo?';
    const fallbackDesc = entry.kind === 'pdf'
      ? `Marcação na página ${entry.note.page} de ${entry.pdf.name}.`
      : `Marcação em ${entry.summary.title}.`;
    const ok = await ask(label, {
      text: entry.text ? `“${entry.text.slice(0, 110)}${entry.text.length > 110 ? '…' : ''}”` : fallbackDesc,
      action: 'Apagar marcação',
      danger: true,
    });
    if (!ok) return;

    if (entry.kind === 'pdf') {
      const prev = notesByPdf[entry.pdf.id] || [];
      const next = prev.filter((n) => n.id !== entry.note.id);
      setNotesByPdf((cur) => ({ ...cur, [entry.pdf.id]: next }));
      await bridge.pdfNotesSet(entry.pdf.path, next);
      updatePdf(entry.pdf.id, { notes: next.length });
    } else {
      const next = (entry.summary.highlights || []).filter((h) => h.id !== entry.hl.id);
      updateSummary(entry.summary.id, { highlights: next });
    }
    notify('Marcação apagada.');
  };

  const handleCopyAll = () => {
    if (!filtered.length) return;
    const lines: string[] = [];
    for (const sg of grouped) {
      lines.push(`# ${sg.subject?.name || 'Sem disciplina'}`);
      for (const tg of sg.topics) {
        if (tg.topic) lines.push(`## ${tg.topic.title}`);
        for (const it of tg.items) {
          if (it.kind === 'pdf') {
            const text = it.text || `(marcação na p. ${it.note.page})`;
            lines.push(`- ${text} [${it.pdf.name}, p. ${it.note.page}]`);
          } else {
            const loc = it.hl.headingText ? `, ${it.hl.headingText}` : '';
            lines.push(`- ${it.text} [Resumo: ${it.summary.title}${loc}]`);
          }
        }
        lines.push('');
      }
    }
    navigator.clipboard?.writeText(lines.join('\n').trim()).catch(() => {});
    notify(`${filtered.length} ${filtered.length === 1 ? 'marcação copiada' : 'marcações copiadas'}.`);
  };

  const searchInGoogle = (text: string) => {
    useWeb.getState().open(googleSearchUrl(text), {
      title: `Google · ${text.length > 36 ? `${text.slice(0, 36)}…` : text}`,
    });
    go('web');
  };

  const openHighlightContextMenu = (e: React.MouseEvent, entry: HighlightEntry) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, select')) return;
    const sel = window.getSelection();
    const cardEl = e.currentTarget as HTMLElement;
    const selectedText = sel && !sel.isCollapsed && cardEl.contains(sel.anchorNode)
      ? sel.toString().replace(/\s+/g, ' ').trim()
      : '';
    const activeText = selectedText || entry.text;
    if (!activeText) return;
    e.preventDefault();
    e.stopPropagation();
    const sourceLabel = entry.kind === 'pdf'
      ? `${entry.pdf.name} · p. ${entry.note.page}`
      : entry.summary.title;
    const cardSource = entry.kind === 'pdf'
      ? { kind: 'pdf' as const, id: entry.pdf.id, title: entry.pdf.name, page: entry.note.page }
      : { kind: 'summary' as const, id: entry.summary.id, title: entry.summary.title };

    hlCtxMenu.open(e, [
      {
        label: 'Copiar',
        icon: <Copy />,
        shortcut: 'Ctrl+C',
        onClick: () => {
          navigator.clipboard?.writeText(activeText).catch(() => {});
          notify('Trecho copiado.');
        },
      },
      'sep',
      {
        label: 'Perguntar à IA',
        icon: <Sparkles />,
        tone: 'fire',
        onClick: () => openAiWidget({
          text: activeText,
          title: entry.docTitle,
          sourceLabel,
        }),
      },
      {
        label: 'Recortar print para IA',
        icon: <Crop />,
        tone: 'fire',
        onClick: () => startSnipToAi({
          title: entry.docTitle,
          sourceLabel,
        }),
      },
      {
        label: 'Procurar em cards',
        icon: <ScanSearch />,
        tone: 'amber',
        onClick: () => searchFlashcards(activeText),
      },
      {
        label: 'Criar flashcard',
        icon: <Layers />,
        tone: 'amber',
        onClick: () => openFlashcardModal({
          front: activeText,
          aiSourceText: activeText,
          subjectId: entry.subjectId || undefined,
          topicId: entry.topicId || undefined,
          source: cardSource,
        }),
      },
      'sep',
      {
        label: 'Pesquisar no Google',
        icon: <Search />,
        onClick: () => searchInGoogle(activeText),
      },
    ]);
  };

  const openTec = (topic: Topic) => {
    if (!topic.tecUrl) return;
    const url = normalizeUrl(topic.tecUrl);
    const w = useWeb.getState();
    const existing = w.tabs.find((tab) => !tab.closing && tab.current === url);
    if (existing) w.activate(existing.id);
    else w.open(url, { title: `Tec · ${topic.title}` });
    go('web');
  };

  const totalPdfsWithHl = useMemo(
    () => new Set(entries.filter((e) => e.kind === 'pdf').map((e) => e.docKey)).size,
    [entries],
  );
  const totalSumsWithHl = useMemo(
    () => new Set(entries.filter((e) => e.kind === 'summary').map((e) => e.docKey)).size,
    [entries],
  );

  const summarySubtitle = useMemo(() => {
    if (loading && entries.length === 0) return 'Carregando marcações dos seus PDFs e resumos…';
    if (!entries.length) return 'Seus marca-textos em PDFs e resumos aparecem aqui, separados por disciplina e assunto.';
    const parts: string[] = [];
    if (totalPdfsWithHl > 0) parts.push(`${totalPdfsWithHl} ${totalPdfsWithHl === 1 ? 'PDF' : 'PDFs'}`);
    if (totalSumsWithHl > 0) parts.push(`${totalSumsWithHl} ${totalSumsWithHl === 1 ? 'resumo' : 'resumos'}`);
    return `${entries.length} ${entries.length === 1 ? 'marcação' : 'marcações'} em ${parts.join(' e ')}, organizadas por disciplina e assunto.`;
  }, [loading, entries.length, totalPdfsWithHl, totalSumsWithHl]);

  return (
    <div className={embedded ? 'lib-embedded' : 'page'}>
      {embedded ? (
        <div className="q-emb-bar">
          <div className="q-emb-meta">{summarySubtitle}</div>
          <div className="actions">
            {extracting && <span className="faint" style={{ fontSize: 12.5, alignSelf: 'center', marginRight: 6 }}>Lendo PDFs…</span>}
            {filtered.length > 0 && (
              <button className="btn sm" onClick={handleCopyAll} title="Copiar todas as marcações filtradas">
                <Copy />Copiar visíveis
              </button>
            )}
            <button className="icon-btn sm" onClick={() => setReloadSeq((n) => n + 1)} aria-label="Atualizar marcações" title="Atualizar marcações">
              <RefreshCw className={loading || extracting ? 'spinning' : ''} />
            </button>
          </div>
        </div>
      ) : (
        <div className="page-head">
          <div>
            <h1>Marcações</h1>
            <p>{summarySubtitle}</p>
          </div>
          <div className="actions">
            <button className="btn" onClick={() => useStore.getState().openLibrary('arquivos')}>
              <ArrowLeft />Arquivos
            </button>
            <button className="btn" onClick={() => openSummaries()}>
              <NotebookText />Resumos
            </button>
            {extracting && <span className="faint" style={{ fontSize: 12.5, alignSelf: 'center', marginRight: 6 }}>Lendo textos dos PDFs…</span>}
            {filtered.length > 0 && (
              <button className="btn" onClick={handleCopyAll} title="Copiar todas as marcações filtradas">
                <Copy />Copiar visíveis
              </button>
            )}
            <button className="icon-btn" onClick={() => setReloadSeq((n) => n + 1)} aria-label="Atualizar marcações" title="Atualizar marcações">
              <RefreshCw className={loading || extracting ? 'spinning' : ''} />
            </button>
          </div>
        </div>
      )}

      {!loading && entries.length === 0 ? (
        <Empty
          icon={<Highlighter size={20} />}
          title="Nenhuma marcação ainda"
          text="Abra um PDF ou resumo, use a ferramenta Marca-texto (H) para destacar trechos importantes e eles aparecerão organizados aqui."
        >
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            <button className="btn primary" onClick={() => openSummaries()}><NotebookText />Ir para Resumos</button>
            <button className="btn" onClick={() => openPdf(null)}><FileText />Ir para Arquivos</button>
          </div>
        </Empty>
      ) : (
        <>
          <div className="hl-filters">
            <div className="hl-search">
              <Search size={14} />
              <input
                className="field"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Buscar nas marcações…"
              />
            </div>

            <div className="seg" role="group" aria-label="Filtrar por origem">
              <button aria-pressed={sourceKind === 'all'} onClick={() => { setSourceKind('all'); setDocFilter('all'); }}>
                Tudo<span className="count">{kindCounts.all}</span>
              </button>
              <button aria-pressed={sourceKind === 'summary'} onClick={() => { setSourceKind('summary'); setDocFilter('all'); }}>
                Resumos<span className="count">{kindCounts.summary}</span>
              </button>
              <button aria-pressed={sourceKind === 'pdf'} onClick={() => { setSourceKind('pdf'); setDocFilter('all'); }}>
                PDFs<span className="count">{kindCounts.pdf}</span>
              </button>
            </div>

            <Select
              className="hl-select"
              value={subjectFilter}
              onChange={(val) => { setSubjectFilter(val); setDocFilter('all'); }}
              ariaLabel="Filtrar por disciplina"
              options={[
                { value: 'all', label: 'Todas as disciplinas' },
                ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                ...(entries.some((e) => !e.subjectId || !subjectIdSet.has(e.subjectId))
                  ? [{ value: UNLINKED_SUBJ, label: 'Sem disciplina vinculada' }]
                  : []),
              ]}
            />

            <Select
              className="hl-select"
              value={docFilter}
              onChange={setDocFilter}
              ariaLabel="Filtrar por documento"
              options={[
                { value: 'all', label: 'Todos os documentos' },
                ...docsWithHighlights.summaries.map((s) => ({
                  value: `sum:${s.id}`,
                  label: s.title,
                  group: 'Resumos',
                })),
                ...docsWithHighlights.pdfs.map((p) => ({
                  value: `pdf:${p.id}`,
                  label: p.name,
                  group: 'PDFs',
                })),
              ]}
            />

            <div className="hl-colors" role="group" aria-label="Filtrar por cor">
              <button
                className={`hl-color-all${colorFilter === 'all' ? ' on' : ''}`}
                onClick={() => setColorFilter('all')}
                title="Todas as cores"
              >
                Todas
              </button>
              {HL_COLORS.map((c) => (
                <button
                  key={c}
                  className={`cdot${colorFilter === c ? ' on' : ''}`}
                  style={{ background: c }}
                  onClick={() => setColorFilter(colorFilter === c ? 'all' : c)}
                  aria-label={`Filtrar cor ${c}`}
                />
              ))}
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="empty" style={{ paddingTop: 48 }}>
              <h3>Nenhuma marcação encontrada</h3>
              <p>Tente limpar a busca ou mudar os filtros de origem, disciplina, documento ou cor.</p>
              <button
                className="btn"
                onClick={() => { setQ(''); setSourceKind('all'); setSubjectFilter('all'); setDocFilter('all'); setColorFilter('all'); }}
              >
                Limpar filtros
              </button>
            </div>
          ) : (
            <div className="hl-groups">
              {grouped.map((sg) => (
                <section key={sg.id} className="hl-subj-group" style={sg.subject ? inkVar(sg.subject.ink) : undefined}>
                  <div className="hl-subj-head">
                    {sg.subject ? (
                      <h2><Mark ink={sg.subject.ink} progress={1} soft>{sg.subject.name}</Mark></h2>
                    ) : (
                      <h2>Sem disciplina vinculada</h2>
                    )}
                    <span className="faint num">{sg.total} {sg.total === 1 ? 'marcação' : 'marcações'}</span>
                  </div>

                  {sg.topics.map((tg) => (
                    <div key={tg.id} className="hl-topic-group">
                      {(tg.topic || sg.topics.length > 1) && (
                        <div className="hl-topic-head">
                          <h3>{tg.topic ? tg.topic.title : 'Assunto geral'}</h3>
                          {tg.topic?.tecUrl && (
                            <button className="topic-tec-btn" onClick={() => openTec(tg.topic!)} title="Abrir caderno do TecConcursos">
                              <ExternalLink size={11} />
                              <span>TecConcursos</span>
                            </button>
                          )}
                          <span className="faint num">{tg.items.length}</span>
                        </div>
                      )}

                      <div className="hl-cards">
                        {tg.items.map((entry) => {
                          const text = entry.text;
                          return (
                            <article
                              key={entry.key}
                              className="hl-card"
                              style={{ '--hl': entry.color } as any}
                              onContextMenu={(e) => openHighlightContextMenu(e, entry)}
                            >
                              <div className="hl-bar" />
                              <div className="hl-body">
                                <p className={text ? 'hl-text' : 'hl-text empty-txt'}>
                                  {text || (extracting ? 'Lendo texto da marcação…' : 'Trecho destacado (sem camada de texto selecionável neste PDF).')}
                                </p>
                                <div className="hl-meta">
                                  {entry.kind === 'pdf' ? (
                                    <button
                                      className="hl-source"
                                      onClick={() => openPdf(entry.pdf.id, entry.note.page)}
                                      title={`Abrir ${entry.pdf.name} na página ${entry.note.page}`}
                                    >
                                      <FileText size={13} />
                                      <span>{entry.pdf.name}</span>
                                      <em className="num">p. {entry.note.page}</em>
                                      {entry.excerptLabel && <em className="ex-lbl">· {entry.excerptLabel}</em>}
                                    </button>
                                  ) : (
                                    <button
                                      className="hl-source"
                                      onClick={() => openSummary(entry.summary.id, entry.hl.id)}
                                      title={`Abrir resumo ${entry.summary.title}`}
                                    >
                                      <NotebookText size={13} />
                                      <span>{entry.summary.title}</span>
                                      {entry.hl.headingText && <em className="ex-lbl">· {entry.hl.headingText}</em>}
                                    </button>
                                  )}
                                  <div className="hl-actions">
                                    {text && (
                                      <>
                                        <button
                                          className="icon-btn sm"
                                          onClick={() => searchFlashcards(text)}
                                          aria-label="Procurar em cards"
                                          title="Procurar em cards"
                                        >
                                          <ScanSearch />
                                        </button>
                                        <button
                                          className="icon-btn sm"
                                          onClick={() => { navigator.clipboard?.writeText(text).catch(() => {}); notify('Trecho copiado.'); }}
                                          aria-label="Copiar texto"
                                          title="Copiar texto"
                                        >
                                          <Copy />
                                        </button>
                                        <button
                                          className="icon-btn sm"
                                          onClick={() => searchInGoogle(text)}
                                          aria-label="Pesquisar no Google"
                                          title="Pesquisar no Google"
                                        >
                                          <Globe />
                                        </button>
                                      </>
                                    )}
                                    <button
                                      className="icon-btn sm"
                                      onClick={() => {
                                        if (entry.kind === 'pdf') {
                                          openWebPdf(entry.pdf.id, entry.note.page);
                                        } else {
                                          openWebSummary(entry.summary.id, entry.hl.id);
                                        }
                                        go('web');
                                      }}
                                      aria-label={entry.kind === 'pdf' ? 'Abrir PDF ao lado do navegador' : 'Abrir resumo ao lado do navegador'}
                                      title={entry.kind === 'pdf' ? `Abrir PDF ao lado do navegador na página ${entry.note.page}` : 'Abrir resumo ao lado do navegador'}
                                    >
                                      <Columns2 />
                                    </button>
                                    <button
                                      className="icon-btn sm"
                                      onClick={() => handleDelete(entry)}
                                      aria-label="Apagar marcação"
                                      title="Apagar marcação"
                                    >
                                      <Trash2 />
                                    </button>
                                  </div>
                                </div>
                              </div>
                            </article>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </section>
              ))}
            </div>
          )}
        </>
      )}
      {hlCtxMenu.node}
    </div>
  );
}
