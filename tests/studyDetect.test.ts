import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectStudyContextFromWebSignals,
  resolveFlashcardStudyContext,
  resolvePdfStudyContext,
  resolveQuestionStudyContext,
  resolveSummaryStudyContext,
} from '../src/lib/studyDetect';
import type { Flashcard, PdfDoc, StudyQuestion, Subject, Summary } from '../src/lib/types';

const SUBJECTS: Subject[] = [
  {
    id: 'port',
    name: 'Língua Portuguesa',
    ink: 'verde',
    weight: 1,
    topics: [
      { id: 't-crase', title: '1. Emprego do sinal indicativo de crase', level: 0, done: false, notes: '' },
      { id: 't-conc', title: '2. Concordância Verbal e Nominal', level: 0, done: false, notes: '' },
    ],
  },
  {
    id: 'dadm',
    name: 'Direito Administrativo',
    ink: 'azul',
    weight: 1,
    topics: [
      { id: 't-atos', title: 'Atos Administrativos', level: 0, done: false, notes: '' },
      { id: 't-lic', title: 'Licitações e Contratos (Lei 14.133)', level: 0, done: false, notes: '' },
    ],
  },
  {
    id: 'dconst',
    name: 'Direito Constitucional',
    ink: 'laranja',
    weight: 1,
    topics: [
      { id: 't-df', title: 'Direitos e Garantias Fundamentais', level: 0, done: false, notes: '' },
    ],
  },
  {
    id: 'dpen',
    name: 'Direito Penal',
    ink: 'vermelho',
    weight: 1,
    topics: [{ id: 't-crimes', title: 'Crimes contra a Pessoa', level: 0, done: false, notes: '' }],
  },
  {
    id: 'dpm',
    name: 'Direito Penal Militar',
    ink: 'rosa',
    weight: 1,
    topics: [{ id: 't-desercao', title: 'Deserção e Insubmissão', level: 0, done: false, notes: '' }],
  },
  {
    id: 'aph',
    name: 'Atendimento Pré-Hospitalar (APH)',
    ink: 'menta',
    weight: 1,
    topics: [{ id: 't-hem', title: 'Controle de Hemorragias e Choque', level: 0, done: false, notes: '' }],
  },
  {
    id: 'rlm',
    name: 'Matemática e Raciocínio Lógico',
    ink: 'lilas',
    weight: 1,
    topics: [{ id: 't-prop', title: 'Equivalências Lógicas', level: 0, done: false, notes: '' }],
  },
  {
    id: 'fis',
    name: 'Física',
    ink: 'amarelo',
    weight: 1,
    topics: [{ id: 't-termo', title: 'Termodinâmica e Calorimetria', level: 0, done: false, notes: '' }],
  },
];

