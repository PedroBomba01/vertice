export type KeybindingCategory =
  | 'global'
  | 'navegador'
  | 'pdf'
  | 'resumos'
  | 'flashcards_revisao'
  | 'flashcards_editor'
  | 'acoes';

export type KeybindingScope =
  | 'global'
  | 'web'
  | 'pdf'
  | 'summary'
  | 'fc_review'
  | 'fc_editor'
  | 'foco';

export interface KeybindingDef {
  id: string;
  label: string;
  description?: string;
  category: KeybindingCategory;
  scope: KeybindingScope;
  defaultKeys: string | null;
  defaultAltKeys?: string[];
  requireNonInput?: boolean;
  forwardInWebview?: boolean;
}

export interface KeyEventLike {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  alt?: boolean;
  getModifierState?: (key: 'AltGraph') => boolean;
}

export interface WebKeybindingDescriptor {
  combo: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
  code?: string;
}

export const KEYBINDING_CATEGORY_LABELS: Record<KeybindingCategory, string> = {
  global: 'Navegação e janela',
  acoes: 'Ações rápidas, cronômetro e áudio',
  navegador: 'Navegador interno',
  pdf: 'Leitor de PDF',
  resumos: 'Leitor de Resumos',
  flashcards_revisao: 'Revisão de Flashcards',
  flashcards_editor: 'Editor de Flashcards',
};

export const KEYBINDING_CATEGORY_ORDER: KeybindingCategory[] = [
  'global',
  'acoes',
  'navegador',
  'pdf',
  'resumos',
  'flashcards_revisao',
  'flashcards_editor',
];

