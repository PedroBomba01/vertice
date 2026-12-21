import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { RichUndoStack } from '../src/lib/richUndo';

describe('RichUndoStack (Ctrl+Z / Ctrl+Y no editor de flashcards)', () => {
  it('desfaz criação de múltiplos Clozes voltando exatamente ao texto original sem deixar {{cN::}} vazios', () => {
    const stack = new RichUndoStack();
    const original =
      'Abrange todos aqueles que têm <b>vínculo</b> com a administração pública, seja de maneira <i>transitória</i> ou <i>permanente</i>, seja com ou sem remuneração.';
    stack.reset(original, null);

    // Cloze 1 em "transitória"
    stack.flushBeforeEdit(original, { start: 85, end: 96 });
    const afterCloze1 =
      'Abrange todos aqueles que têm <b>vínculo</b> com a administração pública, seja de maneira {{c1::<i>transitória</i>}} ou <i>permanente</i>, seja com ou sem remuneração.';
    stack.commit(afterCloze1, { start: 104, end: 104 });

    // Cloze 2 em "permanente"
    stack.flushBeforeEdit(afterCloze1, { start: 108, end: 118 });
    const afterCloze2 =
      'Abrange todos aqueles que têm <b>vínculo</b> com a administração pública, seja de maneira {{c1::<i>transitória</i>}} ou {{c2::<i>permanente</i>}}, seja com ou sem remuneração.';
    stack.commit(afterCloze2, { start: 126, end: 126 });

    // Ctrl+Z #1: desfaz o Cloze 2 completamente (zero "{{c2::}}")
    const undo1 = stack.undo(afterCloze2);
    assert.ok(undo1);
    assert.equal(undo1.html, afterCloze1);
    assert.equal(undo1.html.includes('{{c2::'), false);
    assert.deepEqual(undo1.sel, { start: 108, end: 118 });

    // Ctrl+Z #2: desfaz o Cloze 1 completamente (zero "{{c1::}}")
    const undo2 = stack.undo(undo1.html);
    assert.ok(undo2);
    assert.equal(undo2.html, original);
    assert.equal(undo2.html.includes('{{c1::'), false);
    assert.deepEqual(undo2.sel, { start: 85, end: 96 });

    // Mais um Ctrl+Z não faz nada além da raiz
    assert.equal(stack.undo(undo2.html), null);

    // Ctrl+Y / Ctrl+Shift+Z refaz ambos os Clozes na ordem exata
    const redo1 = stack.redo();
    assert.equal(redo1?.html, afterCloze1);
    const redo2 = stack.redo();
    assert.equal(redo2?.html, afterCloze2);
    assert.equal(stack.redo(), null);
  });

  it('agrupa rajadas curtas de digitação e cria nova etapa após pausa ou comando atômico', () => {
    const stack = new RichUndoStack({ burstMs: 500 });
    stack.reset('', null);

    stack.recordTyping('A', { start: 1, end: 1 }, 1000);
    stack.recordTyping('Ab', { start: 2, end: 2 }, 1100);
    stack.recordTyping('Abc', { start: 3, end: 3 }, 1200);
    assert.equal(stack.size(), 2); // '' + 'Abc'

    // Pausa maior que burstMs gera novo passo
    stack.recordTyping('Abc def', { start: 7, end: 7 }, 2000);
    assert.equal(stack.size(), 3);

    // Quebra de linha / recorte força nova etapa mesmo dentro da janela
    stack.recordTyping('Abc def<br>', { start: 7, end: 7 }, 2050, true);
    assert.equal(stack.size(), 4);

    assert.equal(stack.undo()?.html, 'Abc def');
    assert.equal(stack.undo()?.html, 'Abc');
    assert.equal(stack.undo()?.html, '');
  });

  it('limpa histórico de refazer ao realizar uma nova edição após Ctrl+Z', () => {
    const stack = new RichUndoStack();
    stack.reset('base', null);
    stack.commit('{{c1::base}}', null);
    stack.commit('{{c1::base}} extra', null);

    const back = stack.undo();
    assert.equal(back?.html, '{{c1::base}}');
    assert.equal(stack.canRedo(), true);

    stack.commit('{{c1::base}} novo', null);
    assert.equal(stack.canRedo(), false);
    assert.equal(stack.redo(), null);
    assert.equal(stack.undo()?.html, '{{c1::base}}');
  });

  it('respeita o limite máximo de entradas mantendo os estados mais recentes', () => {
    const stack = new RichUndoStack({ maxEntries: 10 });
    stack.reset('s0', null);
    for (let i = 1; i <= 15; i++) {
      stack.commit(`s${i}`, null);
    }
    assert.equal(stack.size(), 10);
    assert.equal(stack.current()?.html, 's15');
    for (let i = 14; i >= 6; i--) {
      assert.equal(stack.undo()?.html, `s${i}`);
    }
    assert.equal(stack.undo(), null);
  });

  it('captura alterações não comitadas do DOM antes de desfazer', () => {
    const stack = new RichUndoStack();
    stack.reset('texto inicial', null);
    // Simula alteração direta sem onInput prévio
    const snap = stack.undo('texto modificado fora do ciclo', { start: 5, end: 5 });
    assert.equal(snap?.html, 'texto inicial');
    assert.equal(stack.redo()?.html, 'texto modificado fora do ciclo');
  });
});
