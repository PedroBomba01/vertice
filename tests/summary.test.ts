import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectGabaritoTone,
  detectHiddenQuestionAnswers,
  hasMultipleChoiceAlternatives,
  parseMarkdownBlocks,
  matchFrontmatterToEdital,
  parseSummaryFrontmatter,
} from '../src/lib/summary';
import type { Subject } from '../src/lib/types';

describe('parseSummaryFrontmatter e vínculo com edital', () => {
  it('lê metadados YAML sem depender de campos legados', () => {
    const md = [
      '---',
      'titulo: "Atos Administrativos"',
      'materia: Direito Administrativo',
      'topicos:',
      '  - Conceito e Requisitos',
      '  - Atributos',
      'fonte: Claude 3.7',
      '---',
      '',
      '# Introdução',
      'Conteúdo principal.',
    ].join('\n');

    const parsed = parseSummaryFrontmatter(md);
    assert.equal(parsed.hasFrontmatter, true);
    assert.equal(parsed.title, 'Atos Administrativos');
    assert.equal(parsed.subjectName, 'Direito Administrativo');
    assert.deepEqual(parsed.topicNames, ['Conceito e Requisitos', 'Atributos']);
    assert.equal(parsed.source, 'claude');
    assert.equal(parsed.sourceLabel, 'Claude 3.7');
    assert.ok(parsed.body.startsWith('# Introdução'));
  });

  it('vincula matéria e tópicos ignorando acentos e numeração', () => {
    const subjects: Subject[] = [
      {
        id: 's1',
        name: 'Direito Administrativo',
        ink: 'laranja',
        topics: [
          { id: 't1', title: '1. Conceito e requisitos', level: 0, done: false, notes: '' },
          { id: 't2', title: '2. Atributos do ato', level: 0, done: false, notes: '' },
        ],
      },
    ];
    const match = matchFrontmatterToEdital(
      { subjectName: 'direito administrativo', topicNames: ['Conceito e Requisitos', 'Atributos', 'Inexistente'] },
      subjects,
    );
    assert.equal(match.subjectId, 's1');
    assert.deepEqual(match.topicIds, ['t1', 't2']);
    assert.deepEqual(match.unmatchedTopics, ['Inexistente']);
  });
});

describe('detectGabaritoTone e questões ocultas nos Resumos', () => {
  it('classifica gabaritos Errados em vermelho e Certos em verde', () => {
    assert.equal(detectGabaritoTone('**E.** É desconcentração.'), 'wrong');
    assert.equal(detectGabaritoTone('**Errado.** Não possui personalidade jurídica.'), 'wrong');
    assert.equal(detectGabaritoTone('Gabarito: Incorreto — fere o art. 37.'), 'wrong');
    assert.equal(detectGabaritoTone('Falso. Depende de lei específica.'), 'wrong');
    assert.equal(detectGabaritoTone('(F) Item incorreto.'), 'wrong');

    assert.equal(detectGabaritoTone('**C.** Centros de competência sem personalidade.'), 'correct');
    assert.equal(detectGabaritoTone('**Certo.** Conforme a doutrina majoritária.'), 'correct');
    assert.equal(detectGabaritoTone('Gabarito: Verdadeiro.'), 'correct');
  });

  it('não marca alternativa E de múltipla escolha como errado', () => {
    const stem = 'Assinale a correta:\na) Primeira\nb) Segunda\nc) Terceira\nd) Quarta\ne) Quinta';
    assert.equal(hasMultipleChoiceAlternatives(stem), true);
    assert.equal(detectGabaritoTone('E. Quinta alternativa está correta.', true), 'correct');
  });

  it('associa gabaritos de bloco final às questões numeradas', () => {
    const md = [
      '## Questões de fixação',
      '',
      '1. A criação de uma secretaria estadual é descentralização.',
      '2. Os órgãos públicos não possuem personalidade jurídica.',
      '',
      '### Gabarito',
      '',
      '1. **E.** É desconcentração.',
      '2. **C.** Correto, são centros de competência.',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    const detected = detectHiddenQuestionAnswers(blocks);
    const answers = Object.values(detected.listItemAnswers);
    assert.equal(answers.length, 2);
    assert.equal(detectGabaritoTone(answers[0]), 'wrong');
    assert.equal(detectGabaritoTone(answers[1]), 'correct');
    assert.ok(detected.hiddenBlockIds.size >= 1);
  });
});