export const KEYBINDING_DEFS: KeybindingDef[] = [
  // ---------- Navegação e janela ----------
  {
    id: 'global:search',
    label: 'Busca global',
    description: 'Pesquisar matérias, PDFs, resumos, cards e comandos.',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+K',
    forwardInWebview: true,
  },
  {
    id: 'global:sidebar',
    label: 'Abrir ou recolher barra lateral esquerda',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+\\',
    defaultAltKeys: ['Ctrl+B'],
    forwardInWebview: true,
  },
  {
    id: 'nav:inicio',
    label: 'Ir para Início',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+1',
    forwardInWebview: true,
  },
  {
    id: 'nav:edital',
    label: 'Ir para Matérias',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+2',
    forwardInWebview: true,
  },
  {
    id: 'nav:flashcards',
    label: 'Ir para Flashcards',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+3',
    forwardInWebview: true,
  },
  {
    id: 'nav:redacoes',
    label: 'Ir para Redações',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+4',
    forwardInWebview: true,
  },
  {
    id: 'nav:web',
    label: 'Ir para Navegador',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+5',
    forwardInWebview: true,
  },
  {
    id: 'nav:tarefas',
    label: 'Abrir ou fechar Tarefas',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+6',
    forwardInWebview: true,
  },
  {
    id: 'nav:noticias',
    label: 'Ir para Notícias',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+7',
    forwardInWebview: true,
  },
  {
    id: 'nav:ajustes',
    label: 'Ir para Ajustes',
    category: 'global',
    scope: 'global',
    defaultKeys: 'Ctrl+,',
    forwardInWebview: true,
  },
  {
    id: 'nav:foco',
    label: 'Ir para Cronômetro e sons',
    description: 'Abre a tela do cronômetro, rádios, playlists e ruídos.',
    category: 'global',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'nav:lib-pdfs',
    label: 'Ir para Biblioteca · Arquivos PDF',
    category: 'global',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'nav:lib-resumos',
    label: 'Ir para Biblioteca · Resumos',
    category: 'global',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'nav:lib-questoes',
    label: 'Ir para Biblioteca · Questões',
    category: 'global',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'nav:lib-marcacoes',
    label: 'Ir para Biblioteca · Marcações',
    category: 'global',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'nav:lib-lixeira',
    label: 'Ir para Biblioteca · Lixeira',
    category: 'global',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'nav:ajustes-atalhos',
    label: 'Ir para Ajustes · Atalhos de teclado',
    category: 'global',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },

  // ---------- Ações rápidas, cronômetro e áudio ----------
  {
    id: 'foco:toggle',
    label: 'Iniciar ou pausar cronômetro na tela Foco',
    category: 'acoes',
    scope: 'foco',
    defaultKeys: 'Space',
    requireNonInput: true,
  },
  {
    id: 'timer:toggle-global',
    label: 'Iniciar ou pausar cronômetro (em qualquer tela)',
    description: 'Funciona mesmo fora da tela Cronômetro e sons.',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'timer:commit-global',
    label: 'Computar tempo e zerar cronômetro',
    description: 'Salva o tempo decorrido nas sessões de hoje e zera o relógio.',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'action:manual-session',
    label: 'Registrar estudo manual',
    description: 'Abre a janela para lançar tempo estudado fora do cronômetro.',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'action:new-flashcard',
    label: 'Novo flashcard',
    description: 'Abre o editor flutuante de criação de card.',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'action:search-flashcards',
    label: 'Procurar em flashcards',
    description: 'Abre a gaveta lateral de busca em todos os cards.',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'action:ask-ai',
    label: 'Abrir Perguntar à IA',
    description: 'Abre o widget flutuante do assistente de estudos.',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'action:snip-ai',
    label: 'Recortar print para IA',
    description: 'Inicia a seleção de tela e envia o print direto para a IA.',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'action:snip',
    label: 'Recortar print para flashcard',
    description: 'Inicia a seleção de tela para criar flashcard com imagem.',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'action:toggle-theme',
    label: 'Alternar modo escuro e claro',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'audio:toggle',
    label: 'Tocar ou pausar rádio / playlist',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'audio:mute',
    label: 'Silenciar ou ativar som do áudio',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'audio:prev',
    label: 'Faixa anterior da playlist',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'audio:next',
    label: 'Próxima faixa da playlist',
    category: 'acoes',
    scope: 'global',
    defaultKeys: null,
    forwardInWebview: true,
  },

  // ---------- Navegador interno ----------
  {
    id: 'web:new-tab',
    label: 'Nova aba',
    category: 'navegador',
    scope: 'web',
    defaultKeys: 'Ctrl+T',
    forwardInWebview: true,
  },
  {
    id: 'web:close-tab',
    label: 'Fechar aba atual',
    category: 'navegador',
    scope: 'web',
    defaultKeys: 'Ctrl+W',
    forwardInWebview: true,
  },
  {
    id: 'web:reopen-tab',
    label: 'Reabrir última aba fechada',
    category: 'navegador',
    scope: 'web',
    defaultKeys: 'Ctrl+Shift+T',
    forwardInWebview: true,
  },
  {
    id: 'web:next-tab',
    label: 'Próxima aba',
    category: 'navegador',
    scope: 'web',
    defaultKeys: 'Ctrl+Tab',
    forwardInWebview: true,
  },
  {
    id: 'web:prev-tab',
    label: 'Aba anterior',
    category: 'navegador',
    scope: 'web',
    defaultKeys: 'Ctrl+Shift+Tab',
    forwardInWebview: true,
  },
  {
    id: 'web:focus-address',
    label: 'Focar barra de endereço',
    category: 'navegador',
    scope: 'web',
    defaultKeys: 'Ctrl+L',
    forwardInWebview: true,
  },
  {
    id: 'web:reload',
    label: 'Recarregar página',
    category: 'navegador',
    scope: 'web',
    defaultKeys: 'Ctrl+R',
    forwardInWebview: true,
  },
  {
    id: 'web:back',
    label: 'Voltar página no histórico da aba',
    category: 'navegador',
    scope: 'web',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'web:forward',
    label: 'Avançar página no histórico da aba',
    category: 'navegador',
    scope: 'web',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'web:toggle-pin',
    label: 'Fixar ou desafixar aba atual',
    category: 'navegador',
    scope: 'web',
    defaultKeys: null,
    forwardInWebview: true,
  },
  {
    id: 'web:close-split',
    label: 'Fechar PDF ou resumo aberto ao lado',
    category: 'navegador',
    scope: 'web',
    defaultKeys: null,
    forwardInWebview: true,
  },

  // ---------- Leitor de PDF ----------
  {
    id: 'pdf:search',
    label: 'Buscar texto no PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'Ctrl+F',
  },
  {
    id: 'pdf:undo',
    label: 'Desfazer marcação no PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'Ctrl+Z',
    requireNonInput: true,
  },
  {
    id: 'pdf:redo',
    label: 'Refazer marcação no PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'Ctrl+Y',
    defaultAltKeys: ['Ctrl+Shift+Z'],
    requireNonInput: true,
  },
  {
    id: 'pdf:zoom-in',
    label: 'Aumentar zoom do PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'Ctrl++',
  },
  {
    id: 'pdf:zoom-out',
    label: 'Diminuir zoom do PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'Ctrl+-',
  },
  {
    id: 'pdf:zoom-fit',
    label: 'Ajustar PDF à largura',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'Ctrl+0',
  },
  {
    id: 'pdf:tool-select',
    label: 'Ferramenta: Selecionar texto e links',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'V',
    requireNonInput: true,
  },
  {
    id: 'pdf:tool-hl',
    label: 'Ferramenta: Marca-texto no texto',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'H',
    requireNonInput: true,
  },
  {
    id: 'pdf:tool-marker',
    label: 'Ferramenta: Marca-texto livre',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'M',
    requireNonInput: true,
  },
  {
    id: 'pdf:tool-pen',
    label: 'Ferramenta: Caneta',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'P',
    requireNonInput: true,
  },
  {
    id: 'pdf:tool-text',
    label: 'Ferramenta: Texto',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'T',
    requireNonInput: true,
  },
  {
    id: 'pdf:tool-eraser',
    label: 'Ferramenta: Borracha',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: 'E',
    requireNonInput: true,
  },
  {
    id: 'pdf:toggle-night',
    label: 'Alternar páginas escuras do PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: null,
  },
  {
    id: 'pdf:toggle-excerpts',
    label: 'Abrir ou fechar painel de trechos do PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: null,
  },
  {
    id: 'pdf:prev-page',
    label: 'Página anterior do PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: null,
    requireNonInput: true,
  },
  {
    id: 'pdf:next-page',
    label: 'Próxima página do PDF',
    category: 'pdf',
    scope: 'pdf',
    defaultKeys: null,
    requireNonInput: true,
  },

  // ---------- Leitor de Resumos ----------
  {
    id: 'sum:undo',
    label: 'Desfazer marcação no resumo',
    category: 'resumos',
    scope: 'summary',
    defaultKeys: 'Ctrl+Z',
    requireNonInput: true,
  },
  {
    id: 'sum:redo',
    label: 'Refazer marcação no resumo',
    category: 'resumos',
    scope: 'summary',
    defaultKeys: 'Ctrl+Y',
    defaultAltKeys: ['Ctrl+Shift+Z'],
    requireNonInput: true,
  },
  {
    id: 'sum:tool-select',
    label: 'Ferramenta: Selecionar e editar',
    category: 'resumos',
    scope: 'summary',
    defaultKeys: 'V',
    requireNonInput: true,
  },
  {
    id: 'sum:tool-hl',
    label: 'Ferramenta: Marca-texto',
    category: 'resumos',
    scope: 'summary',
    defaultKeys: 'H',
    requireNonInput: true,
  },
  {
    id: 'sum:tool-eraser',
    label: 'Ferramenta: Borracha',
    category: 'resumos',
    scope: 'summary',
    defaultKeys: 'E',
    requireNonInput: true,
  },
  {
    id: 'sum:toggle-edit',
    label: 'Editar resumo em blocos',
    category: 'resumos',
    scope: 'summary',
    defaultKeys: null,
    requireNonInput: true,
  },
  {
    id: 'sum:toggle-highlights',
    label: 'Abrir ou fechar painel de marcações do resumo',
    category: 'resumos',
    scope: 'summary',
    defaultKeys: null,
    requireNonInput: true,
  },
  {
    id: 'sum:toggle-status',
    label: 'Alternar status conferido / a conferir',
    category: 'resumos',
    scope: 'summary',
    defaultKeys: null,
    requireNonInput: true,
  },

  // ---------- Revisão de Flashcards ----------
  {
    id: 'fc-rev:reveal',
    label: 'Mostrar resposta / Avaliar “Bom”',
    description: 'Revela a resposta quando oculta e avalia como Bom depois de revelar.',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: 'Space',
    defaultAltKeys: ['Enter'],
    requireNonInput: true,
  },
  {
    id: 'fc-rev:rate-1',
    label: 'Avaliar: De novo',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: '1',
    requireNonInput: true,
  },
  {
    id: 'fc-rev:rate-2',
    label: 'Avaliar: Difícil',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: '2',
    requireNonInput: true,
  },
  {
    id: 'fc-rev:rate-3',
    label: 'Avaliar: Bom',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: '3',
    requireNonInput: true,
  },
  {
    id: 'fc-rev:rate-4',
    label: 'Avaliar: Fácil',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: '4',
    requireNonInput: true,
  },
  {
    id: 'fc-rev:skip',
    label: 'Pular card na sessão',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: 'S',
    defaultAltKeys: ['ArrowRight'],
    requireNonInput: true,
  },
  {
    id: 'fc-rev:edit',
    label: 'Editar card atual',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: 'E',
    requireNonInput: true,
  },
  {
    id: 'fc-rev:undo',
    label: 'Desfazer última avaliação',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: 'Ctrl+Z',
    requireNonInput: true,
  },
  {
    id: 'fc-rev:zoom-in',
    label: 'Aumentar tamanho do cartão',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: 'Ctrl++',
  },
  {
    id: 'fc-rev:zoom-out',
    label: 'Diminuir tamanho do cartão',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: 'Ctrl+-',
  },
  {
    id: 'fc-rev:zoom-reset',
    label: 'Restaurar tamanho do cartão',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: 'Ctrl+0',
  },
  {
    id: 'fc-rev:suspend',
    label: 'Suspender card atual',
    category: 'flashcards_revisao',
    scope: 'fc_review',
    defaultKeys: null,
    requireNonInput: true,
  },

  // ---------- Editor de Flashcards ----------
  {
    id: 'fc-ed:save',
    label: 'Salvar flashcard',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'Ctrl+Enter',
  },
  {
    id: 'fc-ed:bold',
    label: 'Negrito no campo ativo',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'Ctrl+B',
  },
  {
    id: 'fc-ed:italic',
    label: 'Itálico no campo ativo',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'Ctrl+I',
  },
  {
    id: 'fc-ed:underline',
    label: 'Sublinhado no campo ativo',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'Ctrl+U',
  },
  {
    id: 'fc-ed:latex',
    label: 'Inserir ou editar fórmula em LaTeX',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'Ctrl+M',
  },
  {
    id: 'fc-ed:cloze',
    label: 'Criar omissão Cloze',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'Ctrl+Shift+C',
  },
  {
    id: 'fc-ed:ol',
    label: 'Lista numerada',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'Ctrl+Shift+7',
  },
  {
    id: 'fc-ed:ul',
    label: 'Lista com marcadores',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'Ctrl+Shift+8',
  },
  {
    id: 'fc-ed:close',
    label: 'Fechar painel do editor (fora de campo de texto)',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: 'E',
    requireNonInput: true,
  },
  {
    id: 'fc-ed:snip',
    label: 'Tirar print para o campo atual',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: null,
  },
  {
    id: 'fc-ed:quote',
    label: 'Alternar citação no campo ativo',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: null,
  },
  {
    id: 'fc-ed:hr',
    label: 'Inserir linha divisória no campo ativo',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: null,
  },
  {
    id: 'fc-ed:table',
    label: 'Inserir tabela no campo ativo',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: null,
  },
  {
    id: 'fc-ed:toggle-kind',
    label: 'Alternar tipo Básico / Cloze',
    category: 'flashcards_editor',
    scope: 'fc_editor',
    defaultKeys: null,
  },
];

