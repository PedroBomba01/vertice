import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  fmtMinutes,
  googleSearchUrl,
  parseEdital,
  parseJsonFromAiResponse,
  subjectPctColor,
  todayStudyColor,
  weekStudyColor,
} from '../src/lib/util';

describe('parseEdital', () => {
  it('agrupa matérias com # e calcula níveis de numeração', () => {
    const raw = [
      '# Direito Administrativo',
      '1. Administração Pública',
      '1.1. Administração Direta e Indireta',
      '1.1.1. Autarquias e Fundações',
      '2. Poderes Administrativos',
      '',
      '# Língua Portuguesa',
      '- Interpretação de texto',
      'a) Pontuação',
    ].join('\n');

    const blocks = parseEdital(raw);
    assert.equal(blocks.length, 2);
    assert.equal(blocks[0].subject, 'Direito Administrativo');
    assert.deepEqual(blocks[0].topics, [
      { title: 'Administração Pública', level: 0 },
      { title: 'Administração Direta e Indireta', level: 1 },
      { title: 'Autarquias e Fundações', level: 2 },
      { title: 'Poderes Administrativos', level: 0 },
    ]);
    assert.equal(blocks[1].subject, 'Língua Portuguesa');
    assert.deepEqual(blocks[1].topics, [
      { title: 'Interpretação de texto', level: 1 },
      { title: 'Pontuação', level: 1 },
    ]);
  });

  it('divide itens numerados colados na mesma linha', () => {
    const raw = '1 Princípios constitucionais. 2 Direitos e garantias fundamentais; 3 Organização do Estado.';
    const blocks = parseEdital(raw);
    assert.equal(blocks.length, 1);
    assert.equal(blocks[0].subject, undefined);
    assert.equal(blocks[0].topics.length, 3);
    assert.equal(blocks[0].topics[0].title, 'Princípios constitucionais');
    assert.equal(blocks[0].topics[1].title, 'Direitos e garantias fundamentais');
    assert.equal(blocks[0].topics[2].title, 'Organização do Estado');
  });
});

describe('utilitários de tempo, cores e busca', () => {
  it('formata minutos em horas e minutos', () => {
    assert.equal(fmtMinutes(0), '0 min');
    assert.equal(fmtMinutes(45), '45 min');
    assert.equal(fmtMinutes(60), '1h');
    assert.equal(fmtMinutes(125), '2h 05');
  });

  it('aplica faixas semânticas de estudo diário, semanal e progresso', () => {
    assert.equal(todayStudyColor(30), 'var(--red)');
    assert.equal(todayStudyColor(90), 'var(--fire)');
    assert.equal(todayStudyColor(150), 'var(--amber)');
    assert.equal(todayStudyColor(180), 'var(--go)');

    assert.equal(weekStudyColor(300), 'var(--red)');
    assert.equal(weekStudyColor(600), 'var(--fire)');
    assert.equal(weekStudyColor(1200), 'var(--amber)');
    assert.equal(weekStudyColor(1500), 'var(--go)');

    assert.equal(subjectPctColor(20), 'var(--red)');
    assert.equal(subjectPctColor(50), 'var(--fire)');
    assert.equal(subjectPctColor(74), 'var(--amber)');
    assert.equal(subjectPctColor(75), 'var(--go)');
  });

  it('monta URL de pesquisa no Google com encode correto', () => {
    assert.equal(
      googleSearchUrl('  art. 37 CF/88  '),
      'https://www.google.com/search?q=art.%2037%20CF%2F88',
    );
  });

  it('extrai JSON limpo de respostas com bloco de código Markdown', () => {
    const res = parseJsonFromAiResponse('Aqui está:\n```json\n{"ok":true,"n":3}\n```');
    assert.deepEqual(res, { ok: true, n: 3 });
  });
});
