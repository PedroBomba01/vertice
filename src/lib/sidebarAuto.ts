import type { LibraryTab, TopicTab } from './store';
import type { View } from './types';

export type SidebarAutoMode = 'review' | 'pdf' | 'summary' | 'questions' | 'web-questions';

export type SidebarAutoOverride = {
  mode: SidebarAutoMode;
  collapsed: boolean;
} | null;

export interface SidebarAutoInput {
  view: View;
  materialsTab: 'arquivos' | 'resumos' | 'lixeira';
  pdfOpen: string | null;
  summaryOpen: string | null;
  pdfs: { id: string }[];
  summaries: { id: string }[];
  courseTab: 'materias' | 'biblioteca';
  libraryTab: LibraryTab;
  subjectId: string | null;
  topicId: string | null;
  topicTab: TopicTab;
  questions: { subjectId?: string; topicId?: string }[];
  flashcardReviewActive: boolean;
  webPdfId: string | null;
  webSummaryId: string | null;
  activeWebTab: { current?: string; title?: string } | null;
}

const QUESTION_PLATFORM_HOSTS = [
  'tecconcursos.com.br',
  'qconcursos.com',
  'qconcursos.com.br',
  'questoes.grancursosonline.com.br',
  'questoes.estrategiaconcursos.com.br',
  'questoes.alfaconcursos.com.br',
  'questoesdeconcursos.com.br',
  'qgconcursos.com',
  'qgconcursos.com.br',
  'estuda.com',
  'superproweb.com.br',
  'projetoquestoes.com.br',
  'concursosequestoes.com.br',
  'bancaquestoes.com.br',
];

const NON_QUESTION_HOSTS = [
  'google.com',
  'google.com.br',
  'bing.com',
  'duckduckgo.com',
  'yahoo.com',
  'youtube.com',
  'youtu.be',
  'chatgpt.com',
  'claude.ai',
  'gemini.google.com',
  'perplexity.ai',
  'wikipedia.org',
  'planalto.gov.br',
];

function hostMatchesDomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

export function isQuestionSiteUrl(rawUrl?: string | null, title?: string | null): boolean {
  const cleanUrl = (rawUrl || '').trim();
  if (!cleanUrl || cleanUrl === 'vertice:new' || cleanUrl === 'about:blank') return false;

  let parsed: URL;
  try {
    parsed = new URL(cleanUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;

  const hostname = parsed.hostname.toLowerCase();
  if (!hostname) return false;

  if (QUESTION_PLATFORM_HOSTS.some((domain) => hostMatchesDomain(hostname, domain))) {
    return true;
  }

  if (NON_QUESTION_HOSTS.some((domain) => hostMatchesDomain(hostname, domain))) {
    return false;
  }

  if (hostname.startsWith('questoes.') || hostname.startsWith('simulados.')) {
    return true;
  }

  const route = `${parsed.pathname}${parsed.hash}`.toLowerCase();
  if (
    /(?:^|\/)(?:questoes|questao|cadernos?|simulados?|resolver-questoes|bateria-de-questoes)(?:\/|$)/.test(route)
  ) {
    return true;
  }

  const normalizedTitle = (title || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

  if (
    /\b(?:tecconcursos|tec concursos|qconcursos|gran questoes|estrategia questoes|caderno de questoes)\b/.test(
      normalizedTitle,
    )
  ) {
    return true;
  }

  return false;
}

export function detectSidebarAutoMode(input: SidebarAutoInput): SidebarAutoMode | null {
  const inFlashcardsScope =
    input.view === 'flashcards' ||
    (input.view === 'edital' &&
      ((input.courseTab === 'biblioteca' && input.libraryTab === 'flashcards') ||
        (input.courseTab === 'materias' && Boolean(input.topicId) && input.topicTab === 'flashcards')));

  if (input.flashcardReviewActive && inFlashcardsScope) {
    return 'review';
  }

  if (input.view === 'pdf') {
    if (
      input.materialsTab === 'arquivos' &&
      input.pdfOpen &&
      input.pdfs.some((p) => p.id === input.pdfOpen)
    ) {
      return 'pdf';
    }
    if (
      input.materialsTab === 'resumos' &&
      input.summaryOpen &&
      input.summaries.some((s) => s.id === input.summaryOpen)
    ) {
      return 'summary';
    }
  }

  if (input.view === 'web') {
    if (input.webPdfId && input.pdfs.some((p) => p.id === input.webPdfId)) {
      return 'pdf';
    }
    if (input.webSummaryId && input.summaries.some((s) => s.id === input.webSummaryId)) {
      return 'summary';
    }
    if (input.activeWebTab && isQuestionSiteUrl(input.activeWebTab.current, input.activeWebTab.title)) {
      return 'web-questions';
    }
  }

  if (input.view === 'questoes' && input.questions.length > 0) {
    return 'questions';
  }

  if (
    (input.view === 'edital' || input.view === 'biblioteca') &&
    (input.view === 'biblioteca' || input.courseTab === 'biblioteca') &&
    input.libraryTab === 'questoes' &&
    input.questions.length > 0
  ) {
    return 'questions';
  }

  if (
    input.view === 'edital' &&
    input.courseTab === 'materias' &&
    Boolean(input.topicId) &&
    input.topicTab === 'questoes' &&
    input.questions.some((q) => q.subjectId === input.subjectId && q.topicId === input.topicId)
  ) {
    return 'questions';
  }

  return null;
}

export function resolveEffectiveSidebarCollapsed(state: {
  sidebarCollapsed: boolean;
  sidebarAutoMode: SidebarAutoMode | null;
  sidebarAutoOverride: SidebarAutoOverride;
}): boolean {
  if (state.sidebarAutoMode !== null) {
    if (state.sidebarAutoOverride && state.sidebarAutoOverride.mode === state.sidebarAutoMode) {
      return state.sidebarAutoOverride.collapsed;
    }
    return true;
  }
  return state.sidebarCollapsed;
}
