import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BookOpenCheck, CheckSquare, Clock, FileText, Globe, Highlighter, Home, ListChecks,
  Moon, Newspaper, NotebookText, PenTool, Search, Settings2, Sun, Zap,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { SessionModal } from './SessionModal';
import { todayKey } from '../lib/util';

interface CommandItem {
  id: string;
  group: string;
  title: string;
  subtitle?: string;
  icon: ReactNode;
  keywords: string;
  run: () => void;
}

const fold = (s: string) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export default function CommandPalette() {
  const open = useStore((s) => s.commandOpen);
  const subjects = useStore((s) => s.data.subjects);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const questions = useStore((s) => s.data.questions) || [];
  const essays = useStore((s) => s.data.essays) || [];
  const tasks = useStore((s) => s.data.tasks);
  const shortcuts = useStore((s) => s.data.shortcuts);
  const theme = useStore((s) => s.data.settings.theme) || 'dark';

  const [query, setQuery] = useState('');
  const [idx, setIdx] = useState(0);
  const [logOpen, setLogOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = () => {
    useStore.getState().toggleCommand(false);
    setQuery('');
    setIdx(0);
  };

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setIdx(0);
    setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  const allItems = useMemo<CommandItem[]>(() => {
    if (!open) return [];
    const st = useStore.getState();
    const subjectNameById = new Map(subjects.map((s) => [s.id, s.name]));
    const items: CommandItem[] = [];

    // Ações rápidas e navegação
    items.push(
      {
        id: 'act:manual-session',
        group: 'Ações rápidas',
        title: 'Registrar estudo manual',
        subtitle: 'Adicionar sessão fora do cronômetro',
        icon: <Clock size={15} />,
        keywords: 'registrar estudo manual sessao tempo horas minutos foco',
        run: () => { close(); setLogOpen(true); },
      },
      {
        id: 'act:theme',
        group: 'Ações rápidas',
        title: theme === 'light' ? 'Ativar modo escuro' : 'Ativar modo claro',
        subtitle: 'Alternar aparência do Vértice',
        icon: theme === 'light' ? <Moon size={15} /> : <Sun size={15} />,
        keywords: 'tema escuro claro aparencia dark light',
        run: () => { st.updateSettings({ theme: theme === 'light' ? 'dark' : 'light' }); close(); },
      },
      {
        id: 'nav:inicio',
        group: 'Seções',
        title: 'Início',
        subtitle: 'Painel de estudo e gráficos',
        icon: <Home size={15} />,
        keywords: 'inicio dashboard painel graficos meta',
        run: () => { st.go('inicio'); close(); },
      },
      {
        id: 'nav:edital',
        group: 'Seções',
        title: 'Edital',
        subtitle: 'Matérias e tópicos',
        icon: <BookOpenCheck size={15} />,
        keywords: 'edital materias topicos progresso',
        run: () => { st.go('edital'); close(); },
      },
      {
        id: 'nav:pdf',
        group: 'Seções',
        title: 'Materiais · Arquivos PDF',
        subtitle: 'Leitor e biblioteca de PDFs',
        icon: <FileText size={15} />,
        keywords: 'materiais pdf arquivos apostila',
        run: () => { st.setMaterialsTab('arquivos'); st.go('pdf'); close(); },
      },
      {
        id: 'nav:resumos',
        group: 'Seções',
        title: 'Materiais · Resumos',
        subtitle: 'Seus resumos em Markdown',
        icon: <NotebookText size={15} />,
        keywords: 'resumos markdown anotacoes materiais',
        run: () => { st.openSummaries(); close(); },
      },
      {
        id: 'nav:marcacoes',
        group: 'Seções',
        title: 'Marcações',
        subtitle: 'Todos os destaques em PDFs e resumos',
        icon: <Highlighter size={15} />,
        keywords: 'marcacoes highlights marca texto grifos',
        run: () => { st.go('marcacoes'); close(); },
      },
      {
        id: 'nav:questoes',
        group: 'Seções',
        title: 'Questões',
        subtitle: 'Banco de questões comentadas',
        icon: <ListChecks size={15} />,
        keywords: 'questoes caderno erros gabarito banca',
        run: () => { st.go('questoes'); close(); },
      },
      {
        id: 'nav:redacoes',
        group: 'Seções',
        title: 'Redações',
        subtitle: 'Prática e correção discursiva',
        icon: <PenTool size={15} />,
        keywords: 'redacoes discursiva textos correcao',
        run: () => { st.go('redacoes'); close(); },
      },
      {
        id: 'nav:web',
        group: 'Seções',
        title: 'Navegador',
        subtitle: 'Sites de estudo dentro do Vértice',
        icon: <Globe size={15} />,
        keywords: 'navegador web abas internet tec qconcursos',
        run: () => { st.go('web'); close(); },
      },
      {
        id: 'nav:foco',
        group: 'Seções',
        title: 'Pomodoro e sons',
        subtitle: 'Cronômetro, rádios, playlists e ruídos',
        icon: <Clock size={15} />,
        keywords: 'pomodoro foco timer radios musica lofi classica gospel',
        run: () => { st.go('foco'); close(); },
      },
      {
        id: 'nav:tarefas',
        group: 'Seções',
        title: 'Tarefas',
        subtitle: 'Bloco flutuante de tarefas e rascunhos',
        icon: <CheckSquare size={15} />,
        keywords: 'tarefas checklist metas rascunho',
        run: () => { st.toggleTasks(true); close(); },
      },
      {
        id: 'nav:noticias',
        group: 'Seções',
        title: 'Notícias',
        subtitle: 'PCI Concursos',
        icon: <Newspaper size={15} />,
        keywords: 'noticias pci concursos editais abertos',
        run: () => { st.go('noticias'); close(); },
      },
      {
        id: 'nav:ajustes',
        group: 'Seções',
        title: 'Ajustes',
        subtitle: 'Preferências, backup e atalhos',
        icon: <Settings2 size={15} />,
        keywords: 'ajustes configuracoes backup atalhos',
        run: () => { st.go('ajustes'); close(); },
      },
    );

    // Matérias e tópicos do edital
    for (const s of subjects) {
      items.push({
        id: `subj:${s.id}`,
        group: 'Matérias',
        title: s.name,
        subtitle: `${s.topics.filter((t) => t.done).length}/${s.topics.length} tópicos concluídos`,
        icon: <BookOpenCheck size={15} />,
        keywords: s.name,
        run: () => { st.selectSubject(s.id); st.go('edital'); close(); },
      });
      for (const t of s.topics) {
        items.push({
          id: `topic:${s.id}:${t.id}`,
          group: 'Tópicos do edital',
          title: t.title,
          subtitle: `${s.name}${t.done ? ' · Concluído' : ''}`,
          icon: <BookOpenCheck size={15} />,
          keywords: `${t.title} ${s.name} ${t.notes || ''}`,
          run: () => { st.selectSubject(s.id); st.go('edital'); close(); },
        });
      }
    }

    // PDFs
    for (const p of pdfs) {
      const sName = p.subjectId ? subjectNameById.get(p.subjectId) : undefined;
      items.push({
        id: `pdf:${p.id}`,
        group: 'PDFs',
        title: p.name,
        subtitle: sName ? `${sName} · pág. ${p.lastPage || 1}/${p.pages || '?'}` : `pág. ${p.lastPage || 1}/${p.pages || '?'}`,
        icon: <FileText size={15} />,
        keywords: `${p.name} ${sName || ''}`,
        run: () => { st.openPdf(p.id); close(); },
      });
    }

    // Resumos e marcações de resumos
    for (const sum of summaries) {
      const sName = sum.subjectId ? subjectNameById.get(sum.subjectId) : undefined;
      items.push({
        id: `sum:${sum.id}`,
        group: 'Resumos',
        title: sum.title,
        subtitle: sName || 'Resumo em Markdown',
        icon: <NotebookText size={15} />,
        keywords: `${sum.title} ${sName || ''} ${sum.content.slice(0, 800)}`,
        run: () => { st.openSummary(sum.id); close(); },
      });
      for (const hl of sum.highlights || []) {
        items.push({
          id: `hl:${sum.id}:${hl.id}`,
          group: 'Marcações',
          title: hl.text.length > 90 ? `${hl.text.slice(0, 90)}…` : hl.text,
          subtitle: `Resumo: ${sum.title}`,
          icon: <Highlighter size={15} />,
          keywords: `${hl.text} ${sum.title} ${sName || ''}`,
          run: () => { st.openSummary(sum.id, hl.id); close(); },
        });
      }
    }

    // Questões
    for (const q of questions) {
      const sName = q.subjectId ? subjectNameById.get(q.subjectId) : q.customSubject;
      items.push({
        id: `q:${q.id}`,
        group: 'Questões',
        title: q.stem.length > 96 ? `${q.stem.slice(0, 96)}…` : q.stem,
        subtitle: [sName, q.sourceTitle].filter(Boolean).join(' · ') || 'Banco de questões',
        icon: <ListChecks size={15} />,
        keywords: `${q.stem} ${sName || ''} ${q.sourceTitle || ''}`,
        run: () => { st.jumpToQuestion(q.id); close(); },
      });
    }

    // Redações
    for (const e of essays) {
      items.push({
        id: `essay:${e.id}`,
        group: 'Redações',
        title: e.title || e.theme,
        subtitle: e.status === 'reviewed' && e.review ? `Nota ${e.review.totalScore}/${e.review.maxScore}` : 'Rascunho',
        icon: <PenTool size={15} />,
        keywords: `${e.title} ${e.theme} ${e.axis || ''}`,
        run: () => { st.go('redacoes'); close(); },
      });
    }

    // Tarefas abertas
    for (const t of tasks.filter((x) => !x.done)) {
      const sName = t.subjectId ? subjectNameById.get(t.subjectId) : undefined;
      items.push({
        id: `task:${t.id}`,
        group: 'Tarefas',
        title: t.title,
        subtitle: [sName, t.due].filter(Boolean).join(' · ') || 'Tarefa pendente',
        icon: <CheckSquare size={15} />,
        keywords: `${t.title} ${sName || ''}`,
        run: () => { st.toggleTasks(true); close(); },
      });
    }

    // Atalhos
    for (const sc of shortcuts) {
      items.push({
        id: `sc:${sc.id}`,
        group: 'Atalhos',
        title: sc.name,
        subtitle: sc.target,
        icon: <Zap size={15} />,
        keywords: `${sc.name} ${sc.target}`,
        run: () => { st.openShortcut(sc); close(); },
      });
    }

    return items;
  }, [open, subjects, pdfs, summaries, questions, essays, tasks, shortcuts, theme]);

  const results = useMemo(() => {
    const q = fold(query.trim());
    if (!q) {
      // Sem busca: mostra ações rápidas + primeiras seções + itens recentes principais
      return allItems.filter((it) => it.group === 'Ações rápidas' || it.group === 'Seções').slice(0, 14);
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    const scored: { item: CommandItem; score: number }[] = [];
    for (const item of allItems) {
      const titleN = fold(item.title);
      const hay = fold(`${item.title} ${item.subtitle || ''} ${item.keywords}`);
      if (!tokens.every((tok) => hay.includes(tok))) continue;
      let score = 1;
      if (titleN.startsWith(q)) score += 6;
      else if (titleN.includes(q)) score += 3;
      if (item.group === 'Matérias' || item.group === 'PDFs' || item.group === 'Resumos') score += 1;
      scored.push({ item, score });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, 36).map((x) => x.item);
  }, [allItems, query]);

  useEffect(() => {
    setIdx((cur) => (results.length ? Math.min(cur, results.length - 1) : 0));
  }, [results.length]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-cmd-idx="${idx}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [idx, open]);

  if (!open && !logOpen) return null;

  if (!open && logOpen) {
    return <SessionModal defaultDate={todayKey()} onClose={() => setLogOpen(false)} />;
  }

  return (
    <div className="overlay cmd-overlay" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div
        className="cmd-box"
        role="dialog"
        aria-modal="true"
        aria-label="Busca global"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            close();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setIdx((cur) => (results.length ? (cur + 1) % results.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setIdx((cur) => (results.length ? (cur - 1 + results.length) % results.length : 0));
          } else if (e.key === 'Enter' && results[idx]) {
            e.preventDefault();
            results[idx].run();
          }
        }}
      >
        <div className="cmd-head">
          <Search size={16} />
          <input
            ref={inputRef}
            className="cmd-input"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setIdx(0); }}
            placeholder="Buscar matérias, tópicos, PDFs, resumos, marcações, questões…"
            aria-label="Buscar em todo o Vértice"
            spellCheck={false}
          />
          <kbd className="cmd-esc">Esc</kbd>
        </div>
        <div className="cmd-list" ref={listRef} role="listbox">
          {results.length === 0 ? (
            <div className="cmd-empty">Nenhum resultado para “{query}”.</div>
          ) : (
            results.map((item, i) => {
              const showGroup = i === 0 || results[i - 1].group !== item.group;
              return (
                <div key={item.id}>
                  {showGroup && <div className="cmd-group">{item.group}</div>}
                  <button
                    type="button"
                    role="option"
                    aria-selected={i === idx}
                    data-cmd-idx={i}
                    className={`cmd-item${i === idx ? ' on' : ''}`}
                    onMouseEnter={() => setIdx(i)}
                    onClick={item.run}
                  >
                    <span className="cmd-ic">{item.icon}</span>
                    <span className="cmd-meta">
                      <span className="cmd-title">{item.title}</span>
                      {item.subtitle && <span className="cmd-sub">{item.subtitle}</span>}
                    </span>
                  </button>
                </div>
              );
            })
          )}
        </div>
        <div className="cmd-foot">
          <span><kbd>↑</kbd> <kbd>↓</kbd> navegar</span>
          <span><kbd>Enter</kbd> abrir</span>
          <span><kbd>Esc</kbd> fechar</span>
        </div>
      </div>
    </div>
  );
}