export const KEYBINDING_DEF_MAP: ReadonlyMap<string, KeybindingDef> = new Map(
  KEYBINDING_DEFS.map((d) => [d.id, d]),
);

const MODIFIER_KEYS = new Set(['Control', 'Shift', 'Alt', 'Meta', 'OS', 'AltGraph', 'Dead', 'Process', 'Unidentified']);

const KEY_ALIASES: Record<string, string> = {
  ' ': 'Space',
  spacebar: 'Space',
  space: 'Space',
  esc: 'Escape',
  escape: 'Escape',
  return: 'Enter',
  enter: 'Enter',
  tab: 'Tab',
  backspace: 'Backspace',
  delete: 'Delete',
  del: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  arrowup: 'ArrowUp',
  up: 'ArrowUp',
  arrowdown: 'ArrowDown',
  down: 'ArrowDown',
  arrowleft: 'ArrowLeft',
  left: 'ArrowLeft',
  arrowright: 'ArrowRight',
  right: 'ArrowRight',
  plus: '+',
  add: '+',
  '=': '+',
  minus: '-',
  subtract: '-',
  _: '-',
};

export function normalizeKeyToken(rawKey: string, code?: string): string | null {
  if (!rawKey && !code) return null;
  if (MODIFIER_KEYS.has(rawKey)) return null;

  // Trata teclas especiais por código físico para evitar variações de layout/Shift
  if (code === 'Space') return 'Space';
  if (code === 'NumpadAdd' || code === 'Equal') return '+';
  if (code === 'NumpadSubtract' || code === 'Minus') return '-';
  if (code === 'NumpadEnter') return 'Enter';
  if (code === 'IntlBackslash' || (code === 'Backslash' && rawKey !== ']' && rawKey !== '}')) {
    return '\\';
  }
  if (code && /^Digit([0-9])$/.test(code)) {
    return code.slice(5);
  }
  if (code && /^Numpad([0-9])$/.test(code)) {
    return code.slice(6);
  }

  const trimmed = rawKey.trim();
  if (!trimmed && rawKey === ' ') return 'Space';
  const lower = trimmed.toLowerCase();
  if (KEY_ALIASES[lower]) return KEY_ALIASES[lower];
  if (/^f([1-9]|1[0-2])$/i.test(trimmed)) return trimmed.toUpperCase();
  if (trimmed.length === 1) return trimmed.toUpperCase();
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

export function normalizeBinding(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Divide mantendo '+' literal quando for a tecla final (ex.: 'Ctrl++')
  const parts: string[] = [];
  let i = 0;
  while (i < trimmed.length) {
    if (trimmed[i] === '+') {
      parts.push('+');
      i += 1;
      continue;
    }
    const next = trimmed.indexOf('+', i);
    if (next === -1) {
      parts.push(trimmed.slice(i));
      break;
    }
    parts.push(trimmed.slice(i, next));
    if (next === trimmed.length - 1) {
      break;
    }
    i = next + 1;
    // Se veio '++', o próximo char é '+' literal
    if (trimmed[i] === '+' && i === trimmed.length - 1) {
      parts.push('+');
      break;
    }
  }

  let ctrl = false;
  let alt = false;
  let shift = false;
  let keyToken: string | null = null;

  for (const part of parts) {
    const p = part.trim();
    const low = p.toLowerCase();
    if (low === 'ctrl' || low === 'control' || low === 'cmd' || low === 'meta' || low === 'mod') {
      ctrl = true;
    } else if (low === 'alt' || low === 'option') {
      alt = true;
    } else if (low === 'shift') {
      shift = true;
    } else if (p) {
      keyToken = normalizeKeyToken(p);
    }
  }

  if (!keyToken) return null;
  const mods: string[] = [];
  if (ctrl) mods.push('Ctrl');
  if (alt) mods.push('Alt');
  if (shift) mods.push('Shift');
  return [...mods, keyToken].join('+');
}

export function parseBinding(binding: string | null | undefined): {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
} | null {
  const norm = normalizeBinding(binding);
  if (!norm) return null;
  let ctrl = false;
  let alt = false;
  let shift = false;
  let rest = norm;

  while (true) {
    if (rest.startsWith('Ctrl+')) {
      ctrl = true;
      rest = rest.slice(5);
    } else if (rest.startsWith('Alt+')) {
      alt = true;
      rest = rest.slice(4);
    } else if (rest.startsWith('Shift+')) {
      shift = true;
      rest = rest.slice(6);
    } else {
      break;
    }
  }
  if (!rest) return null;
  return { ctrl, alt, shift, key: rest };
}

export function keyboardEventToBinding(e: KeyEventLike): string | null {
  const rawCtrl = Boolean(e.ctrlKey ?? e.ctrl);
  const rawMeta = Boolean(e.metaKey ?? e.meta);
  const rawAlt = Boolean(e.altKey ?? e.alt);
  const rawShift = Boolean(e.shiftKey ?? e.shift);

  // Ignora AltGr (Ctrl+Alt no Windows/Linux ABNT2) e teclas mortas
  if (e.key === 'AltGraph' || e.getModifierState?.('AltGraph')) return null;

  const keyToken = normalizeKeyToken(e.key, e.code);
  if (!keyToken) return null;

  const mods: string[] = [];
  if (rawCtrl || rawMeta) mods.push('Ctrl');
  if (rawAlt) mods.push('Alt');
  if (rawShift) mods.push('Shift');
  return [...mods, keyToken].join('+');
}

export function eventMatchesBinding(e: KeyEventLike, binding: string | null | undefined): boolean {
  const parsed = parseBinding(binding);
  if (!parsed) return false;

  const ctrl = Boolean(e.ctrlKey ?? e.ctrl ?? e.metaKey ?? e.meta);
  const alt = Boolean(e.altKey ?? e.alt);
  const shift = Boolean(e.shiftKey ?? e.shift);

  // Ignora AltGr (Ctrl+Alt junto quando o atalho não pede Alt)
  if ((ctrl && alt && !parsed.alt) || e.getModifierState?.('AltGraph')) return false;

  if (ctrl !== parsed.ctrl || alt !== parsed.alt) return false;
  // Para '+' / '-', aceita Shift quando ele foi usado só para digitar '+' no teclado (ex.: Shift+=)
  const isSymbolZoomKey = parsed.key === '+' || parsed.key === '-';
  if (shift !== parsed.shift && !(isSymbolZoomKey && !parsed.shift && e.key === parsed.key)) {
    return false;
  }

  const keyToken = normalizeKeyToken(e.key, e.code);
  if (keyToken === parsed.key) return true;

  // Compatibilidade extra para caractere produzido diretamente (ex.: '+' via Shift+= no teclado US/BR)
  if (parsed.key === '+' && (e.key === '+' || e.key === '=')) return true;
  if (parsed.key === '-' && (e.key === '-' || e.key === '_')) return true;
  if (parsed.key === ',' && e.key === ',') return true;

  return false;
}

export function sanitizeKeybindingsMap(
  raw: unknown,
): Record<string, string | null> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const clean: Record<string, string | null> = {};
  for (const [id, val] of Object.entries(raw as Record<string, unknown>)) {
    const def = KEYBINDING_DEF_MAP.get(id);
    if (!def) continue;
    const defNorm = def.defaultKeys ? normalizeBinding(def.defaultKeys) : null;
    if (val === null) {
      if (defNorm !== null) clean[id] = null;
    } else if (typeof val === 'string') {
      const norm = normalizeBinding(val);
      if (norm && norm !== defNorm) clean[id] = norm;
    }
  }
  return Object.keys(clean).length > 0 ? clean : undefined;
}

