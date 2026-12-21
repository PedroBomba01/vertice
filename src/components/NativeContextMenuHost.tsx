import { useEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckSquare,
  ClipboardPaste,
  Copy,
  Crop,
  ExternalLink,
  ImagePlus,
  Layers,
  Link2,
  RotateCw,
  ScanSearch,
  Scissors,
  Search,
  Sparkles,
  SquareArrowOutUpRight,
} from 'lucide-react';
import { openAiWidget, startSnipToAi } from '../lib/aiWidget';
import { bridge, type NativeContextMenuIcon } from '../lib/bridge';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { useStore } from '../lib/store';
import { useWeb } from '../lib/web';
import { useMenu, type MenuItem } from './ui';

function googleSearchUrl(q: string): string {
  return 'https://www.google.com/search?q=' + encodeURIComponent(q);
}

function isEditableElement(el: HTMLElement | null): boolean {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || 'text').toLowerCase();
    return !el.readOnly && !el.disabled && !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes(type);
  }
  return Boolean(el.closest('[contenteditable="true"], [contenteditable=""]'));
}

function readSelectedText(target: HTMLElement | null): string {
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    try {
      const start = target.selectionStart ?? 0;
      const end = target.selectionEnd ?? 0;
      if (end > start) {
        return target.value.slice(start, end).replace(/\s+/g, ' ').trim().slice(0, 8000);
      }
    } catch {
      // input types like email/number do not expose selectionStart
    }
  }
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed) return '';
  return sel.toString().replace(/\s+/g, ' ').trim().slice(0, 8000);
}

function renderNativeIcon(icon?: NativeContextMenuIcon) {
  switch (icon) {
    case 'copy': return <Copy />;
    case 'cut': return <Scissors />;
    case 'paste': return <ClipboardPaste />;
    case 'selectAll': return <CheckSquare />;
    case 'ai': return <Sparkles />;
    case 'searchCards': return <ScanSearch />;
    case 'flashcard': return <Layers />;
    case 'snip': return <Crop />;
    case 'image': return <ImagePlus />;
    case 'search': return <Search />;
    case 'external': return <ExternalLink />;
    case 'newTab': return <SquareArrowOutUpRight />;
    case 'link': return <Link2 />;
    case 'back': return <ArrowLeft />;
    case 'forward': return <ArrowRight />;
    case 'reload': return <RotateCw />;
    default: return undefined;
  }
}

/**
 * Recebe eventos de botão direito vindos do processo principal do Electron
 * (inclusive de dentro do <webview> do Navegador) e também garante o menu
 * universal ("Perguntar à IA", "Procurar em cards" e "Criar flashcard") em
 * qualquer ponto do app que não possua menu de contexto especializado.
 */
export function NativeContextMenuHost() {
  const menu = useMenu();

  useEffect(() => {
    const off = bridge.onContextMenu((payload) => {
      if (!payload || !Array.isArray(payload.items) || !payload.items.length) return;
      const mapped: MenuItem[] = payload.items.map((it) => {
        if (it === 'sep') return 'sep';
        return {
          label: it.label,
          icon: renderNativeIcon(it.icon),
          tone: it.tone,
          shortcut: it.shortcut,
          disabled: it.disabled,
          onClick: () => {
            bridge.runContextMenuAction(payload.menuId, it.id);
          },
        };
      });
      menu.open({ clientX: payload.x, clientY: payload.y }, mapped);
    });

    const onGlobalContextMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('.menu, .menu-backdrop, .snip-overlay, webview')) return;

      // No Electron, campos editáveis e links http(s) delegam ao menu nativo do main.cjs
      // (que combina Recortar/Copiar/Colar ou opções de link com Perguntar à IA e Procurar em cards).
      if (bridge.native && (isEditableElement(target) || Boolean(target?.closest('a[href^="http"]')))) {
        return;
      }

      e.preventDefault();
      const selectedText = readSelectedText(target);
      const items: MenuItem[] = [];

      if (selectedText) {
        const short = selectedText.length > 36 ? `${selectedText.slice(0, 36)}…` : selectedText;
        items.push(
          {
            label: 'Copiar',
            icon: <Copy />,
            shortcut: 'Ctrl+C',
            onClick: () => {
              navigator.clipboard?.writeText(selectedText).catch(() => {});
              useStore.getState().notify('Trecho copiado.');
            },
          },
          'sep',
          {
            label: 'Perguntar à IA',
            icon: <Sparkles />,
            tone: 'fire',
            onClick: () => openAiWidget({ text: selectedText }),
          },
          {
            label: 'Recortar print para IA',
            icon: <Crop />,
            tone: 'fire',
            onClick: () => startSnipToAi(),
          },
          {
            label: 'Procurar em cards',
            icon: <ScanSearch />,
            tone: 'amber',
            onClick: () => useStore.getState().searchFlashcards(selectedText),
          },
          {
            label: 'Criar flashcard',
            icon: <Layers />,
            tone: 'amber',
            onClick: () => openFlashcardModal({ front: selectedText, aiSourceText: selectedText }),
          },
          'sep',
          {
            label: 'Pesquisar no Google',
            icon: <Search />,
            onClick: () => {
              useWeb.getState().open(googleSearchUrl(selectedText), { title: `Google · ${short}` });
              useStore.getState().go('web');
            },
          },
        );
      } else {
        items.push(
          {
            label: 'Perguntar à IA',
            icon: <Sparkles />,
            tone: 'fire',
            onClick: () => openAiWidget({ text: '' }),
          },
          {
            label: 'Recortar print para IA',
            icon: <Crop />,
            tone: 'fire',
            onClick: () => startSnipToAi(),
          },
          {
            label: 'Procurar em cards',
            icon: <ScanSearch />,
            tone: 'amber',
            onClick: () => useStore.getState().searchFlashcards(''),
          },
          {
            label: 'Criar flashcard',
            icon: <Layers />,
            tone: 'amber',
            onClick: () => openFlashcardModal(),
          },
        );
      }

      menu.open(e, items);
    };

    window.addEventListener('contextmenu', onGlobalContextMenu);
    return () => {
      off?.();
      window.removeEventListener('contextmenu', onGlobalContextMenu);
    };
  }, []);

  return menu.node;
}
