import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  KEYBINDING_DEFS,
  eventMatchesBinding,
  findKeybindingConflicts,
  formatBinding,
  getBindingForAction,
  getBindingLabel,
  getWebForwardKeybindings,
  keyboardEventToBinding,
  matchesKeybinding,
  normalizeBinding,
  normalizeKeyToken,
  parseBinding,
  resolveKeybindings,
  sanitizeKeybindingsMap,
  scopesCanConflict,
} from '../src/lib/keybindings';

describe('keybindings (normalização, captura, conflitos e despacho)', () => {
  it('normaliza tokens e combinações mantendo ordem canônica de modificadores', () => {
    assert.equal(normalizeKeyToken(' '), 'Space');
    assert.equal(normalizeKeyToken('esc'), 'Escape');
    assert.equal(normalizeKeyToken('k'), 'K');
    assert.equal(normalizeKeyToken('Control'), null);
    assert.equal(normalizeKeyToken('AltGraph'), null);
    assert.equal(normalizeKeyToken('=', 'Equal'), '+');
    assert.equal(normalizeKeyToken('_', 'Minus'), '-');
    assert.equal(normalizeKeyToken(']', 'Backslash'), ']');
    assert.equal(normalizeKeyToken('\\', 'Backslash'), '\\');
    assert.equal(normalizeKeyToken('&', 'Digit7'), '7');

    assert.equal(normalizeBinding('shift+alt+ctrl+k'), 'Ctrl+Alt+Shift+K');
    assert.equal(normalizeBinding('cmd+m'), 'Ctrl+M');
    assert.equal(normalizeBinding('option+spacebar'), 'Alt+Space');
    assert.equal(normalizeBinding('Ctrl++'), 'Ctrl++');
    assert.equal(normalizeBinding('Ctrl+-'), 'Ctrl+-');
    assert.equal(normalizeBinding('Ctrl+\\'), 'Ctrl+\\');
    assert.equal(normalizeBinding('Ctrl+,'), 'Ctrl+,');
    assert.equal(normalizeBinding(''), null);
    assert.equal(normalizeBinding(null), null);

    assert.deepEqual(parseBinding('Shift+Ctrl+7'), {
      ctrl: true,
      alt: false,
      shift: true,
      key: '7',
    });
    assert.deepEqual(parseBinding('Ctrl++'), {
      ctrl: true,
      alt: false,
      shift: false,
      key: '+',
    });
  });

  it('converte KeyboardEvent em combo e ignora AltGraph e modificadores isolados', () => {
    assert.equal(
      keyboardEventToBinding({ key: 'k', ctrlKey: true }),
      'Ctrl+K',
    );
    assert.equal(
      keyboardEventToBinding({ key: 'm', metaKey: true, shiftKey: true }),
      'Ctrl+Shift+M',
    );
    assert.equal(
      keyboardEventToBinding({ key: '&', code: 'Digit7', ctrlKey: true, shiftKey: true }),
      'Ctrl+Shift+7',
    );
    assert.equal(
      keyboardEventToBinding({ key: 'Control', ctrlKey: true }),
      null,
    );
    assert.equal(
      keyboardEventToBinding({ key: 'AltGraph', ctrlKey: true, altKey: true }),
      null,
    );
    assert.equal(
      keyboardEventToBinding({ key: 'Dead', code: 'BracketLeft' }),
      null,
    );
    assert.equal(
      keyboardEventToBinding({ key: 'Process', code: 'KeyA' }),
      null,
    );
    assert.equal(
      keyboardEventToBinding({
        key: '@',
        code: 'Digit2',
        ctrlKey: true,
        altKey: true,
        getModifierState: (m) => m === 'AltGraph',
      }),
      null,
    );
  });

  it('casa eventos corretamente, aceita Shift+= para Ctrl++ e bloqueia AltGr acidental', () => {
    assert.equal(
      eventMatchesBinding({ key: 'k', ctrlKey: true }, 'Ctrl+K'),
      true,
    );
    assert.equal(
      eventMatchesBinding({ key: 'k', ctrlKey: true, shiftKey: true }, 'Ctrl+K'),
      false,
    );
    assert.equal(
      eventMatchesBinding({ key: '+', code: 'Equal', ctrlKey: true, shiftKey: true }, 'Ctrl++'),
      true,
    );
    assert.equal(
      eventMatchesBinding({ key: '-', code: 'Minus', ctrlKey: true }, 'Ctrl+-'),
      true,
    );
    // AltGr (Ctrl+Alt no teclado ABNT2) não deve disparar atalhos sem Alt explícito
    assert.equal(
      eventMatchesBinding({ key: '1', code: 'Digit1', ctrlKey: true, altKey: true }, 'Ctrl+1'),
      false,
    );
    // Quando o usuário pede Alt explicitamente, Ctrl+Alt funciona
    assert.equal(
      eventMatchesBinding({ key: '1', code: 'Digit1', ctrlKey: true, altKey: true }, 'Ctrl+Alt+1'),
      true,
    );
  });

  it('resolve padrões, overrides, desativação individual e formatação por plataforma', () => {
    const defaults = resolveKeybindings();
    assert.equal(defaults['global:search'], 'Ctrl+K');
    assert.equal(defaults['action:new-flashcard'], null);

    const custom = resolveKeybindings({
      'global:search': 'alt+f',
      'nav:noticias': null,
      'action:new-flashcard': 'Ctrl+Alt+N',
    });
    assert.equal(custom['global:search'], 'Alt+F');
    assert.equal(custom['nav:noticias'], null);
    assert.equal(custom['action:new-flashcard'], 'Ctrl+Alt+N');

    assert.equal(getBindingForAction('nav:noticias', { 'nav:noticias': null }), null);
    assert.equal(getBindingLabel('nav:noticias', { 'nav:noticias': null }, 'Win32'), '');
    assert.equal(formatBinding('Ctrl+Shift+T', 'Win32'), 'Ctrl+Shift+T');
    assert.equal(formatBinding('Ctrl+Shift+T', 'MacIntel'), '⌘⇧T');
    assert.equal(formatBinding('Space', 'Win32'), 'Espaço');
  });

  it('detecta conflitos respeitando escopos compatíveis e incompatíveis', () => {
    assert.equal(scopesCanConflict('global', 'pdf'), true);
    assert.equal(scopesCanConflict('web', 'pdf'), true);
    assert.equal(scopesCanConflict('web', 'summary'), true);
    assert.equal(scopesCanConflict('fc_review', 'pdf'), false);
    assert.equal(scopesCanConflict('fc_review', 'fc_editor'), false);

    // Atribuir Ctrl+K para outra ação global conflita com Busca global
    const globalConflicts = findKeybindingConflicts('action:new-flashcard', 'Ctrl+K');
    assert.ok(globalConflicts.some((d) => d.id === 'global:search'));

    // Atribuir Ctrl+F no navegador conflita com Buscar texto no PDF (split lado a lado)
    const splitConflicts = findKeybindingConflicts('web:back', 'Ctrl+F');
    assert.ok(splitConflicts.some((d) => d.id === 'pdf:search'));

    // Reusar Ctrl++ (zoom do PDF) na revisão de flashcards NÃO conflita
    const isolatedConflicts = findKeybindingConflicts('fc-rev:zoom-in', 'Ctrl++');
    assert.equal(isolatedConflicts.length, 0);
  });

  it('respeita atalhos secundários implícitos apenas quando não customizados nem reivindicados', () => {
    // Padrão sem overrides: Space e Enter disparam fc-rev:reveal
    assert.equal(matchesKeybinding('fc-rev:reveal', { key: ' ', code: 'Space' }), true);
    assert.equal(matchesKeybinding('fc-rev:reveal', { key: 'Enter', code: 'Enter' }), true);

    // Se o usuário customiza fc-rev:reveal, o Enter implícito deixa de valer
    assert.equal(
      matchesKeybinding('fc-rev:reveal', { key: 'Enter', code: 'Enter' }, { 'fc-rev:reveal': 'R' }),
      false,
    );

    // Se outra ação do mesmo escopo reivindica ArrowRight, fc-rev:skip perde ArrowRight implícito
    assert.equal(matchesKeybinding('fc-rev:skip', { key: 'ArrowRight' }), true);
    assert.equal(
      matchesKeybinding('fc-rev:skip', { key: 'ArrowRight' }, { 'fc-rev:suspend': 'ArrowRight' }),
      false,
    );

    // global:sidebar aceita Ctrl+\ e Ctrl+B implícito por padrão (mesmo com fc-ed:bold em Ctrl+B),
    // mas deixa de aceitar Ctrl+B se o usuário trocar global:sidebar ou atribuir Ctrl+B a outra ação
    assert.equal(matchesKeybinding('global:sidebar', { key: '\\', code: 'Backslash', ctrlKey: true }), true);
    assert.equal(matchesKeybinding('global:sidebar', { key: 'b', ctrlKey: true }), true);
    assert.equal(
      matchesKeybinding('global:sidebar', { key: 'b', ctrlKey: true }, { 'global:sidebar': 'Alt+S' }),
      false,
    );
    assert.equal(
      matchesKeybinding('global:sidebar', { key: 'b', ctrlKey: true }, { 'action:new-flashcard': 'Ctrl+B' }),
      false,
    );
  });

  it('gera encaminhamento para webview apenas para combos seguros com modificador ou F1–F12', () => {
    const list = getWebForwardKeybindings({
      'action:new-flashcard': 'Ctrl+Alt+N',
      'action:ask-ai': 'A', // sem modificador: nunca interceptado dentro de sites
      'nav:foco': 'F8',
    });

    const combos = new Set(list.map((x) => x.combo));
    assert.ok(combos.has('Ctrl+K'));
    assert.ok(combos.has('Ctrl+\\'));
    assert.ok(combos.has('Ctrl+Alt+N'));
    assert.ok(combos.has('F8'));
    // Ctrl+B implícito não é encaminhado dentro de sites por padrão para preservar negrito em editores web
    assert.equal(combos.has('Ctrl+B'), false);
    assert.equal(combos.has('A'), false);

    // Garante que cada definição possui ID único e não vazio
    const ids = new Set(KEYBINDING_DEFS.map((d) => d.id));
    assert.equal(ids.size, KEYBINDING_DEFS.length);
  });

  it('sanitiza mapa de atalhos removendo IDs inválidos, valores corrompidos e cópias do padrão', () => {
    const cleaned = sanitizeKeybindingsMap({
      'global:search': 'ctrl+k', // igual ao padrão -> deve sair
      'nav:noticias': 'alt+n', // válido e diferente do padrão -> normaliza
      'nav:edital': null, // desativação válida (padrão era Ctrl+2)
      'nav:foco': null, // já é null por padrão -> deve sair
      'acao:inexistente': 'Ctrl+Y', // ID desconhecido -> deve sair
      'web:back': 12345, // tipo inválido -> deve sair
      'web:forward': 'Ctrl+', // combo malformado sem tecla final -> deve sair
    });
    assert.deepEqual(cleaned, {
      'nav:noticias': 'Alt+N',
      'nav:edital': null,
    });
    assert.equal(normalizeBinding('Ctrl+'), null);
    assert.equal(sanitizeKeybindingsMap({ 'global:search': 'Ctrl+K' }), undefined);
    assert.equal(sanitizeKeybindingsMap(null), undefined);
  });
});