export function resolveKeybindings(
  overrides?: Record<string, string | null> | null,
): Record<string, string | null> {
  const resolved: Record<string, string | null> = {};
  for (const def of KEYBINDING_DEFS) {
    if (overrides && Object.prototype.hasOwnProperty.call(overrides, def.id)) {
      const val = overrides[def.id];
      resolved[def.id] = val ? normalizeBinding(val) : null;
    } else {
      resolved[def.id] = def.defaultKeys ? normalizeBinding(def.defaultKeys) : null;
    }
  }
  return resolved;
}

export function getBindingForAction(
  id: string,
  overrides?: Record<string, string | null> | null,
): string | null {
  if (overrides && Object.prototype.hasOwnProperty.call(overrides, id)) {
    const val = overrides[id];
    return val ? normalizeBinding(val) : null;
  }
  const def = KEYBINDING_DEF_MAP.get(id);
  return def?.defaultKeys ? normalizeBinding(def.defaultKeys) : null;
}

export function scopesCanConflict(a: KeybindingScope, b: KeybindingScope): boolean {
  if (a === 'global' || b === 'global') return true;
  // Navegador também pode coexistir com PDF/Resumo aberto ao lado no split
  if (a === b) return true;
  if ((a === 'web' && (b === 'pdf' || b === 'summary')) || (b === 'web' && (a === 'pdf' || a === 'summary'))) {
    return true;
  }
  return false;
}

