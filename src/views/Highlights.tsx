import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Columns2, Copy, ExternalLink, FileText, Globe, Highlighter, RefreshCw, Search, Trash2 } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { HL_COLORS, extractHighlightText, loadPdf, type Note } from '../lib/pdf';
import { useWeb, normalizeUrl } from '../lib/web';
import { ask } from '../lib/confirm';
import type { PdfDoc, Subject, Topic } from '../lib/types';
import { Empty, Mark, inkVar } from '../components/ui';

type HlNote = Extract<Note, { type: 'hl' }>;

interface HighlightEntry {
  key: string;
  pdf: PdfDoc;
  note: HlNote;
  subjectId: string | null;
  topicId: string | null;
  excerptLabel?: string;
}

const UNLINKED_SUBJ = '__none__';
const GENERAL_TOPIC = '__general__';

export default function Highlights() {
  const subjects = useStore((s) => s.data.subjects);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const { openPdf, openWebPdf, updatePdf, go, notify } = useStore.getState();

  const [notesByPdf, setNotesByPdf] = useState<Record<string, Note[]>>({});
  const [loading, setLoading] = useState(true);
  const [extracting, setExtracting] = useState(false);
  const [q, setQ] = useState('');
  const [subjectFilter, setSubjectFilter] = useState('all');
  const [pdfFilter, setPdfFilter] = useState('all');
  const [colorFilter, setColorFilter] = useState('all');
  const [reloadSeq, setReloadSeq] = useState(0);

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

      // Identifica PDFs com highlights sem texto salvo e extrai o trecho direto do arquivo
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
        // Se a página estiver dentro de algum trecho vinculado a assunto, usa a disciplina/assunto desse trecho
        const matchExcerpt = (pdf.excerpts || []).find(
          (ex) => n.page >= ex.startPage && n.page <= (ex.endPage ?? ex.startPage),
        );
        const subjectId = matchExcerpt?.subjectId || pdf.subjectId || null;
        const topicId = matchExcerpt?.topicId || (subjectId === pdf.subjectId ? pdf.topicId || null : null);
        out.push({
          key: `${pdf.id}:${n.id}`,
          pdf,
          note: n,
          subjectId,
          topicId,
          excerptLabel: matchExcerpt?.label,
        });
      }
    }
    out.sort((a, b) => a.pdf.name.localeCompare(b.pdf.name, 'pt-BR') || a.note.page - b.note.page);
    return out;
  }, [pdfs, notesByPdf]);

  const subjectIdSet = useMemo(() => new Set(subjects.map((s) => s.id)), [subjects]);

  const pdfsWithHighlights = useMemo(() => {
    const ids = new Set(
      entries
        .filter((e) => {
          if (subjectFilter === 'all') return true;
          const sid = e.subjectId && subjectIdSet.has(e.subjectId) ? e.subjectId : UNLINKED_SUBJ;
          return sid === subjectFilter;
        })
        .map((e) => e.pdf.id),
    );
    return pdfs.filter((p) => ids.has(p.id));
  }, [entries, pdfs, subjectFilter, subjectIdSet]);

  const filtered = useMemo(() => {
    const nq = q.trim().toLowerCase();
    return entries.filter((e) => {
      if (subjectFilter !== 'all') {
        const sid = e.subjectId && subjectIdSet.has(e.subjectId) ? e.subjectId : UNLINKED_SUBJ;
        if (sid !== subjectFilter) return false;
      }
      if (pdfFilter !== 'all' && e.pdf.id !== pdfFilter) return false;
      if (colorFilter !== 'all' && e.note.color.toLowerCase() !== colorFilter.toLowerCase()) return false;
      if (nq) {
        const subj = subjects.find((s) => s.id === e.subjectId);
        const topic = subj?.topics.find((t) => t.id === e.topicId);
        const hay = `${e.note.text || ''} ${e.pdf.name} ${subj?.name || ''} ${topic?.title || ''} ${e.excerptLabel || ''}`.toLowerCase();
        if (!hay.includes(nq)) return false;
      }
      return true;
    });
  }, [entries, subjectFilter, pdfFilter, colorFilter, q, subjects, subjectIdSet]);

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
          items: [...tGroup.items].sort((a, b) => a.note.page - b.note.page),
        }));
      const total = topicList.reduce((acc, tg) => acc + tg.items.length, 0);
      return { id: sid, subject: sGroup.subject, topics: topicList, total };
    });
  }, [filtered, subjects]);

  const handleDelete = async (entry: HighlightEntry) => {
    const ok = await ask('Apagar esta marcação do PDF?', {
      text: entry.note.text ? `“${entry.note.text.slice(0, 110)}${entry.note.text.length > 110 ? '…' : ''}”` : `Marcação na página ${entry.note.page} de ${entry.pdf.name}.`,
      action: 'Apagar marcação',
      danger: true,
    });
    if (!ok) return;
    const prev = notesByPdf[entry.pdf.id] || [];
    const next = prev.filter((n) => n.id !== entry.note.id);
    setNotesByPdf((cur) => ({ ...cur, [entry.pdf.id]: next }));
    await bridge.pdfNotesSet(entry.pdf.path, next);
    updatePdf(entry.pdf.id, { notes: next.length });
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
          const text = it.note.text?.trim() || `(marcação na p. ${it.note.page})`;
          lines.push(`- ${text} [${it.pdf.name}, p. ${it.note.page}]`);
        }
        lines.push('');
      }
    }
    navigator.clipboard?.writeText(lines.join('\n').trim()).catch(() => {});
    notify(`${filtered.length} ${filtered.length === 1 ? 'marcação copiada' : 'marcações copiadas'}.`);
  };

  const openInBrowser = (text: string) => {
    useWeb.getState().open(text);
    go('web');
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

  const totalPdfsWithHl = useMemo(() => new Set(entries.map((e) => e.pdf.id)).size, [entries]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Marcações</h1>
          <p>
            {loading
              ? 'Carregando marcações dos seus PDFs…'
              : entries.length
                ? `${entries.length} ${entries.length === 1 ? 'highlight' : 'highlights'} em ${totalPdfsWithHl} ${totalPdfsWithHl === 1 ? 'PDF' : 'PDFs'}, organizados por disciplina e assunto.`
                : 'Seus marca-textos em PDFs aparecem aqui, separados por disciplina e assunto.'}
          </p>
        </div>
        <div className="actions">
          <button className="btn" onClick={() => { openPdf(null); go('pdf'); }}>
            <ArrowLeft />Voltar para Arquivos
          </button>
          {extracting && <span className="faint" style={{ fontSize: 12.5, alignSelf: 'center', marginRight: 6 }}>Lendo textos dos PDFs…</span>}
          {filtered.length > 0 && (
            <button className="btn" onClick={handleCopyAll} title="Copiar todos os highlights filtrados">
              <Copy />Copiar visíveis
            </button>
          )}
          <button className="icon-btn" onClick={() => setReloadSeq((n) => n + 1)} aria-label="Atualizar marcações" title="Atualizar marcações">
            <RefreshCw className={loading || extracting ? 'spinning' : ''} />
          </button>
        </div>
      </div>

      {!loading && entries.length === 0 ? (
        <Empty
          icon={<Highlighter size={20} />}
          title="Nenhum highlight ainda"
          text="Abra um PDF, use a ferramenta Marca-texto (H) para destacar trechos importantes e eles aparecerão organizados aqui."
        >
          <button className="btn primary" onClick={() => go('pdf')}><FileText />Ir para Arquivos</button>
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
                placeholder="Buscar nos highlights…"
              />
            </div>

            <select
              className="field hl-select"
              value={subjectFilter}
              onChange={(e) => { setSubjectFilter(e.target.value); setPdfFilter('all'); }}
              aria-label="Filtrar por disciplina"
            >
              <option value="all">Todas as disciplinas</option>
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
              {entries.some((e) => !e.subjectId || !subjectIdSet.has(e.subjectId)) && (
                <option value={UNLINKED_SUBJ}>Sem disciplina vinculada</option>
              )}
            </select>

            <select
              className="field hl-select"
              value={pdfFilter}
              onChange={(e) => setPdfFilter(e.target.value)}
              aria-label="Filtrar por PDF"
            >
              <option value="all">Todos os PDFs</option>
              {pdfsWithHighlights.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>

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
              <p>Tente limpar a busca ou mudar o filtro de disciplina, PDF ou cor.</p>
              <button className="btn" onClick={() => { setQ(''); setSubjectFilter('all'); setPdfFilter('all'); setColorFilter('all'); }}>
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
                          const text = entry.note.text?.trim() || '';
                          return (
                            <article key={entry.key} className="hl-card" style={{ '--hl': entry.note.color } as any}>
                              <div className="hl-bar" />
                              <div className="hl-body">
                                <p className={text ? 'hl-text' : 'hl-text empty-txt'}>
                                  {text || (extracting ? 'Lendo texto da marcação…' : 'Trecho destacado (sem camada de texto selecionável neste PDF).')}
                                </p>
                                <div className="hl-meta">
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
                                  <div className="hl-actions">
                                    {text && (
                                      <>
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
                                          onClick={() => openInBrowser(text)}
                                          aria-label="Abrir no Navegador"
                                          title="Abrir no Navegador"
                                        >
                                          <Globe />
                                        </button>
                                      </>
                                    )}
                                    <button
                                      className="icon-btn sm"
                                      onClick={() => { openWebPdf(entry.pdf.id, entry.note.page); go('web'); }}
                                      aria-label="Abrir PDF ao lado do navegador"
                                      title={`Abrir PDF ao lado do navegador na página ${entry.note.page}`}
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
    </div>
  );
}
