import { Suspense, lazy, useMemo } from 'react';
import { FileText, Highlighter, NotebookText, Trash2 } from 'lucide-react';
import { useStore, type LibraryTab } from '../lib/store';

const PdfLibrary = lazy(() => import('./Pdfs').then((m) => ({ default: m.PdfLibrary })));
const TrashView = lazy(() => import('./Pdfs').then((m) => ({ default: m.TrashView })));
const Summaries = lazy(() => import('./Summaries'));
const Highlights = lazy(() => import('./Highlights'));

type VisibleLibraryTab = 'arquivos' | 'resumos' | 'marcacoes' | 'lixeira';

export default function Library() {
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const trash = useStore((s) => s.data.trash) || [];
  const rawLibraryTab = useStore((s) => s.libraryTab);
  const { setLibraryTab } = useStore.getState();

  const activeTab: VisibleLibraryTab =
    rawLibraryTab === 'resumos' || rawLibraryTab === 'marcacoes' || rawLibraryTab === 'lixeira'
      ? rawLibraryTab
      : 'arquivos';

  const highlightCount = useMemo(() => {
    const pdfNotes = pdfs.reduce((a, p) => a + (p.notes || 0), 0);
    const sumHl = summaries.reduce((a, s) => a + (s.highlights?.length || 0), 0);
    return pdfNotes + sumHl;
  }, [pdfs, summaries]);

  const tabs: { id: VisibleLibraryTab; label: string; icon: typeof FileText; count?: number }[] = [
    { id: 'arquivos', label: 'Arquivos PDF', icon: FileText, count: pdfs.length },
    { id: 'resumos', label: 'Resumos', icon: NotebookText, count: summaries.length },
    { id: 'marcacoes', label: 'Marcações', icon: Highlighter, count: highlightCount },
    { id: 'lixeira', label: 'Lixeira', icon: Trash2, count: trash.length },
  ];

  const subtitle = [
    `${pdfs.length} ${pdfs.length === 1 ? 'PDF' : 'PDFs'}`,
    `${summaries.length} ${summaries.length === 1 ? 'resumo' : 'resumos'}`,
    highlightCount > 0 ? `${highlightCount} ${highlightCount === 1 ? 'marcação' : 'marcações'}` : '',
  ].filter(Boolean).join(' · ');

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Biblioteca</h1>
          <p>{subtitle}</p>
        </div>
      </div>

      <div className="library-shell">
        <div className="underline-tabs lib-tabs" role="tablist" aria-label="Seções da biblioteca">
          {tabs.map((t) => {
            const Icon = t.icon;
            const selected = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`u-tab${selected ? ' on' : ''}`}
                onClick={() => setLibraryTab(t.id as LibraryTab)}
              >
                <Icon size={15} />
                <span>{t.label}</span>
                {!!t.count && t.count > 0 && <em className="num">{t.count}</em>}
              </button>
            );
          })}
        </div>
        <Suspense fallback={null}>
          {activeTab === 'arquivos' && <PdfLibrary embedded />}
          {activeTab === 'resumos' && <Summaries embedded />}
          {activeTab === 'marcacoes' && <Highlights embedded />}
          {activeTab === 'lixeira' && <TrashView embedded />}
        </Suspense>
      </div>
    </div>
  );
}