export function findKeybindingConflicts(
  actionId: string,
  candidateCombo: string | null,
  overrides?: Record<string, string | null> | null,
): KeybindingDef[] {
  const norm = normalizeBinding(candidateCombo);
  if (!norm) return [];
  const targetDef = KEYBINDING_DEF_MAP.get(actionId);
  if (!targetDef) return [];
  const resolved = resolveKeybindings(overrides);

  const conflicts: KeybindingDef[] = [];
  for (const def of KEYBINDING_DEFS) {
    if (def.id === actionId) continue;
    if (!scopesCanConflict(targetDef.scope, def.scope)) continue;
    if (resolved[def.id] === norm) {
      conflicts.push(def);
    }
  }
  return conflicts;
}

export function matchesKeybinding(
  actionId: string,
  e: KeyEventLike,
  overrides?: Record<string, string | null> | null,
): boolean {
  const def = KEYBINDING_DEF_MAP.get(actionId);
  if (!def) return false;
  const hasCustom = Boolean(overrides && Object.prototype.hasOwnProperty.call(overrides, actionId));
  const primary = hasCustom
    ? (overrides![actionId] ? normalizeBinding(overrides![actionId]) : null)
    : (def.defaultKeys ? normalizeBinding(def.defaultKeys) : null);

  if (primary && eventMatchesBinding(e, primary)) return true;

  // Atalhos secundários implícitos só valem enquanto o atalho ainda está no padrão e o combo não foi atribuído a outra ação do mesmo escopo
  if (!hasCustom && def.defaultAltKeys?.length) {
    const resolved = resolveKeybindings(overrides);
    for (const alt of def.defaultAltKeys) {
      const normAlt = normalizeBinding(alt);
      if (!normAlt) continue;
      const claimedElsewhere = KEYBINDING_DEFS.some((other) => {
        if (other.id === actionId) return false;
        if (!scopesCanConflict(def.scope, other.scope)) return false;
        if (actionId === 'global:sidebar' && other.id === 'fc-ed:bold' && normAlt === 'Ctrl+B') {
          const otherHasCustom = Boolean(overrides && Object.prototype.hasOwnProperty.call(overrides, other.id));
          if (!otherHasCustom) return false;
        }
        return resolved[other.id] === normAlt;
      });
      if (!claimedElsewhere && eventMatchesBinding(e, normAlt)) return true;
    }
  }
  return false;
}

