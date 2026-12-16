import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterSelectOptions,
  findEdgeEnabledIndex,
  findNextEnabledIndex,
  foldSelectText,
  type SelectOptionItem,
} from '../src/lib/selectUtils';
import {
  BLOCKING_OVERLAY_SELECTOR,
  BLOCKING_POPUP_SELECTOR,
  FLASHCARD_EDITOR_DRAWER_SELECTOR,
  FLOATING_PANEL_SELECTOR,
  hasOpenBlockingOverlay,
  hasOpenBlockingPopup,
  hasOpenFlashcardDrawer,
  hasOpenFlashcardEditorDrawer,
  isInsideFloatingPanel,
  isInteractiveControlTarget,
  isTextInputTarget,
  isTopModalOverlay,
  shouldBlockFocusSpace,
  shouldIgnoreViewShortcut,
  type QueryDocLike,
  type TargetLike,
} from '../src/lib/uiGuards';
import {
  BACKUP_PREF_KEYS,
  clearAllLocalPrefs,
  restoreLocalPrefs,
  snapshotLocalPrefs,
} from '../src/lib/localPrefs';
import {
  closeFlashcardModal,
  openFlashcardModal,
  useFlashcardDraft,
} from '../src/lib/flashcardDraft';
import { computeDualDrawerWidths } from '../src/lib/fcDrawerLayout';
import {
  detectSidebarAutoMode,
  isQuestionSiteUrl,
  resolveEffectiveSidebarCollapsed,
  type SidebarAutoInput,
} from '../src/lib/sidebarAuto';

function makeTarget(
  tagName: string,
  opts: { isContentEditable?: boolean; closestMatches?: string[] } = {},
): TargetLike {
  const matches = new Set(opts.closestMatches || []);
  return {
    tagName,
    isContentEditable: opts.isContentEditable,
    closest(selector: string) {
      for (const token of selector.split(',').map((s) => s.trim())) {
        if (matches.has(token)) return { selector: token };
      }
      return null;
    },
  };
}

function makeDoc(presentSelectors: string[], overlays: unknown[] = []): QueryDocLike {
  const present = new Set(presentSelectors);
  return {
    querySelector(selector: string) {
      for (const part of selector.split(',').map((s) => s.trim())) {
        if (present.has(part)) return { selector: part };
      }
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === '.overlay:not(.closing)') return overlays;
      return [];
    },
  };
}

describe('selectUtils (Select moderno)', () => {
  const opts: SelectOptionItem[] = [
    { value: '', label: 'Todas as matérias', disabled: true },
    { value: 'dir', label: 'Direito Constitucional', group: 'Jurídicas' },
    { value: 'port', label: 'Língua Portuguesa', group: 'Básicas' },
    { value: 'adm', label: 'Administração Pública', disabled: true, group: 'Gestão' },
    { value: 'cbm', label: 'Combate a Incêndio', group: 'Específicas' },
  ];

  it('normaliza acentos e filtra por label ou group', () => {
    assert.equal(foldSelectText('Ética e Cidadania'), 'etica e cidadania');
    assert.equal(filterSelectOptions(opts, '').length, opts.length);
    assert.deepEqual(
      filterSelectOptions(opts, 'lingua').map((o) => o.value),
      ['port'],
    );
    assert.deepEqual(
      filterSelectOptions(opts, 'juridicas').map((o) => o.value),
      ['dir'],
    );
    assert.deepEqual(
      filterSelectOptions(opts, '  INcEnDiO ').map((o) => o.value),
      ['cbm'],
    );
  });

  it('navega por teclado pulando itens desabilitados com wraparound', () => {
    assert.equal(findEdgeEnabledIndex(opts, 'first'), 1);
    assert.equal(findEdgeEnabledIndex(opts, 'last'), 4);

    assert.equal(findNextEnabledIndex(opts, 1, 1), 2);
    // Do índice 2 pula o 3 (disabled) para o 4
    assert.equal(findNextEnabledIndex(opts, 2, 1), 4);
    // Wraparound do final para o primeiro habilitado (1), pulando o 0 (disabled)
    assert.equal(findNextEnabledIndex(opts, 4, 1), 1);
    // Para cima do índice 1 pula 0 e vai ao último (4)
    assert.equal(findNextEnabledIndex(opts, 1, -1), 4);

    const allDisabled = [{ disabled: true }, { disabled: true }];
    assert.equal(findNextEnabledIndex(allDisabled, 0, 1), -1);
    assert.equal(findEdgeEnabledIndex(allDisabled, 'first'), -1);
    assert.equal(findNextEnabledIndex([], 0, 1), -1);
  });
});

