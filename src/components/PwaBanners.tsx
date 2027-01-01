import { Download, RefreshCw, Share, WifiOff } from 'lucide-react';
import { bridge } from '../lib/bridge';
import { applyPwaUpdate, promptPwaInstall, usePwa } from '../lib/pwa';
import { useStore } from '../lib/store';

/**
 * Faixa de nova versão disponível no modo web (PWA).
 * Nunca aparece nem recarrega durante uma revisão de flashcards, nem no Electron.
 */
export function PwaUpdateBanner() {
  const pwa = usePwa();
  const flashcardReviewActive = useStore((s) => s.flashcardReviewActive);

  if (bridge.native) return null;
  if (flashcardReviewActive) return null;
  if (!pwa.updateReady) return null;

  return (
    <div className="pwa-update-banner" role="status" aria-live="polite">
      <div className="pwa-update-text">
        <RefreshCw size={15} />
        <span>Nova versão disponível</span>
      </div>
      <button
        type="button"
        className="btn primary sm"
        disabled={pwa.updating}
        onClick={() => void applyPwaUpdate()}
      >
        {pwa.updating ? 'Atualizando...' : 'Atualizar'}
      </button>
    </div>
  );
}

/**
 * Aviso discreto quando está sem internet no navegador.
 */
export function PwaOfflinePill() {
  const pwa = usePwa();
  if (bridge.native || !pwa.offline) return null;
  return (
    <div className="pwa-offline-bar" role="status" aria-live="polite">
      <WifiOff size={13} />
      <span>Modo offline · seus dados ficam salvos neste aparelho</span>
    </div>
  );
}

/**
 * Ação para instalar o PWA no celular/navegador (exibida em Mais e Ajustes).
 */
export function PwaInstallPromptCard() {
  const pwa = usePwa();
  const notify = useStore((s) => s.notify);

  if (bridge.native || pwa.isInstalled) return null;

  if (pwa.isInstallable) {
    return (
      <div className="pwa-install-card">
        <div className="pwa-install-copy">
          <strong>Instalar Vértice</strong>
          <span className="muted">Abre em tela cheia e funciona sem internet.</span>
        </div>
        <button
          type="button"
          className="btn primary sm"
          onClick={async () => {
            const res = await promptPwaInstall();
            if (res === 'accepted') notify('Vértice instalado na tela inicial.');
          }}
        >
          <Download size={14} />
          Instalar
        </button>
      </div>
    );
  }

  if (pwa.isIOS) {
    return (
      <div className="pwa-install-card ios">
        <div className="pwa-install-copy">
          <strong>Adicionar à Tela de Início</strong>
          <span className="muted">
            No Safari, toque em <Share size={13} style={{ display: 'inline', verticalAlign: '-2px' }} /> e escolha
            {' '}“Adicionar à Tela de Início” para usar sem internet.
          </span>
        </div>
      </div>
    );
  }

  return null;
}