const DISPLAY_TOKEN_MAP: Record<string, string> = {
  Space: 'Espaço',
  Escape: 'Esc',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  Delete: 'Del',
  PageUp: 'PgUp',
  PageDown: 'PgDn',
};

export function formatBindingParts(
  binding: string | null | undefined,
  platform = typeof navigator !== 'undefined' ? navigator.platform : '',
): string[] {
  const parsed = parseBinding(binding);
  if (!parsed) return [];
  const isMac = /mac/i.test(platform);
  const out: string[] = [];
  if (parsed.ctrl) out.push(isMac ? '⌘' : 'Ctrl');
  if (parsed.alt) out.push(isMac ? '⌥' : 'Alt');
  if (parsed.shift) out.push(isMac ? '⇧' : 'Shift');
  out.push(DISPLAY_TOKEN_MAP[parsed.key] ?? parsed.key);
  return out;
}

export function formatBinding(
  binding: string | null | undefined,
  platform = typeof navigator !== 'undefined' ? navigator.platform : '',
): string {
  const parts = formatBindingParts(binding, platform);
  if (!parts.length) return '';
  const isMac = /mac/i.test(platform);
  if (isMac) {
    return parts.join('');
  }
  return parts.join('+');
}

export function getBindingLabel(
  actionId: string,
  overrides?: Record<string, string | null> | null,
  platform = typeof navigator !== 'undefined' ? navigator.platform : '',
): string {
  return formatBinding(getBindingForAction(actionId, overrides), platform);
}