describe('uiGuards (atalhos, menus, modais e gaveta de flashcard)', () => {
  it('identifica campos de texto e controles interativos', () => {
    assert.equal(isTextInputTarget(makeTarget('input')), true);
    assert.equal(isTextInputTarget(makeTarget('TEXTAREA')), true);
    assert.equal(isTextInputTarget(makeTarget('DIV', { isContentEditable: true })), true);
    assert.equal(
      isTextInputTarget(makeTarget('SPAN', { closestMatches: ['[contenteditable="true"]'] })),
      true,
    );
    assert.equal(isTextInputTarget(makeTarget('DIV')), false);

    assert.equal(
      isInteractiveControlTarget(makeTarget('BUTTON', { closestMatches: ['.ui-select-trigger'] })),
      true,
    );
    assert.equal(
      isInteractiveControlTarget(makeTarget('SPAN', { closestMatches: ['button'] })),
      true,
    );
    assert.equal(isInteractiveControlTarget(makeTarget('DIV')), false);
  });

  it('detecta painéis flutuantes, overlays, popups e topo de pilha modal', () => {
    const insideDrawer = makeTarget('DIV', { closestMatches: [FLOATING_PANEL_SELECTOR.split(',')[0].trim()] });
    assert.equal(isInsideFloatingPanel(insideDrawer), true);
    assert.equal(isInsideFloatingPanel(makeTarget('DIV')), false);

    const modalA = { id: 'modal-a' };
    const modalB = { id: 'modal-b' };

    const docStacked = makeDoc(['.overlay:not(.closing)'], [modalA, modalB]);
    assert.equal(hasOpenBlockingOverlay(docStacked), true);
    assert.equal(isTopModalOverlay(modalA, docStacked), false);
    assert.equal(isTopModalOverlay(modalB, docStacked), true);

    const docWithSelect = makeDoc(
      ['.overlay:not(.closing)', '.ui-select-menu:not(.closing)'],
      [modalA],
    );
    assert.equal(hasOpenBlockingPopup(docWithSelect), true);
    assert.equal(isTopModalOverlay(modalA, docWithSelect), false);

    const docDrawer = makeDoc(['.fc-drawer:not(.closing)']);
    assert.equal(hasOpenFlashcardDrawer(docDrawer), true);
    assert.equal(hasOpenBlockingOverlay(docDrawer), false);
    assert.equal(
      shouldIgnoreViewShortcut(makeTarget('DIV'), { doc: docDrawer, blockWhenDrawerOpen: true }),
      true,
    );
    assert.equal(
      shouldIgnoreViewShortcut(makeTarget('DIV'), { doc: docDrawer, blockWhenDrawerOpen: false }),
      false,
    );

    // Com apenas "Procurar em cards" aberto (sem editor), atalhos da revisão funcionam fora de campos de texto
    const docSearchOnly = makeDoc(['.fc-drawer:not(.closing)']);
    assert.equal(hasOpenFlashcardEditorDrawer(docSearchOnly), false);
    assert.equal(
      shouldIgnoreViewShortcut(makeTarget('DIV'), {
        doc: docSearchOnly,
        blockWhenDrawerOpen: true,
        allowSearchDrawer: true,
      }),
      false,
    );
    assert.equal(
      shouldIgnoreViewShortcut(makeTarget('INPUT'), {
        doc: docSearchOnly,
        blockWhenDrawerOpen: true,
        allowSearchDrawer: true,
      }),
      true,
    );

    // Quando o editor de flashcards também está aberto, bloqueia atalhos da revisão
    const docWithEditor = makeDoc(['.fc-drawer:not(.closing)', FLASHCARD_EDITOR_DRAWER_SELECTOR]);
    assert.equal(hasOpenFlashcardEditorDrawer(docWithEditor), true);
    assert.equal(
      shouldIgnoreViewShortcut(makeTarget('DIV'), {
        doc: docWithEditor,
        blockWhenDrawerOpen: true,
        allowSearchDrawer: true,
      }),
      true,
    );
  });

  it('bloqueia atalho Espaço do Foco quando controles, menus ou gaveta estão ativos', () => {
    const emptyDoc = makeDoc([]);
    const playTarget = makeTarget('BUTTON', { closestMatches: ['button'] });
    const selectTrigger = makeTarget('BUTTON', { closestMatches: ['.ui-select-trigger', 'button'] });
    const plainDiv = makeTarget('DIV');

    assert.equal(shouldBlockFocusSpace(selectTrigger, false, emptyDoc), true);
    assert.equal(shouldBlockFocusSpace(playTarget, false, emptyDoc), true);
    assert.equal(shouldBlockFocusSpace(playTarget, true, emptyDoc), false);
    assert.equal(shouldBlockFocusSpace(plainDiv, false, emptyDoc), false);

    assert.equal(
      shouldBlockFocusSpace(playTarget, true, makeDoc([BLOCKING_OVERLAY_SELECTOR.split(',')[0].trim()])),
      true,
    );
    assert.equal(
      shouldBlockFocusSpace(playTarget, true, makeDoc([BLOCKING_POPUP_SELECTOR.split(',')[0].trim()])),
      true,
    );
    assert.equal(shouldBlockFocusSpace(playTarget, true, makeDoc(['.fc-drawer:not(.closing)'])), true);
  });
});

