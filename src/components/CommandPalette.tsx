import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BookOpenCheck, CheckSquare, Clock, Crop, Globe, Highlighter, Home, Keyboard, Layers, ListChecks,
  Moon, Newspaper, NotebookText, PanelLeftClose, PanelLeftOpen, PenTool, Plus, Search, Settings2, Sun, FileText,
} from 'lucide-react';
import { formatBinding, getBindingForAction } from '../lib/keybindings';
import { resolveEffectiveSidebarCollapsed, useStore } from '../lib/store';
import { usePresence } from '../lib/motion';
import { startSnipToAi } from '../lib/aiWidget';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { stripHtmlToText } from '../lib/fsrs';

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
  const { mounted, closing } = usePresence(open, 160);
  const subjects = useStore((s) => s.data.subjects);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const questions = useStore((s) => s.data.questions) || [];
  const flashcards = useStore((s) => s.data.flashcards) || [];
  const essays = useStore((s) => s.data.essays) || [];
  const tasks = useStore((s) => s.data.tasks);
  const keybindings = useStore((s) => s.data.settings.keybindings);
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const sidebarCollapsed = useStore(resolveEffectiveSidebarCollapsed);

  const [query, setQuery] = useState('');
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const close = () => {
    useStore.getState().toggleCommand(false);
  };

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setIdx(0);
    setTimeout(() => inputRef.current?.focus(), 10);
  }, [open]);

  const allItems = useMemo<CommandItem[]>(() => {
    if (!mounted) return [];
    const st = useStore.getState();
    const subjectNameById = new Map(subjects.map((s) => [s.id, s.name]));
    const items: CommandItem[] = [];

    // Ações rápidas e navegação
    items.push(
      {
        id: 'act:new-flashcard',
        group: 'Ações rápidas',
        title: 'Novo flashcard',
        subtitle: 'Criar cartão Básico ou Cloze com atalhos',
        icon: <Plus size={15} />,
        keywords: 'novo flashcard criar card anki cloze revisao',
        run: () => { close(); openFlashcardModal(); },
      },
      {
        id: 'act:snip-ai',
        group: 'Ações rápidas',
        title: 'Recortar print para IA',
        subtitle: (() => {
          const b = getBindingForAction('action:snip-ai', keybindings);
          return b ? `Envia o recorte direto para a IA · ${formatBinding(b)}` : 'Recortar trecho da tela e enviar direto para a IA';
        })(),
        icon: <Crop size={15} />,
        keywords: 'recortar print captura tela screenshot imagem ia gemini perguntar',
        run: () => { close(); setTimeout(() => startSnipToAi(), 40); },
      },
      {
        id: 'act:manual-session',
        group: 'Ações rápidas',
        title: 'Registrar estudo manual',
        subtitle: 'Adicionar sessão fora do cronômetro',
        icon: <Clock size={15} />,
        keywords: 'registrar estudo manual sessao tempo horas minutos foco',
        run: () => { close(); st.setManualSessionOpen(true); },
      },
      {
        id: 'act:sidebar',
        group: 'Ações rápidas',
        title: sidebarCollapsed ? 'Abrir barra lateral esquerda' : 'Recolher barra lateral esquerda',
        subtitle: (() => {
          const b = getBindingForAction('global:sidebar', keybindings);
          return b ? `Atalho: ${formatBinding(b)}` : 'Sem atalho definido';
        })(),
        icon: sidebarCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />,
        keywords: 'barra lateral esquerda menu sidebar esconder recolher abrir mostrar atalho',
        run: () => { st.toggleSidebar(); close(); },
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
        title: 'Matérias',
        subtitle: 'Matérias, assuntos e materiais',
        icon: <BookOpenCheck size={15} />,
        keywords: 'edital materias assuntos topicos progresso',
        run: () => { st.setCourseTab('materias'); st.go('edital'); close(); },
      },
      {
        id: 'nav:flashcards',
        group: 'Seções',
        title: 'Flashcards',
        subtitle: 'Revisão espaçada FSRS e baralhos',
        icon: <Layers size={15} />,
        keywords: 'flashcards anki revisao espacada fsrs baralhos cloze cards',
        run: () => { st.go('flashcards'); close(); },
      },
      {
        id: 'nav:questoes',
        group: 'Seções',
        title: 'Questões',
        subtitle: 'Banco completo e revisão de erros',
        icon: <ListChecks size={15} />,
        keywords: 'questoes caderno erros gabarito banca revisao',
        run: () => { st.go('questoes'); close(); },
      },
      {
        id: 'nav:biblioteca',
        group: 'Seções',
        title: 'Biblioteca',
        subtitle: 'Arquivos PDF, resumos, marcações e lixeira',
        icon: <FileText size={15} />,
        keywords: 'biblioteca materiais pdf arquivos resumos marcacoes lixeira',
        run: () => { st.openLibrary('arquivos'); close(); },
      },
      {
        id: 'nav:pdf',
        group: 'Seções',
        title: 'Biblioteca · Arquivos PDF',
        subtitle: 'Todos os seus PDFs em um só lugar',
        icon: <FileText size={15} />,
        keywords: 'biblioteca materiais pdf arquivos apostila',
        run: () => { st.openLibrary('arquivos'); close(); },
      },
      {
        id: 'nav:resumos',
        group: 'Seções',
        title: 'Biblioteca · Resumos',
        subtitle: 'Seus resumos em Markdown',
        icon: <NotebookText size={15} />,
        keywords: 'biblioteca resumos markdown anotacoes materiais',
        run: () => { st.openLibrary('resumos'); close(); },
      },
      {
        id: 'nav:marcacoes',
        group: 'Seções',
        title: 'Biblioteca · Marcações',
        subtitle: 'Todos os destaques em PDFs e resumos',
        icon: <Highlighter size={15} />,
        keywords: 'biblioteca marcacoes highlights marca texto grifos',
        run: () => { st.openLibrary('marcacoes'); close(); },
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
        title: 'Cronômetro e sons',
        subtitle: 'Cronômetro automático, rádios, playlists e ruídos',
        icon: <Clock size={15} />,
        keywords: 'cronometro foco timer radios musica lofi classica gospel',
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
        subtitle: 'Preferências, backup e flashcards',
        icon: <Settings2 size={15} />,
        keywords: 'ajustes configuracoes backup preferencias',
        run: () => { st.go('ajustes'); close(); },
      },
      {
        id: 'nav:ajustes-atalhos',
        group: 'Seções',
        title: 'Ajustes · Atalhos de teclado',
        subtitle: 'Editar atalhos existentes e criar novos atalhos no app',
        icon: <Keyboard size={15} />,
        keywords: 'atalhos teclado configurar editar atalho hotkey shortcut',
        run: () => { st.openShortcuts(); close(); },
      },
    );

    // Matérias e assuntos
    for (const s of subjects) {
      items.push({
        id: `subj:${s.id}`,
        group: 'Matérias',
        title: s.name,
        subtitle: `${s.topics.filter((t) => t.done).length}/${s.topics.length} assuntos concluídos`,
        icon: <BookOpenCheck size={15} />,
        keywords: s.name,
        run: () => { st.setCourseTab('materias'); st.selectSubject(s.id); st.go('edital'); close(); },
      });
      for (const t of s.topics) {
        items.push({
          id: `topic:${s.id}:${t.id}`,
          group: 'Assuntos',
          title: t.title,
          subtitle: `${s.name}${t.done ? ' · Concluído' : ''}`,
          icon: <BookOpenCheck size={15} />,
          keywords: `${t.title} ${s.name} ${t.notes || ''}`,
          run: () => { st.openTopic(s.id, t.id); close(); },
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

    // Flashcards
    for (const fc of flashcards) {
      const sName = fc.subjectId ? subjectNameById.get(fc.subjectId) : undefined;
      const frontTxt = stripHtmlToText(fc.front);
      const backTxt = stripHtmlToText(fc.back);
      const occLabels = fc.kind === 'occlusion' && fc.occlusion?.masks?.length
        ? fc.occlusion.masks.map((m) => m.label || '').filter(Boolean).join(' · ')
        : '';
      const rawTitle = frontTxt || fc.header || occLabels || (fc.kind === 'occlusion' ? 'Oclusão de imagem' : 'Flashcard');
      const kindLbl = fc.kind === 'occlusion' ? 'Imagem' : fc.kind === 'cloze' ? 'Cloze' : 'Básico';
      items.push({
        id: `fc:${fc.id}`,
        group: 'Flashcards',
        title: rawTitle.length > 96 ? `${rawTitle.slice(0, 96)}…` : rawTitle,
        subtitle: [sName, kindLbl].filter(Boolean).join(' · '),
        icon: <Layers size={15} />,
        keywords: `${frontTxt} ${backTxt} ${occLabels} ${fc.header || ''} ${kindLbl} ${sName || ''} ${(fc.tags || []).join(' ')}`,
        run: () => { close(); openFlashcardModal({ editCard: fc }); },
      });
    }

    return items;
  }, [mounted, subjects, pdfs, summaries, questions, flashcards, essays, tasks, keybindings, theme, sidebarCollapsed]);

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

  if (!mounted) return null;

  return (
    <div
      className={`overlay cmd-overlay${closing ? ' closing' : ''}`}
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
          <div
            className={`cmd-box${closing ? ' closing' : ''}`}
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
                placeholder="Buscar matérias, assuntos, PDFs, resumos, questões…"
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