export function getWebForwardKeybindings(
  overrides?: Record<string, string | null> | null,
): WebKeybindingDescriptor[] {
  const resolved = resolveKeybindings(overrides);
  const out: WebKeybindingDescriptor[] = [];
  const seen = new Set<string>();

  const pushCombo = (combo: string | null) => {
    const parsed = parseBinding(combo);
    if (!parsed) return;
    // No webview só interceptamos atalhos com modificador (Ctrl/Alt) ou teclas F1–F12
    // para nunca atrapalhar digitação comum em caixas de texto dentro de sites.
    const isFn = /^F([1-9]|1[0-2])$/.test(parsed.key);
    if (!parsed.ctrl && !parsed.alt && !isFn) return;
    const norm = normalizeBinding(combo)!;
    if (seen.has(norm)) return;
    seen.add(norm);
    out.push({
      combo: norm,
      ctrl: parsed.ctrl,
      alt: parsed.alt,
      shift: parsed.shift,
      key: parsed.key,
    });
  };

  for (const def of KEYBINDING_DEFS) {
    if (!def.forwardInWebview) continue;
    pushCombo(resolved[def.id]);
    const hasCustom = Boolean(overrides && Object.prototype.hasOwnProperty.call(overrides, def.id));
    if (!hasCustom && def.defaultAltKeys?.length) {
      for (const alt of def.defaultAltKeys) {
        const normAlt = normalizeBinding(alt);
        // Preserva Ctrl+B para negrito em editores dentro de sites quando não foi explicitamente atribuído
        if (normAlt !== 'Ctrl+B') pushCombo(normAlt);
      }
    }
  }
  return out;
}
