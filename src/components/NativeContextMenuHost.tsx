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
import { bridge, type NativeContextMenuIcon } from '../lib/bridge';
import { useMenu, type MenuItem } from './ui';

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
 * (inclusive de dentro do <webview> do Navegador) e os exibe usando o menu
 * moderno do Vértice em vez do popup nativo do sistema.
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
    return () => {
      off?.();
    };
  }, []);

  return menu.node;
}
