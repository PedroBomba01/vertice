import {
  BookOpen,
  CheckSquare,
  ChevronRight,
  Clock,
  Globe,
  Library as LibraryIcon,
  Newspaper,
  PenTool,
  Search,
  Settings2,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { todayKey } from '../lib/util';
import { PwaInstallPromptCard } from '../components/PwaBanners';

export default function More() {
  const tasks = useStore((s) => s.data.tasks);
  const essays = useStore((s) => s.data.essays) || [];
  const { go, openLibrary, toggleTasks, toggleCommand, notify } = useStore.getState();

  const today = todayKey();
  const openTasks = tasks.filter((t) => !t.done);
  const todayTasks = openTasks.filter((t) => t.due === today).length;
  const tasksSub = openTasks.length === 0
    ? 'Nenhuma tarefa aberta'
    : todayTasks > 0
      ? `${openTasks.length} ${openTasks.length === 1 ? 'aberta' : 'abertas'}, ${todayTasks} para hoje`
      : `${openTasks.length} ${openTasks.length === 1 ? 'aberta' : 'abertas'}`;

  const draftEssays = essays.filter((e) => e.status === 'draft').length;
  const essaysSub = draftEssays > 0
    ? `${draftEssays} em rascunho`
    : essays.length > 0
      ? `${essays.length} ${essays.length === 1 ? 'redação' : 'redações'}`
      : 'Rascunhos e notas';

  return (
    <div className="page m-more-page">
      <div className="m-top-head">
        <h1>Mais</h1>
        <button
          type="button"
          className="m-icon-box"
          onClick={() => toggleCommand(true)}
          aria-label="Buscar"
          title="Buscar"
        >
          <Search size={18} />
        </button>
      </div>

      <div className="m-more-card">
        <button type="button" className="m-more-row" onClick={() => openLibrary('resumos')}>
          <span className="m-more-ic"><LibraryIcon size={20} /></span>
          <span className="m-more-body">
            <strong>Biblioteca</strong>
            <span>Resumos, marcações e lixeira</span>
          </span>
          <ChevronRight size={17} className="m-more-chev" />
        </button>

        <button type="button" className="m-more-row" onClick={() => toggleTasks(true)}>
          <span className="m-more-ic"><CheckSquare size={20} /></span>
          <span className="m-more-body">
            <strong>Tarefas</strong>
            <span>{tasksSub}</span>
          </span>
          <ChevronRight size={17} className="m-more-chev" />
        </button>

        <button type="button" className="m-more-row" onClick={() => go('foco')}>
          <span className="m-more-ic"><Clock size={20} /></span>
          <span className="m-more-body">
            <strong>Foco</strong>
            <span>Cronômetro, sons e rádios</span>
          </span>
          <ChevronRight size={17} className="m-more-chev" />
        </button>

        <button type="button" className="m-more-row" onClick={() => go('redacoes')}>
          <span className="m-more-ic"><PenTool size={20} /></span>
          <span className="m-more-body">
            <strong>Redações</strong>
            <span>{essaysSub}</span>
          </span>
          <ChevronRight size={17} className="m-more-chev" />
        </button>

        <button type="button" className="m-more-row" onClick={() => go('ajustes')}>
          <span className="m-more-ic"><Settings2 size={20} /></span>
          <span className="m-more-body">
            <strong>Ajustes</strong>
            <span>Tema, prova, backup</span>
          </span>
          <ChevronRight size={17} className="m-more-chev" />
        </button>
      </div>

      <PwaInstallPromptCard />

      <div className="m-more-card m-pc-only-card">
        <div className="m-more-group-head">Só no computador</div>

        <a
          className="m-more-row m-more-muted"
          href="https://www.tecconcursos.com.br/"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span className="m-more-ic"><Globe size={20} /></span>
          <span className="m-more-body">
            <strong>Navegador</strong>
            <span>O TEC abre no navegador do aparelho</span>
          </span>
        </a>

        <a
          className="m-more-row m-more-muted"
          href="https://www.pciconcursos.com.br/noticias/"
          target="_blank"
          rel="noopener noreferrer"
        >
          <span className="m-more-ic"><Newspaper size={20} /></span>
          <span className="m-more-body">
            <strong>Notícias</strong>
            <span>Abrem no site do PCI</span>
          </span>
        </a>

        <button
          type="button"
          className="m-more-row m-more-muted"
          onClick={() => notify('Os arquivos PDF ficam salvos no seu computador.')}
        >
          <span className="m-more-ic"><BookOpen size={20} /></span>
          <span className="m-more-body">
            <strong>PDFs</strong>
            <span>Os arquivos ficam no seu PC</span>
          </span>
        </button>
      </div>
    </div>
  );
}