describe('detecção automática blindada de matéria (Flashcards, Resumos, PDFs e Navegador)', () => {
  it('identifica matéria no navegador via sinais explícitos, siglas entre parênteses, compostas e Planalto', () => {
    assert.equal(
      detectStudyContextFromWebSignals({
        title: 'Questão #12345 - TecConcursos',
        explicitSubject: ['Direito Penal Militar'],
        breadcrumbs: ['Estudo > Cadernos > Direito Penal Militar > Deserção'],
      }, SUBJECTS).subjectId,
      'dpm',
    );

    // Sigla entre parênteses no nome da matéria ("Atendimento Pré-Hospitalar (APH)") não impede match sem "(APH)"
    assert.equal(
      detectStudyContextFromWebSignals({
        title: 'Aula 04 - Atendimento Pré-Hospitalar - Hemorragias',
      }, SUBJECTS).subjectId,
      'aph',
    );
    assert.equal(
      detectStudyContextFromWebSignals({
        title: 'Simulado de APH para Bombeiros',
      }, SUBJECTS).subjectId,
      'aph',
    );

    // Matéria composta ("Matemática e Raciocínio Lógico") casa com "Raciocínio Lógico"
    assert.equal(
      detectStudyContextFromWebSignals({
        title: 'Caderno de Raciocínio Lógico - Banca FGV',
      }, SUBJECTS).subjectId,
      'rlm',
    );

    // URL do Planalto (Constituição Federal -> Direito Constitucional; Lei 14.133 -> Direito Administrativo)
    assert.equal(
      detectStudyContextFromWebSignals({
        title: 'Constituição',
        url: 'https://www.planalto.gov.br/ccivil_03/constituicao/constituicao.htm',
      }, SUBJECTS).subjectId,
      'dconst',
    );
    assert.equal(
      detectStudyContextFromWebSignals({
        title: 'L14133',
        url: 'https://www.planalto.gov.br/ccivil_03/_ato2019-2022/2021/lei/l14133.htm',
      }, SUBJECTS).subjectId,
      'dadm',
    );
  });

  it('identifica matéria em Flashcards por vínculo, tags hierárquicas, cabeçalho ou deck de fallback', () => {
    const baseCard: Flashcard = {
      id: 'fc1',
      kind: 'cloze',
      front: 'A {{c1::autoexecutoriedade}} dispensa ordem judicial.',
      back: '',
      state: 'new',
      dueAt: 0,
      stability: 0,
      difficulty: 0,
      elapsedDays: 0,
      scheduledDays: 0,
      reps: 0,
      lapses: 0,
      createdAt: 0,
      updatedAt: 0,
    };

    // Card com subjectId obsoleto/removido faz fallback pelas tags Anki
    const fromTags = resolveFlashcardStudyContext(
      { ...baseCard, subjectId: 'deletada', tags: ['CONCURSOS::Direito Administrativo::Atos Administrativos'] },
      SUBJECTS,
    );
    assert.equal(fromTags.subjectId, 'dadm');
    assert.equal(fromTags.topicId, 't-atos');

    // Card sem vínculo e sem tag faz fallback pelo cabeçalho
    const fromHeader = resolveFlashcardStudyContext(
      { ...baseCard, header: 'Física · Termodinâmica' },
      SUBJECTS,
    );
    assert.equal(fromHeader.subjectId, 'fis');

    // Card genérico dentro de um baralho usa o fallback do baralho
    const fromDeck = resolveFlashcardStudyContext(baseCard, SUBJECTS, 'port');
    assert.equal(fromDeck.subjectId, 'port');
  });

  it('identifica matéria em Resumos por vínculo, topicIds, título, cabeçalhos Markdown e texto inicial', () => {
    const baseSummary: Summary = {
      id: 'sum1',
      title: 'Aula 02 - Revisão Geral',
      topicIds: [],
      source: 'claude',
      content: '',
      status: 'a-conferir',
      createdAt: 0,
      updatedAt: 0,
    };

    // Fallback por topicIds quando subjectId foi perdido
    assert.equal(
      resolveSummaryStudyContext({ ...baseSummary, subjectId: 'inexistente', topicIds: ['t-df'] }, SUBJECTS).subjectId,
      'dconst',
    );

    // Sem vínculo nem nome no título: identifica pelos cabeçalhos Markdown / linha "Matéria:"
    assert.equal(
      resolveSummaryStudyContext(
        {
          ...baseSummary,
          content: '# Resumo da Aula\nMatéria: Língua Portuguesa\n## Concordância Verbal e Nominal\nRegras essenciais...',
        },
        SUBJECTS,
      ).subjectId,
      'port',
    );
  });

  it('identifica matéria em PDFs por trecho da página atual, pasta do arquivo, metadados e texto da capa', () => {
    const basePdf: PdfDoc = {
      id: 'pdf1',
      path: 'C:\\Estudos\\Direito Constitucional\\aula-03.pdf',
      name: 'aula-03',
      pages: 100,
      lastPage: 1,
      openedAt: 0,
      addedAt: 0,
    };

    // Pasta do arquivo identifica mesmo com nome genérico "aula-03"
    assert.equal(resolvePdfStudyContext(basePdf, SUBJECTS).subjectId, 'dconst');

    // Trecho vinculado por página vence sobre a pasta/matéria geral
    const withExcerpts: PdfDoc = {
      ...basePdf,
      excerpts: [
        { id: 'e1', subjectId: 'fis', topicId: 't-termo', startPage: 20, endPage: 45 },
      ],
    };
    assert.equal(resolvePdfStudyContext(withExcerpts, SUBJECTS, { page: 30 }).subjectId, 'fis');
    assert.equal(resolvePdfStudyContext(withExcerpts, SUBJECTS, { page: 30 }).topicId, 't-termo');

    // Sem vínculo e caminho genérico: identifica pelos metadados / texto extraído do pdfjs
    const genericPdf: PdfDoc = {
      ...basePdf,
      path: 'C:\\Users\\Pedro\\Downloads\\material_01.pdf',
      name: 'material_01',
    };
    assert.equal(
      resolvePdfStudyContext(genericPdf, SUBJECTS, {
        metaSubject: 'Atendimento Pré-Hospitalar',
      }).subjectId,
      'aph',
    );
    assert.equal(
      resolvePdfStudyContext(genericPdf, SUBJECTS, {
        textHeadings: ['CURSO COMPLETO DE FÍSICA', 'Termodinâmica e Calorimetria'],
      }).subjectId,
      'fis',
    );
  });

  it('identifica matéria em Questões por vínculo, customSubject ou enunciado', () => {
    const q: StudyQuestion = {
      id: 'q1',
      banca: 'fgv',
      format: 'mc5',
      difficulty: 'media',
      aiSource: 'gemini',
      customSubject: 'Direito Penal Militar',
      stem: 'Acerca da deserção...',
      options: [],
      correctOptionId: 'A',
      generalExplanation: '',
      attempts: [],
      createdAt: 0,
    };
    assert.equal(resolveQuestionStudyContext(q, SUBJECTS).subjectId, 'dpm');
  });
});