describe('localPrefs (snapshot, restauração e limpeza de preferências)', () => {
  it('inclui chaves atuais da gaveta, widget IA e modo noturno de PDF e preserva compatibilidade na restauração', () => {
    assert.ok(BACKUP_PREF_KEYS.includes('vertice-fc-drawer-width-v1'));
    assert.ok(BACKUP_PREF_KEYS.includes('vertice-web-ai-size-v1'));
    assert.ok(BACKUP_PREF_KEYS.includes('vertice-pdf-night'));

    const storageMap = new Map<string, string>();
    const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        get length() {
          return storageMap.size;
        },
        key(index: number) {
          return Array.from(storageMap.keys())[index] ?? null;
        },
        getItem(key: string) {
          return storageMap.has(key) ? storageMap.get(key)! : null;
        },
        setItem(key: string, value: string) {
          storageMap.set(key, String(value));
        },
        removeItem(key: string) {
          storageMap.delete(key);
        },
      },
    });

    try {
      storageMap.set('vertice-fc-drawer-width-v1', '520');
      storageMap.set('vertice-web-ai-size-v1', '{"width":400,"height":460}');
      storageMap.set('vertice-pdf-night', '1');
      storageMap.set('unrelated-key', 'keep-me');

      const snap = snapshotLocalPrefs();
      assert.deepEqual(snap, {
        'vertice-fc-drawer-width-v1': '520',
        'vertice-web-ai-size-v1': '{"width":400,"height":460}',
        'vertice-pdf-night': '1',
      });

      clearAllLocalPrefs();
      assert.equal(storageMap.has('vertice-fc-drawer-width-v1'), false);
      assert.equal(storageMap.get('unrelated-key'), 'keep-me');

      const restored = restoreLocalPrefs({
        ...snap,
        'vertice-fc-widget-rect-v1': '{"left":10}',
        'evil-key': 'ignored',
      });
      assert.equal(restored, true);
      assert.equal(storageMap.get('vertice-fc-drawer-width-v1'), '520');
      assert.equal(storageMap.get('vertice-fc-widget-rect-v1'), '{"left":10}');
      assert.equal(storageMap.has('evil-key'), false);
    } finally {
      if (prevDescriptor) {
        Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
    }
  });
});

