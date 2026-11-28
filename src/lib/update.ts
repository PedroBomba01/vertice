import { create } from 'zustand';
import { bridge, type UpdateState } from './bridge';

export const useUpdate = create<{ s: UpdateState | null }>(() => ({ s: null }));

if (bridge.native) {
  bridge.updateGet().then((s) => useUpdate.setState({ s }));
  bridge.onUpdate((s) => useUpdate.setState({ s }));
}

export const updateText = (s: UpdateState | null) => {
  if (!s) return '';
  switch (s.state) {
    case 'disabled': return 'Atualização automática ainda não configurada.';
    case 'checking': return 'Procurando atualizações…';
    case 'latest': return 'Você está na versão mais recente.';
    case 'downloading': return `Baixando a versão ${s.version}: ${Math.round(s.progress * 100)}%`;
    case 'ready': return `Versão ${s.version} pronta para instalar.`;
    case 'error': return s.error || 'Não foi possível procurar atualizações.';
    default: return 'O Vértice procura atualizações sozinho ao abrir e a cada 6 horas.';
  }
};
