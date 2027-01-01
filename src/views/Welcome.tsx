import { Upload } from 'lucide-react';
import { useStore } from '../lib/store';
import { bridge } from '../lib/bridge';
import { executeBackupRestore } from '../lib/backup';
import { defaultSettings, emptyData } from '../lib/demo';
import { useWeb } from '../lib/web';
import { useNews } from '../lib/news';
import { ask } from '../lib/confirm';
import { Logo } from '../components/ui';

export default function Welcome() {
  const { loadDemo, startEmpty, restoreBackupData, notify, go } = useStore.getState();

  const importBackup = async () => {
    const prepared = await bridge.importBackup();
    if (!prepared) return;
    const outcome = await executeBackupRestore(prepared, {
      confirm: () =>
        ask('Restaurar este backup?', {
          text: 'Seus dados do arquivo de backup serão carregados neste aparelho.',
          action: 'Restaurar backup',
        }),
      applyExtras: (p) => bridge.applyBackupExtras(p),
      replaceData: async (raw) => {
        const merged = {
          ...emptyData(),
          ...raw,
          settings: { ...defaultSettings, ...((raw as any).settings || {}) },
        };
        await restoreBackupData(merged, { hasBackupLogs: typeof prepared.flashcardLogsRaw === 'string' });
      },
      reloadStorage: () => {
        useWeb.getState().reloadFromStorage();
        useNews.getState().reloadFromStorage();
      },
    });
    if (outcome.status === 'invalid') {
      notify('Esse arquivo não é um backup do Vértice.');
    } else if (outcome.status === 'restored') {
      if (outcome.skipped.length > 0) {
        notify(`Backup restaurado, mas ${outcome.skipped.length} item(ns) ficaram de fora.`);
      } else {
        notify('Backup restaurado.');
      }
    }
  };

  return (
    <div className="welcome">
      <div className="inner">
        <Logo size={40} />
        <h1>Seu edital, marcado até o fim.</h1>
        <p>
          Organize o edital verticalizado por matéria, acompanhe seu progresso, planeje tarefas
          e estude com cronômetro automático e som ambiente. Tudo fica salvo {bridge.native ? 'neste computador' : 'neste aparelho'}.
        </p>
        <div className="row">
          <button className="btn primary lg" onClick={() => { startEmpty(); go('edital'); }}>Começar meu edital</button>
          <button className="btn lg" onClick={loadDemo}>Ver com dados de exemplo</button>
          <button className="btn lg" onClick={importBackup}><Upload size={15} />Restaurar backup</button>
        </div>
      </div>
    </div>
  );
}
