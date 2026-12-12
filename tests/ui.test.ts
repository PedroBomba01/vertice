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
  FLOATING_PANEL_SELECTOR,
  hasOpenBlockingOverlay,
  hasOpenBlockingPopup,
  hasOpenFlashcardDrawer,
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
});