describe('flashcardDraft (ciclo de vida da gaveta de flashcard)', () => {
  it('reaproveita rascunho em criação quando aberto sem payload e substitui quando há conteúdo ou edição', () => {
    closeFlashcardModal();
    openFlashcardModal();
    const first = useFlashcardDraft.getState().draft;
    const seq1 = useFlashcardDraft.getState().focusSeq;
    assert.ok(first);

    // Reabrir sem payload durante criação não incrementa draft.id nem apaga o formulário
    openFlashcardModal();
    assert.equal(useFlashcardDraft.getState().draft?.id, first.id);
    assert.equal(useFlashcardDraft.getState().focusSeq, seq1 + 1);

    // Abrir com conteúdo cria um novo rascunho
    openFlashcardModal({ front: 'Pergunta capturada', subjectId: 'sub-1' });
    const second = useFlashcardDraft.getState().draft;
    assert.ok(second && second.id > first.id);
    assert.equal(second.front, 'Pergunta capturada');

    closeFlashcardModal();
    assert.equal(useFlashcardDraft.getState().draft, null);
  });

  it('posiciona Editor e Procurar em cards lado a lado sem sobreposição e aproveita espaço extra ao recolher a barra lateral', () => {
    const soloEditor = computeDualDrawerWidths({
      viewportWidth: 1440,
      sidebarCollapsed: false,
      editor: { width: 500, dragging: false },
      search: null,
    });
    assert.equal(soloEditor.dual, false);
    assert.equal(soloEditor.editorWidth, 500);
    assert.equal(soloEditor.searchRight, 500);
    assert.equal(soloEditor.totalOffset, 500);

    const dualOpenSide = computeDualDrawerWidths({
      viewportWidth: 1280,
      sidebarCollapsed: false,
      editor: { width: 500, dragging: false },
      search: { width: 480, dragging: false },
    });
    assert.equal(dualOpenSide.dual, true);
    assert.equal(dualOpenSide.searchRight, dualOpenSide.editorWidth);
    assert.equal(dualOpenSide.totalOffset, dualOpenSide.editorWidth + dualOpenSide.searchWidth);
    assert.ok(dualOpenSide.totalOffset <= 1280 - 232, 'Não invade a barra lateral esquerda');

    const dualCollapsedSide = computeDualDrawerWidths({
      viewportWidth: 1280,
      sidebarCollapsed: true,
      editor: { width: 500, dragging: false },
      search: { width: 480, dragging: false },
    });
    assert.equal(dualCollapsedSide.dual, true);
    assert.equal(dualCollapsedSide.editorWidth, 500);
    assert.equal(dualCollapsedSide.searchWidth, 480);
    assert.equal(dualCollapsedSide.searchRight, 500);
    assert.equal(dualCollapsedSide.totalOffset, 980);
  });
});

