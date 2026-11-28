import { create } from 'zustand';

interface Ask { title: string; text?: string; action: string; danger?: boolean; resolve: (v: boolean) => void }
export const useConfirm = create<{ ask: Ask | null }>(() => ({ ask: null }));

/** Diálogo de confirmação no estilo do app (substitui o confirm do navegador). */
export function ask(title: string, opts: { text?: string; action?: string; danger?: boolean } = {}): Promise<boolean> {
  return new Promise((resolve) => {
    useConfirm.setState({ ask: { title, text: opts.text, action: opts.action ?? 'Confirmar', danger: opts.danger, resolve } });
  });
}