describe('sidebarAuto (recolhimento automático em foco de estudo)', () => {
  const baseInput = (): SidebarAutoInput => ({
    view: 'inicio',
    materialsTab: 'arquivos',
    pdfOpen: null,
    summaryOpen: null,
    pdfs: [{ id: 'pdf-1' }],
    summaries: [{ id: 'sum-1' }],
    courseTab: 'materias',
    libraryTab: 'arquivos',
    subjectId: 'sub-1',
    topicId: null,
    topicTab: 'pdfs',
    questions: [{ subjectId: 'sub-1', topicId: 'top-1' }],
    flashcardReviewActive: false,
    webPdfId: null,
    webSummaryId: null,
    activeWebTab: null,
  });

  it('reconhece plataformas e URLs de questões no navegador sem falsos positivos em buscas ou vídeos', () => {
    assert.equal(isQuestionSiteUrl('https://www.tecconcursos.com.br/questoes/123456'), true);
    assert.equal(isQuestionSiteUrl('https://www.qconcursos.com/questoes-de-concursos/questoes'), true);
    assert.equal(isQuestionSiteUrl('https://questoes.grancursosonline.com.br/'), true);
    assert.equal(isQuestionSiteUrl('https://questoes.estrategiaconcursos.com.br/'), true);
    assert.equal(isQuestionSiteUrl('https://www.aprovaconcursos.com.br/questoes-de-concurso/questoes'), true);

    assert.equal(isQuestionSiteUrl('vertice:new', 'Nova aba'), false);
    assert.equal(isQuestionSiteUrl('https://www.google.com/search?q=questoes+cbmerj', 'questoes - Pesquisa Google'), false);
    assert.equal(isQuestionSiteUrl('https://www.youtube.com/watch?v=123', 'Resolvendo questões ao vivo'), false);
    assert.equal(isQuestionSiteUrl('https://www.planalto.gov.br/ccivil_03/constituicao/constituicao.htm'), false);
  });

  it('ativa recolhimento automático em revisões, resumos, PDFs e questões (no app e navegador)', () => {
    assert.equal(detectSidebarAutoMode(baseInput()), null);

    // Revisão de flashcards (standalone ou em Matérias/Assunto)
    assert.equal(
      detectSidebarAutoMode({ ...baseInput(), view: 'flashcards', flashcardReviewActive: true }),
      'review',
    );
    assert.equal(
      detectSidebarAutoMode({
        ...baseInput(),
        view: 'edital',
        courseTab: 'materias',
        topicId: 'top-1',
        topicTab: 'flashcards',
        flashcardReviewActive: true,
      }),
      'review',
    );
    assert.equal(
      detectSidebarAutoMode({ ...baseInput(), view: 'flashcards', flashcardReviewActive: false }),
      null,
    );

    // PDF aberto (leitor dedicado e lado a lado no navegador)
    assert.equal(
      detectSidebarAutoMode({ ...baseInput(), view: 'pdf', materialsTab: 'arquivos', pdfOpen: 'pdf-1' }),
      'pdf',
    );
    assert.equal(
      detectSidebarAutoMode({ ...baseInput(), view: 'pdf', materialsTab: 'arquivos', pdfOpen: null }),
      null,
    );
    assert.equal(
      detectSidebarAutoMode({ ...baseInput(), view: 'web', webPdfId: 'pdf-1' }),
      'pdf',
    );

    // Resumo aberto (leitor dedicado e lado a lado no navegador)
    assert.equal(
      detectSidebarAutoMode({ ...baseInput(), view: 'pdf', materialsTab: 'resumos', summaryOpen: 'sum-1' }),
      'summary',
    );
    assert.equal(
      detectSidebarAutoMode({ ...baseInput(), view: 'web', webSummaryId: 'sum-1' }),
      'summary',
    );

    // Questões no app (tela dedicada, biblioteca geral e aba do assunto)
    assert.equal(detectSidebarAutoMode({ ...baseInput(), view: 'questoes' }), 'questions');
    assert.equal(
      detectSidebarAutoMode({ ...baseInput(), view: 'edital', courseTab: 'biblioteca', libraryTab: 'questoes' }),
      'questions',
    );
    assert.equal(
      detectSidebarAutoMode({
        ...baseInput(),
        view: 'edital',
        courseTab: 'materias',
        topicId: 'top-1',
        topicTab: 'questoes',
      }),
      'questions',
    );
    assert.equal(
      detectSidebarAutoMode({
        ...baseInput(),
        view: 'edital',
        courseTab: 'materias',
        topicId: 'top-sem-questoes',
        topicTab: 'questoes',
      }),
      null,
    );

    // Questões no navegador do app
    assert.equal(
      detectSidebarAutoMode({
        ...baseInput(),
        view: 'web',
        activeWebTab: { current: 'https://www.tecconcursos.com.br/questoes/cadernos/1', title: 'Tec Concursos' },
      }),
      'web-questions',
    );
    assert.equal(
      detectSidebarAutoMode({
        ...baseInput(),
        view: 'web',
        activeWebTab: { current: 'https://www.google.com/search?q=edital', title: 'Google' },
      }),
      null,
    );
  });

  it('preserva preferência do usuário, permite reabrir manualmente no modo foco e restaura ao sair', () => {
    // Usuário prefere barra aberta normalmente
    assert.equal(
      resolveEffectiveSidebarCollapsed({
        sidebarCollapsed: false,
        sidebarAutoMode: null,
        sidebarAutoOverride: null,
      }),
      false,
    );

    // Entra em PDF -> fecha automaticamente
    assert.equal(
      resolveEffectiveSidebarCollapsed({
        sidebarCollapsed: false,
        sidebarAutoMode: 'pdf',
        sidebarAutoOverride: null,
      }),
      true,
    );

    // Usuário reabre manualmente enquanto está no PDF -> fica aberta só nesse modo
    assert.equal(
      resolveEffectiveSidebarCollapsed({
        sidebarCollapsed: false,
        sidebarAutoMode: 'pdf',
        sidebarAutoOverride: { mode: 'pdf', collapsed: false },
      }),
      false,
    );

    // Muda para outro modo foco ou sai para Início -> override anterior não interfere
    assert.equal(
      resolveEffectiveSidebarCollapsed({
        sidebarCollapsed: false,
        sidebarAutoMode: 'summary',
        sidebarAutoOverride: { mode: 'pdf', collapsed: false },
      }),
      true,
    );
    assert.equal(
      resolveEffectiveSidebarCollapsed({
        sidebarCollapsed: false,
        sidebarAutoMode: null,
        sidebarAutoOverride: null,
      }),
      false,
    );
  });
});

