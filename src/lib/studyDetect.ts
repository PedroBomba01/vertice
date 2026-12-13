import type { Flashcard, PdfDoc, StudyQuestion, Subject, Summary } from './types';

export interface WebPageSignals {
  title?: string;
  url?: string;
  explicitSubject?: string[];
  explicitTopic?: string[];
  breadcrumbs?: string[];
  headings?: string[];
  bodyHead?: string;
}

const STOPWORDS = new Set([
  'de', 'da', 'do', 'das', 'dos', 'e', 'em', 'no', 'na', 'nos', 'nas',
  'a', 'o', 'as', 'os', 'ao', 'aos', 'para', 'por', 'com', 'sem', 'sobre',
]);

const PREFIX_FLUFF_RE =
  /^(?:(?:\d+[.\s-]*)+|(?:[ivxlcdm]+\s+))?(?:(?:modulo|bloco|unidade|parte|capitulo|cap)\s+\d*\s*(?:de\s+)?)?(?:(?:disciplina|materia)\s+)?(?:nocoes(?:\s+basicas)?\s+de|fundamentos\s+de|introducao\s+ao?|principios\s+de|elementos\s+de|topicos\s+de|conhecimentos\s+(?:gerais\s+)?de|curso\s+de|aula\s+\d*\s*(?:de)?)\s+/;

const GENERIC_PATH_SEGMENTS = new Set([
  'users', 'usuario', 'usuarios', 'user', 'home', 'desktop', 'area de trabalho',
  'downloads', 'download', 'documents', 'documentos', 'onedrive', 'dropbox',
  'google drive', 'drive', 'appdata', 'roaming', 'local', 'temp', 'tmp',
  'estudos', 'estudo', 'concursos', 'concurso', 'pdf', 'pdfs', 'arquivos',
  'materiais', 'material', 'aulas', 'apostilas', 'resumos', 'c', 'd', 'e', 'f',
]);

export function normDetect(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\-/\\|•·>›»()[\]{}:;,.!?@#$%^&*+=~`'"]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function coreTokensOf(norm: string): string[] {
  return norm
    .split(' ')
    .filter((w) => w.length >= 2 && !STOPWORDS.has(w) && !/^\d+$/.test(w));
}

function stripParenthetical(raw: string): { base: string; parens: string[] } {
  const parens: string[] = [];
  const base = String(raw || '').replace(/\(([^()]{1,60})\)/g, (_m, inner: string) => {
    const cleaned = normDetect(inner);
    if (cleaned) parens.push(cleaned);
    return ' ';
  });
  return { base: base.replace(/\s+/g, ' ').trim(), parens };
}

interface AliasSet {
  strong: string[];
  weak: string[];
}

function buildAliases(strippedNorm: string, parens: string[]): AliasSet {
  const strong = new Set<string>();
  const weak = new Set<string>();

  for (let i = 0; i < parens.length; i++) {
    const p = parens[i];
    if (p.length >= 2) strong.add(p);
  }

  // Língua Portuguesa
  if (strippedNorm === 'lingua portuguesa' || strippedNorm === 'portugues' || strippedNorm.includes('portugues')) {
    strong.add('lingua portuguesa');
    strong.add('portugues');
    weak.add('gramatica');
    weak.add('interpretacao de texto');
    weak.add('interpretacao de textos');
  }

  // Raciocínio Lógico / RLM
  if (strippedNorm.includes('raciocinio logico') || strippedNorm === 'rlm') {
    strong.add('raciocinio logico');
    strong.add('raciocinio logico matematico');
    strong.add('rlm');
    weak.add('logica proposicional');
    weak.add('logica matematica');
  }

  // Matemática (sem confundir com RLM puro)
  if (strippedNorm === 'matematica' || strippedNorm.startsWith('matematica ')) {
    strong.add('matematica');
    strong.add('matematica basica');
    weak.add('algebra');
    weak.add('geometria');
    weak.add('trigonometria');
  }

  // Física
  if (strippedNorm === 'fisica' || strippedNorm.startsWith('fisica ')) {
    strong.add('fisica');
    weak.add('cinematica');
    weak.add('termodinamica');
    weak.add('termologia');
    weak.add('eletromagnetismo');
    weak.add('ondulatoria');
    weak.add('optica geometrica');
  }

  // Química
  if (strippedNorm === 'quimica' || strippedNorm.startsWith('quimica ')) {
    strong.add('quimica');
    strong.add('quimica geral');
    strong.add('quimica organica');
    strong.add('quimica inorganica');
    strong.add('fisico quimica');
    weak.add('estequiometria');
    weak.add('termoquimica');
    weak.add('eletroquimica');
  }

  // Biologia
  if (strippedNorm === 'biologia' || strippedNorm.startsWith('biologia ')) {
    strong.add('biologia');
    weak.add('citologia');
    weak.add('genetica');
    weak.add('ecologia');
    weak.add('fisiologia humana');
  }

  // Informática
  if (strippedNorm === 'informatica' || strippedNorm.includes('informatica') || strippedNorm === 'ti') {
    strong.add('informatica');
    strong.add('nocoes de informatica');
    strong.add('tecnologia da informacao');
    weak.add('seguranca da informacao');
    weak.add('redes de computadores');
    weak.add('sistema operacional');
  }

  // Atendimento Pré-Hospitalar (APH)
  if (
    strippedNorm.includes('atendimento pre hospitalar')
    || strippedNorm === 'aph'
    || strippedNorm.includes('primeiros socorros')
  ) {
    strong.add('atendimento pre hospitalar');
    strong.add('aph');
    strong.add('primeiros socorros');
    strong.add('socorrismo');
    weak.add('suporte basico de vida');
  }

  // Prevenção e Combate a Incêndio
  if (strippedNorm.includes('incendio') || strippedNorm.includes('teoria do fogo')) {
    strong.add('combate a incendio');
    strong.add('prevencao e combate a incendio');
    strong.add('prevencao contra incendio');
    strong.add('teoria do fogo');
    weak.add('extintores');
    weak.add('agentes extintores');
  }

  // Redação / Discursiva
  if (strippedNorm.includes('redac') || strippedNorm.includes('discursiv')) {
    strong.add('redacao');
    strong.add('discursiva');
    strong.add('producao textual');
    weak.add('texto dissertativo');
  }

  // Direitos (com diferenciação explícita entre penal, penal militar, processual penal, etc.)
  if (strippedNorm.includes('direito constitucional') || strippedNorm === 'constitucional') {
    strong.add('direito constitucional');
    strong.add('constitucional');
    strong.add('constituicao federal');
    strong.add('cf 88');
    strong.add('cf88');
    strong.add('dir constitucional');
  }
  if (strippedNorm.includes('direito administrativo') || strippedNorm === 'administrativo') {
    strong.add('direito administrativo');
    strong.add('administrativo');
    strong.add('dir administrativo');
    weak.add('atos administrativos');
    weak.add('lei 8112');
    weak.add('lei 14133');
    weak.add('improbidade administrativa');
  }
  if (strippedNorm.includes('processual penal militar') || strippedNorm.includes('processo penal militar')) {
    strong.add('direito processual penal militar');
    strong.add('processual penal militar');
    strong.add('processo penal militar');
    strong.add('cppm');
  } else if (strippedNorm.includes('processual penal') || strippedNorm.includes('processo penal')) {
    strong.add('direito processual penal');
    strong.add('processual penal');
    strong.add('processo penal');
    strong.add('codigo de processo penal');
    strong.add('cpp');
  } else if (strippedNorm.includes('penal militar')) {
    strong.add('direito penal militar');
    strong.add('penal militar');
    strong.add('codigo penal militar');
    strong.add('cpm');
  } else if (strippedNorm.includes('direito penal') || strippedNorm === 'penal') {
    strong.add('direito penal');
    strong.add('codigo penal');
    strong.add('dir penal');
  }

  if (strippedNorm.includes('processual civil') || strippedNorm.includes('processo civil')) {
    strong.add('direito processual civil');
    strong.add('processual civil');
    strong.add('processo civil');
    strong.add('cpc');
  } else if (strippedNorm.includes('direito civil') || strippedNorm === 'civil') {
    strong.add('direito civil');
    strong.add('codigo civil');
  }

  if (strippedNorm.includes('direito tributario') || strippedNorm === 'tributario') {
    strong.add('direito tributario');
    strong.add('tributario');
    strong.add('codigo tributario nacional');
    strong.add('ctn');
  }
  if (strippedNorm.includes('direito do trabalho') || strippedNorm.includes('direito trabalhista')) {
    strong.add('direito do trabalho');
    strong.add('direito trabalhista');
    strong.add('clt');
  }
  if (strippedNorm.includes('direito previdenciario') || strippedNorm === 'previdenciario') {
    strong.add('direito previdenciario');
    strong.add('previdenciario');
  }
  if (strippedNorm.includes('direitos humanos')) {
    strong.add('direitos humanos');
    strong.add('dudh');
  }

  // Idiomas & Humanas
  if (strippedNorm === 'lingua inglesa' || strippedNorm === 'ingles') {
    strong.add('lingua inglesa');
    strong.add('ingles');
  }
  if (strippedNorm === 'lingua espanhola' || strippedNorm === 'espanhol') {
    strong.add('lingua espanhola');
    strong.add('espanhol');
  }
  if (strippedNorm.includes('historia')) {
    strong.add('historia');
    if (strippedNorm.includes('brasil')) strong.add('historia do brasil');
  }
  if (strippedNorm.includes('geografia')) {
    strong.add('geografia');
    if (strippedNorm.includes('brasil')) strong.add('geografia do brasil');
  }
  if (strippedNorm.includes('atualidades') || strippedNorm.includes('conhecimentos gerais')) {
    strong.add('atualidades');
    strong.add('conhecimentos gerais');
  }
  if (strippedNorm.includes('cbmerj') || strippedNorm.includes('bombeiro') || strippedNorm.includes('coscip')) {
    if (strippedNorm.includes('cbmerj')) strong.add('cbmerj');
    if (strippedNorm.includes('coscip')) strong.add('coscip');
    if (strippedNorm.includes('legislacao')) {
      strong.add('legislacao cbmerj');
      strong.add('legislacao institucional');
    }
  }

  strong.delete(strippedNorm);
  weak.delete(strippedNorm);
  for (const s of strong) weak.delete(s);

  return {
    strong: Array.from(strong),
    weak: Array.from(weak),
  };
}

function splitCompoundSubparts(rawBase: string): string[] {
  const parts = String(rawBase || '')
    .split(/\s+(?:e|\/|\||-|–|—)\s+/i)
    .map((p) => normDetect(p).replace(PREFIX_FLUFF_RE, '').trim())
    .filter((p) => p.length >= 4 && !/^\d+$/.test(p));
  return parts.length >= 2 ? Array.from(new Set(parts)) : [];
}

interface CompiledTopic {
  phrase: string;
  tokens: string[];
}

interface CompiledSubject {
  id: string;
  fullNorm: string;
  baseNorm: string;
  strippedNorm: string;
  corePhrase: string;
  coreTokens: string[];
  strongAliases: string[];
  weakAliases: string[];
  subparts: string[];
  topics: CompiledTopic[];
}

const subjectCompileCache = new WeakMap<Subject[], CompiledSubject[]>();

function compileSubjects(subjects: Subject[]): CompiledSubject[] {
  const cached = subjectCompileCache.get(subjects);
  if (cached) return cached;

  const rawList: CompiledSubject[] = [];
  for (let i = 0; i < subjects.length; i++) {
    const s = subjects[i];
    const fullNorm = normDetect(s.name);
    if (!fullNorm) continue;

    const { base, parens } = stripParenthetical(s.name);
    const baseNorm = normDetect(base) || fullNorm;
    const strippedNorm = baseNorm.replace(PREFIX_FLUFF_RE, '').trim() || baseNorm;
    const coreTokens = coreTokensOf(strippedNorm);
    const corePhrase = coreTokens.join(' ') || strippedNorm;
    const aliasSet = buildAliases(strippedNorm, parens);
    const subparts = splitCompoundSubparts(base).filter(
      (sp) => sp !== fullNorm && sp !== baseNorm && sp !== strippedNorm && sp !== corePhrase,
    );

    const topics: CompiledTopic[] = [];
    const seenTopicPhrases = new Set<string>();
    for (let j = 0; j < s.topics.length; j++) {
      const tNorm = normDetect(s.topics[j].title).replace(/^(?:\d+\s+)+/, '').trim();
      if (!tNorm) continue;
      const tTokens = coreTokensOf(tNorm);
      const tPhrase = tTokens.join(' ');
      if (tPhrase.length >= 6 && (tTokens.length >= 2 || tPhrase.length >= 7) && !seenTopicPhrases.has(tPhrase)) {
        seenTopicPhrases.add(tPhrase);
        topics.push({ phrase: tPhrase, tokens: tTokens });
      }
    }

    rawList.push({
      id: s.id,
      fullNorm,
      baseNorm,
      strippedNorm,
      corePhrase,
      coreTokens,
      strongAliases: aliasSet.strong,
      weakAliases: aliasSet.weak,
      subparts,
      topics,
    });
  }

  // Remove aliases, subparts e tópicos ambíguos que pertencem a 2+ matérias diferentes
  const primaryOwned = new Map<string, Set<string>>();
  const registerPrimary = (phrase: string, id: string) => {
    if (!phrase) return;
    let set = primaryOwned.get(phrase);
    if (!set) {
      set = new Set();
      primaryOwned.set(phrase, set);
    }
    set.add(id);
  };

  const aliasCount = new Map<string, number>();
  const topicCount = new Map<string, number>();
  for (let i = 0; i < rawList.length; i++) {
    const c = rawList[i];
    registerPrimary(c.fullNorm, c.id);
    registerPrimary(c.baseNorm, c.id);
    registerPrimary(c.strippedNorm, c.id);
    registerPrimary(c.corePhrase, c.id);

    const seenForSubj = new Set<string>([...c.strongAliases, ...c.weakAliases, ...c.subparts]);
    for (const a of seenForSubj) {
      aliasCount.set(a, (aliasCount.get(a) || 0) + 1);
    }
    for (let j = 0; j < c.topics.length; j++) {
      const p = c.topics[j].phrase;
      topicCount.set(p, (topicCount.get(p) || 0) + 1);
    }
  }

  const isOwnedByOther = (phrase: string, myId: string): boolean => {
    const owners = primaryOwned.get(phrase);
    if (!owners) return false;
    for (const o of owners) {
      if (o !== myId) return true;
    }
    return false;
  };

  const out: CompiledSubject[] = rawList.map((c) => ({
    ...c,
    strongAliases: c.strongAliases.filter((a) => !isOwnedByOther(a, c.id) && (aliasCount.get(a) || 0) <= 1),
    weakAliases: c.weakAliases.filter((a) => !isOwnedByOther(a, c.id) && (aliasCount.get(a) || 0) <= 1),
    subparts: c.subparts.filter((a) => !isOwnedByOther(a, c.id) && (aliasCount.get(a) || 0) <= 1),
    topics: c.topics.filter((t) => (topicCount.get(t.phrase) || 0) <= 1),
  }));

  subjectCompileCache.set(subjects, out);
  return out;
}

function containsWholePhrase(paddedHaystack: string, phrase: string): boolean {
  if (!phrase) return false;
  return paddedHaystack.includes(` ${phrase} `);
}

function containsAllTokens(haystackTokens: Set<string>, tokens: string[]): boolean {
  if (tokens.length < 2) return false;
  for (let i = 0; i < tokens.length; i++) {
    if (!haystackTokens.has(tokens[i])) return false;
  }
  return true;
}

function scoreSubjectOnField(
  subj: CompiledSubject,
  rawText: string,
  weight: number,
  allowTopics: boolean,
  allowTokenBag: boolean,
  allowShortPhrases = true,
  allowWeakAliases = true,
): number {
  const norm = normDetect(rawText);
  if (!norm) return 0;
  const padded = ` ${norm} `;
  let best = 0;

  const canUsePhrase = (p: string) => Boolean(p) && (allowShortPhrases || p.length >= 3);

  if (
    (canUsePhrase(subj.fullNorm) && norm === subj.fullNorm)
    || (canUsePhrase(subj.baseNorm) && norm === subj.baseNorm)
    || (canUsePhrase(subj.strippedNorm) && norm === subj.strippedNorm)
    || (canUsePhrase(subj.corePhrase) && norm === subj.corePhrase)
  ) {
    best = Math.max(best, weight * 1.45 + subj.coreTokens.length * 5);
  } else if (canUsePhrase(subj.fullNorm) && containsWholePhrase(padded, subj.fullNorm)) {
    best = Math.max(best, weight * 1.2 + subj.coreTokens.length * 5);
  } else if (canUsePhrase(subj.baseNorm) && containsWholePhrase(padded, subj.baseNorm)) {
    best = Math.max(best, weight * 1.15 + subj.coreTokens.length * 5);
  } else if (
    (canUsePhrase(subj.strippedNorm) && containsWholePhrase(padded, subj.strippedNorm))
    || (canUsePhrase(subj.corePhrase) && containsWholePhrase(padded, subj.corePhrase))
  ) {
    best = Math.max(best, weight * 1.05 + subj.coreTokens.length * 5);
  } else {
    for (let i = 0; i < subj.strongAliases.length; i++) {
      const al = subj.strongAliases[i];
      if (!canUsePhrase(al)) continue;
      if (norm === al) {
        best = Math.max(best, weight * 1.15 + al.split(' ').length * 3);
      } else if (containsWholePhrase(padded, al)) {
        const mult = al.length <= 3 ? 0.88 : 0.96;
        best = Math.max(best, weight * mult + al.split(' ').length * 3);
      }
    }

    if (best === 0 && subj.subparts.length > 0) {
      for (let i = 0; i < subj.subparts.length; i++) {
        const sp = subj.subparts[i];
        if (canUsePhrase(sp) && containsWholePhrase(padded, sp)) {
          best = Math.max(best, weight * 0.86 + sp.split(' ').length * 2);
        }
      }
    }

    if (best === 0 && allowTokenBag && subj.coreTokens.length >= 2) {
      const bag = new Set(norm.split(' '));
      if (containsAllTokens(bag, subj.coreTokens)) {
        best = Math.max(best, weight * 0.85 + subj.coreTokens.length * 3);
      }
    }

    if (best === 0 && allowWeakAliases && subj.weakAliases.length > 0) {
      for (let i = 0; i < subj.weakAliases.length; i++) {
        const wa = subj.weakAliases[i];
        if (canUsePhrase(wa) && containsWholePhrase(padded, wa)) {
          best = Math.max(best, Math.min(weight * 0.6, 46) + wa.split(' ').length * 2);
        }
      }
    }
  }

  if (allowTopics && subj.topics.length > 0) {
    let bestTopicScore = 0;
    for (let i = 0; i < subj.topics.length; i++) {
      const tp = subj.topics[i];
      if (containsWholePhrase(padded, tp.phrase)) {
        const sc = Math.min(weight, 50) + tp.tokens.length * 3;
        if (sc > bestTopicScore) bestTopicScore = sc;
      }
    }
    best = Math.max(best, bestTopicScore);
  }

  return best;
}

function splitBreadcrumbSegments(crumbs: string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < crumbs.length; i++) {
    const raw = crumbs[i];
    if (!raw) continue;
    out.push(raw);
    const parts = raw.split(/(?:[>›»/|]|::)+/);
    for (let j = 0; j < parts.length; j++) {
      const p = parts[j].trim();
      if (p) out.push(p);
    }
  }
  return out;
}

function extractUrlHints(rawUrl: string): string[] {
  if (!rawUrl || rawUrl.startsWith('vertice:')) return [];
  let decoded = rawUrl;
  try {
    decoded = decodeURIComponent(rawUrl);
  } catch {
    // ignora URL malformada
  }
  const hints: string[] = [decoded];
  const lower = decoded.toLowerCase();

  // Sinais conhecidos de legislações federais no Planalto / sites jurídicos
  if (lower.includes('planalto.gov.br')) {
    if (lower.includes('constituicao')) hints.push('direito constitucional constituicao federal');
    else if (lower.includes('del2848')) hints.push('direito penal codigo penal');
    else if (lower.includes('del3689')) hints.push('direito processual penal codigo de processo penal');
    else if (lower.includes('del1001')) hints.push('direito penal militar codigo penal militar');
    else if (lower.includes('del1002')) hints.push('direito processual penal militar');
    else if (lower.includes('l10406')) hints.push('direito civil codigo civil');
    else if (lower.includes('l13105')) hints.push('direito processual civil');
    else if (lower.includes('l8112') || lower.includes('l14133') || lower.includes('l8429') || lower.includes('l9784')) {
      hints.push('direito administrativo');
    } else if (lower.includes('l5172')) hints.push('direito tributario');
    else if (lower.includes('del5452')) hints.push('direito do trabalho clt');
  }

  // Extrai valores de parâmetros de consulta relevantes (materia=, disciplina=, assunto=, q=)
  try {
    const u = new URL(rawUrl);
    for (const key of ['materia', 'disciplina', 'assunto', 'topico', 'subject', 'curso']) {
      const val = u.searchParams.get(key);
      if (val && val.trim().length >= 2) hints.push(val.trim());
    }
  } catch {
    // URL relativa ou inválida
  }

  return hints;
}

export interface WebStudyContext {
  subjectId?: string;
  topicId?: string;
}

let lastWebStudyContext: WebStudyContext = {};

export function setWebStudyContext(ctx: WebStudyContext): void {
  lastWebStudyContext = ctx;
}

export function getWebStudyContext(): WebStudyContext {
  return lastWebStudyContext;
}

export function resolveValidSubjectId(
  id: string | undefined | null,
  subjects: Subject[],
): string | undefined {
  if (!id) return undefined;
  return subjects.some((s) => s.id === id) ? id : undefined;
}

export function findSubjectByTopicId(
  topicId: string | undefined | null,
  subjects: Subject[],
): string | undefined {
  if (!topicId) return undefined;
  for (let i = 0; i < subjects.length; i++) {
    const s = subjects[i];
    if (s.topics.some((t) => t.id === topicId)) return s.id;
  }
  return undefined;
}

export function resolveEssaySubjectId(subjects: Subject[]): string | undefined {
  const found = subjects.find((s) => {
    const n = normDetect(s.name);
    return n.includes('redac') || n.includes('discursiv') || n.includes('producao textual');
  });
  return found?.id;
}

function scoreTopicOnField(
  topicFull: string,
  topicStripped: string,
  topicPhrase: string,
  topicTokens: string[],
  rawText: string,
  weight: number,
  allowPartialOverlap: boolean,
): number {
  const norm = normDetect(rawText);
  if (!norm || (!topicStripped && !topicPhrase)) return 0;
  const padded = ` ${norm} `;
  let best = 0;

  if (norm === topicFull || norm === topicStripped || (topicPhrase && norm === topicPhrase)) {
    best = Math.max(best, weight * 1.4 + topicTokens.length * 4);
  } else if (topicFull && containsWholePhrase(padded, topicFull)) {
    best = Math.max(best, weight * 1.15 + topicTokens.length * 4);
  } else if ((topicStripped && containsWholePhrase(padded, topicStripped)) || (topicPhrase && containsWholePhrase(padded, topicPhrase))) {
    best = Math.max(best, weight * 1.0 + topicTokens.length * 4);
  } else if (topicTokens.length >= 2) {
    const fieldTokens = coreTokensOf(norm);
    const fieldSet = new Set(fieldTokens);
    if (containsAllTokens(fieldSet, topicTokens)) {
      best = Math.max(best, weight * 0.85 + topicTokens.length * 3);
    } else if (allowPartialOverlap && fieldTokens.length >= 2) {
      let shared = 0;
      for (let i = 0; i < topicTokens.length; i++) {
        if (fieldSet.has(topicTokens[i])) shared++;
      }
      if (shared >= 2) {
        const minLen = Math.min(topicTokens.length, fieldTokens.length);
        const ratio = shared / Math.max(1, minLen);
        if (ratio >= 0.5) {
          best = Math.max(best, weight * 0.6 * ratio + shared * 3);
        }
      }
    }
  }

  return best;
}

function detectTopicIdInSubject(
  signals: WebPageSignals,
  subject: Subject,
): string | undefined {
  if (!subject.topics.length) return undefined;
  const compiledTopics = subject.topics
    .map((t) => {
      const full = normDetect(t.title);
      const stripped = full.replace(/^(?:\d+[.\s-]*)+/, '').trim() || full;
      const tokens = coreTokensOf(stripped);
      const phrase = tokens.join(' ') || stripped;
      return { id: t.id, full, stripped, phrase, tokens };
    })
    .filter((t) => t.phrase.length >= 4 || t.stripped.length >= 4);

  if (!compiledTopics.length) return undefined;

  const totals = new Map<string, number>();
  const addScore = (id: string, delta: number) => {
    if (delta <= 0) return;
    totals.set(id, (totals.get(id) || 0) + delta);
  };

  const evalTopicList = (items: string[] | undefined, weight: number, allowPartialOverlap: boolean) => {
    if (!items || !items.length) return;
    for (let i = 0; i < compiledTopics.length; i++) {
      const tp = compiledTopics[i];
      let maxForField = 0;
      for (let j = 0; j < items.length; j++) {
        const sc = scoreTopicOnField(tp.full, tp.stripped, tp.phrase, tp.tokens, items[j], weight, allowPartialOverlap);
        if (sc > maxForField) maxForField = sc;
      }
      addScore(tp.id, maxForField);
    }
  };

  evalTopicList(signals.explicitTopic, 120, true);
  const crumbItems = signals.breadcrumbs?.length ? splitBreadcrumbSegments(signals.breadcrumbs) : undefined;
  evalTopicList(crumbItems, 85, true);
  if (signals.title) evalTopicList([signals.title], 75, true);
  evalTopicList(signals.headings, 60, true);
  if (signals.url && !signals.url.startsWith('vertice:')) {
    evalTopicList(extractUrlHints(signals.url), 45, false);
  }

  let hasStructuredHit = false;
  for (const v of totals.values()) {
    if (v >= 28) {
      hasStructuredHit = true;
      break;
    }
  }
  if (!hasStructuredHit && signals.bodyHead) {
    evalTopicList([signals.bodyHead], 14, false);
  }

  let bestId: string | undefined;
  let bestScore = 0;
  let secondScore = 0;
  for (const [id, score] of totals.entries()) {
    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestId = id;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }

  if (!bestId || bestScore < 28) return undefined;
  if (secondScore === bestScore) return undefined;
  return bestId;
}

export function detectStudyContextFromWebSignals(
  signals: WebPageSignals,
  subjects: Subject[],
  preferredSubjectId?: string,
): WebStudyContext {
  if (!subjects.length) return {};

  let subjectId = resolveValidSubjectId(preferredSubjectId, subjects);

  if (!subjectId) {
    const compiled = compileSubjects(subjects);
    if (!compiled.length) return {};

    const totals = new Map<string, number>();
    const addScore = (id: string, delta: number) => {
      if (delta <= 0) return;
      totals.set(id, (totals.get(id) || 0) + delta);
    };

    const evalList = (
      items: string[] | undefined,
      weight: number,
      allowTopics: boolean,
      allowTokenBag: boolean,
      allowShortPhrases = true,
      allowWeakAliases = true,
    ) => {
      if (!items || !items.length) return;
      for (let i = 0; i < compiled.length; i++) {
        const subj = compiled[i];
        let maxForField = 0;
        for (let j = 0; j < items.length; j++) {
          const sc = scoreSubjectOnField(
            subj,
            items[j],
            weight,
            allowTopics,
            allowTokenBag,
            allowShortPhrases,
            allowWeakAliases,
          );
          if (sc > maxForField) maxForField = sc;
        }
        addScore(subj.id, maxForField);
      }
    };

    // Tier 1: rótulos explícitos de matéria/disciplina (ex.: "Matéria: Direito Administrativo ...")
    evalList(signals.explicitSubject, 130, false, true, true, true);

    // Tier 2: breadcrumbs / caminho de pastas / tags hierárquicas
    const crumbItems = signals.breadcrumbs?.length ? splitBreadcrumbSegments(signals.breadcrumbs) : undefined;
    evalList(crumbItems, 80, true, true, true, true);

    // Tier 3: título da aba/documento, cabeçalhos e URL
    if (signals.title) evalList([signals.title], 68, true, true, true, true);
    evalList(signals.headings, 55, true, true, true, true);
    if (signals.url && !signals.url.startsWith('vertice:')) {
      evalList(extractUrlHints(signals.url), 48, false, false, false, true);
    }

    // Tier 4: assunto explícito (ex.: "Assunto: Regime Jurídico Administrativo")
    evalList(signals.explicitTopic, 40, true, true, false, true);

    // Só recorre ao corpo do texto se nenhum sinal estruturado acima identificou uma matéria
    let hasStructuredHit = false;
    for (const v of totals.values()) {
      if (v >= 28) {
        hasStructuredHit = true;
        break;
      }
    }
    if (!hasStructuredHit && signals.bodyHead) {
      evalList([signals.bodyHead], 16, true, false, false, true);
    }

    let bestId: string | undefined;
    let bestScore = 0;
    let secondScore = 0;

    for (const [id, score] of totals.entries()) {
      if (score > bestScore) {
        secondScore = bestScore;
        bestScore = score;
        bestId = id;
      } else if (score > secondScore) {
        secondScore = score;
      }
    }

    if (bestId && bestScore >= 14 && secondScore !== bestScore) {
      subjectId = bestId;
    }
  }

  if (!subjectId) return {};
  const subj = subjects.find((s) => s.id === subjectId);
  if (!subj) return { subjectId };
  const topicId = detectTopicIdInSubject(signals, subj);
  return { subjectId, topicId };
}

export function detectSubjectFromWebSignals(
  signals: WebPageSignals,
  subjects: Subject[],
): string | undefined {
  return detectStudyContextFromWebSignals(signals, subjects).subjectId;
}

// =============================================================================
// Resolvedores unificados por superfície de estudo (PDF, Resumo, Flashcard, Questão)
// =============================================================================

function extractPathBreadcrumbs(rawPath?: string): string[] {
  if (!rawPath) return [];
  const clean = String(rawPath).replace(/\.pdf$/i, '');
  const parts = clean
    .split(/[/\\]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  // Mantém até os 4 segmentos finais úteis (nome do arquivo + pastas pai)
  const relevant = parts.slice(-5).filter((seg) => {
    const n = normDetect(seg);
    return n.length >= 2 && !GENERIC_PATH_SEGMENTS.has(n);
  });
  return relevant;
}

export interface PdfDetectionHints {
  page?: number;
  metaTitle?: string;
  metaSubject?: string;
  textHeadings?: string[];
  pageText?: string;
}

export function resolvePdfStudyContext(
  doc: PdfDoc | null | undefined,
  subjects: Subject[],
  hints?: PdfDetectionHints,
): WebStudyContext {
  if (!doc || !subjects.length) return {};

  const page = Math.max(1, hints?.page ?? doc.lastPage ?? 1);
  const excerpts = doc.excerpts || [];

  // 1) Trecho vinculado que cobre a página atual
  const matchingExcerpt = excerpts.find(
    (ex) => page >= ex.startPage && (!ex.endPage || page <= ex.endPage),
  );
  if (matchingExcerpt) {
    const sid = resolveValidSubjectId(matchingExcerpt.subjectId, subjects)
      || findSubjectByTopicId(matchingExcerpt.topicId, subjects);
    if (sid) {
      const subj = subjects.find((s) => s.id === sid);
      const tid = matchingExcerpt.topicId && subj?.topics.some((t) => t.id === matchingExcerpt.topicId)
        ? matchingExcerpt.topicId
        : undefined;
      return { subjectId: sid, topicId: tid };
    }
  }

  // 2) Vínculo direto do PDF com matéria ou tópico
  const directSubj = resolveValidSubjectId(doc.subjectId, subjects)
    || findSubjectByTopicId(doc.topicId, subjects);
  if (directSubj) {
    const subj = subjects.find((s) => s.id === directSubj);
    const directTopic = doc.topicId && subj?.topics.some((t) => t.id === doc.topicId)
      ? doc.topicId
      : detectStudyContextFromWebSignals(
          {
            title: doc.name,
            breadcrumbs: extractPathBreadcrumbs(doc.path),
            headings: hints?.textHeadings,
          },
          subjects,
          directSubj,
        ).topicId;
    return { subjectId: directSubj, topicId: directTopic };
  }

  // 3) Detecção semântica por nome do arquivo, pastas do caminho, metadados do PDF e texto das primeiras páginas
  const pathCrumbs = extractPathBreadcrumbs(doc.path);
  const explicitSubject: string[] = [];
  if (hints?.metaSubject && hints.metaSubject.trim()) {
    explicitSubject.push(hints.metaSubject.trim().slice(0, 140));
  }
  const headings: string[] = [];
  if (hints?.metaTitle && hints.metaTitle.trim()) {
    headings.push(hints.metaTitle.trim().slice(0, 160));
  }
  if (hints?.textHeadings?.length) {
    headings.push(...hints.textHeadings.slice(0, 8));
  }

  const detected = detectStudyContextFromWebSignals(
    {
      title: doc.name,
      explicitSubject: explicitSubject.length ? explicitSubject : undefined,
      breadcrumbs: pathCrumbs.length ? pathCrumbs : undefined,
      headings: headings.length ? headings : undefined,
      bodyHead: hints?.pageText ? hints.pageText.slice(0, 1500) : undefined,
    },
    subjects,
  );
  if (detected.subjectId) return detected;

  // 4) Se todos os trechos do PDF pertencem à mesma única matéria, usa-a como fallback
  const uniqueExcerptSubjects = new Set<string>();
  for (let i = 0; i < excerpts.length; i++) {
    const sid = resolveValidSubjectId(excerpts[i].subjectId, subjects)
      || findSubjectByTopicId(excerpts[i].topicId, subjects);
    if (sid) uniqueExcerptSubjects.add(sid);
  }
  if (uniqueExcerptSubjects.size === 1) {
    const onlySid = Array.from(uniqueExcerptSubjects)[0];
    return { subjectId: onlySid };
  }

  return {};
}

function extractMarkdownSignals(content: string): {
  explicitSubject: string[];
  explicitTopic: string[];
  headings: string[];
  bodyHead: string;
} {
  const explicitSubject: string[] = [];
  const explicitTopic: string[] = [];
  const headings: string[] = [];
  const bodyLines: string[] = [];

  const lines = String(content || '').split(/\r?\n/);
  for (let i = 0; i < lines.length && i < 120; i++) {
    const raw = lines[i].trim();
    if (!raw) continue;
    if (/^!\[/.test(raw) || raw.startsWith('```')) continue;

    const hMatch = /^#{1,4}\s+(.+)$/.exec(raw);
    if (hMatch) {
      const h = hMatch[1].replace(/[*_`~]/g, '').trim();
      if (h && headings.length < 8) headings.push(h.slice(0, 160));
      continue;
    }

    const clean = raw
      .replace(/^[-*+>\s]+/, '')
      .replace(/[*_`~]/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .trim();
    if (!clean) continue;

    const mSubj = /^(?:mat[eé]ria|disciplina)\s*:\s*(.+)$/i.exec(clean);
    if (mSubj && mSubj[1] && explicitSubject.length < 3) {
      explicitSubject.push(mSubj[1].trim().slice(0, 140));
    }
    const mTopic = /^(?:assunto|t[oó]pico|tema)\s*:\s*(.+)$/i.exec(clean);
    if (mTopic && mTopic[1] && explicitTopic.length < 3) {
      explicitTopic.push(mTopic[1].trim().slice(0, 160));
    }

    if (bodyLines.length < 24) {
      bodyLines.push(clean);
    }
  }

  return {
    explicitSubject,
    explicitTopic,
    headings,
    bodyHead: bodyLines.join(' ').slice(0, 1500),
  };
}

export function resolveSummaryStudyContext(
  summary: Summary | null | undefined,
  subjects: Subject[],
): WebStudyContext {
  if (!summary || !subjects.length) return {};

  const directSubj = resolveValidSubjectId(summary.subjectId, subjects);
  if (directSubj) {
    const subj = subjects.find((s) => s.id === directSubj);
    const validTopic = (summary.topicIds || []).find((tid) => subj?.topics.some((t) => t.id === tid));
    return { subjectId: directSubj, topicId: validTopic };
  }

  // Fallback por topicIds vinculados caso subjectId esteja vazio ou obsoleto
  for (const tid of summary.topicIds || []) {
    const owner = findSubjectByTopicId(tid, subjects);
    if (owner) return { subjectId: owner, topicId: tid };
  }

  const md = extractMarkdownSignals(summary.content);
  return detectStudyContextFromWebSignals(
    {
      title: summary.title,
      explicitSubject: md.explicitSubject.length ? md.explicitSubject : undefined,
      explicitTopic: md.explicitTopic.length ? md.explicitTopic : undefined,
      headings: md.headings.length ? md.headings : undefined,
      bodyHead: md.bodyHead || undefined,
    },
    subjects,
  );
}

function stripSimpleHtml(raw: string): string {
  return String(raw || '')
    .replace(/\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveFlashcardStudyContext(
  card: Flashcard | null | undefined,
  subjects: Subject[],
  fallbackSubjectId?: string,
): WebStudyContext {
  if (!subjects.length) return {};

  if (card) {
    const directSubj = resolveValidSubjectId(card.subjectId, subjects);
    if (directSubj) {
      const subj = subjects.find((s) => s.id === directSubj);
      const validTopic = card.topicId && subj?.topics.some((t) => t.id === card.topicId) ? card.topicId : undefined;
      return { subjectId: directSubj, topicId: validTopic };
    }

    const byTopic = findSubjectByTopicId(card.topicId, subjects);
    if (byTopic) {
      return { subjectId: byTopic, topicId: card.topicId };
    }

    const tags = (card.tags || []).map((t) => t.trim()).filter(Boolean);
    const headings: string[] = [];
    if (card.header && card.header.trim()) headings.push(card.header.trim());
    if (card.source?.title && card.source.title.trim()) headings.push(card.source.title.trim());

    const bodyParts = [stripSimpleHtml(card.front), stripSimpleHtml(card.back), stripSimpleHtml(card.extra || '')]
      .filter(Boolean)
      .join(' ')
      .slice(0, 1200);

    const detected = detectStudyContextFromWebSignals(
      {
        title: card.header || card.source?.title,
        url: card.source?.url,
        breadcrumbs: tags.length ? tags : undefined,
        headings: headings.length ? headings : undefined,
        bodyHead: bodyParts || undefined,
      },
      subjects,
    );
    if (detected.subjectId) return detected;
  }

  const validFallback = resolveValidSubjectId(fallbackSubjectId, subjects);
  return validFallback ? { subjectId: validFallback } : {};
}

export function resolveQuestionStudyContext(
  question: StudyQuestion | null | undefined,
  subjects: Subject[],
): WebStudyContext {
  if (!question || !subjects.length) return {};

  const directSubj = resolveValidSubjectId(question.subjectId, subjects);
  if (directSubj) {
    const subj = subjects.find((s) => s.id === directSubj);
    const validTopic = question.topicId && subj?.topics.some((t) => t.id === question.topicId)
      ? question.topicId
      : undefined;
    return { subjectId: directSubj, topicId: validTopic };
  }

  const byTopic = findSubjectByTopicId(question.topicId, subjects);
  if (byTopic) return { subjectId: byTopic, topicId: question.topicId };

  return detectStudyContextFromWebSignals(
    {
      title: question.sourceTitle,
      explicitSubject: question.customSubject ? [question.customSubject] : undefined,
      bodyHead: question.stem ? question.stem.slice(0, 1000) : undefined,
    },
    subjects,
  );
}

function cleanTagSegment(raw: string): string {
  return String(raw || '')
    .replace(/[,;]+/g, ' ')
    .replace(/::+/g, ' - ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildAutoContextTag(
  subjectId: string | undefined,
  topicId: string | undefined,
  subjects: Subject[],
): string {
  if (!subjectId) return '';
  const subj = subjects.find((s) => s.id === subjectId);
  if (!subj) return '';
  const subjSeg = cleanTagSegment(subj.name);
  if (!subjSeg) return '';
  if (!topicId) return subjSeg;
  const topic = subj.topics.find((t) => t.id === topicId);
  const topicSeg = topic ? cleanTagSegment(topic.title) : '';
  return topicSeg ? `${subjSeg}::${topicSeg}` : subjSeg;
}

export function hasMatchingAutoTag(tagsText: string, autoTag: string): boolean {
  const autoLower = autoTag.trim().toLowerCase();
  if (!autoLower) return false;
  const prefixLower = `${autoLower}::`;
  const parts = tagsText
    .split(/[,;]+/)
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return parts.some((p) => p === autoLower || p.startsWith(prefixLower));
}

export function syncTagTextWithStudyTarget(
  currentTagsText: string,
  prevAutoTag: string,
  nextAutoTag: string,
  insertIfMissing = true,
): string {
  const segments = String(currentTagsText || '')
    .split(/[,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const prevLower = prevAutoTag.trim().toLowerCase();
  const prevPrefixLower = prevLower ? `${prevLower}::` : '';
  const nextClean = nextAutoTag.trim();
  const nextLower = nextClean.toLowerCase();
  const nextPrefixLower = nextLower ? `${nextLower}::` : '';

  let matchedPrev = false;
  const replaced: string[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    const segLower = seg.toLowerCase();
    if (prevLower && segLower === prevLower) {
      matchedPrev = true;
      if (nextClean) replaced.push(nextClean);
    } else if (prevPrefixLower && segLower.startsWith(prevPrefixLower)) {
      matchedPrev = true;
      const suffix = seg.slice(prevAutoTag.trim().length).replace(/^::/, '').trim();
      if (nextClean) {
        replaced.push(suffix ? `${nextClean}::${suffix}` : nextClean);
      } else if (suffix) {
        replaced.push(suffix);
      }
    } else {
      replaced.push(seg);
    }
  }

  if (!matchedPrev && insertIfMissing && nextClean) {
    const alreadyCovered = replaced.some((s) => {
      const sl = s.toLowerCase();
      return sl === nextLower || sl.startsWith(nextPrefixLower);
    });
    if (!alreadyCovered) {
      replaced.unshift(nextClean);
    }
  }

  const seen = new Set<string>();
  const deduped: string[] = [];
  for (let i = 0; i < replaced.length; i++) {
    const item = replaced[i];
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
  }

  return deduped.join(', ');
}

/**
 * Script executado dentro do <webview> para extrair sinais semânticos da página atual
 * (sites de questões como TecConcursos e QConcursos, cursinhos, YouTube, Planalto e PDFs web).
 */
export const EXTRACT_WEB_SIGNALS_JS = `(() => {
  try {
    const rawTitle = (document.title || '').replace(/^\\(\\d+\\)\\s*/, '').trim();
    const ogTitle = (document.querySelector('meta[property="og:title"]')?.getAttribute('content') || '').trim();
    const title = rawTitle || ogTitle;
    const url = location.href || '';
    const normLine = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const isVisible = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'OPTION' || tag === 'SELECT' || tag === 'TEMPLATE') return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };
    const isInsideMenuOrPicker = (el) => Boolean(el.closest && el.closest('select, [role="menu"], [role="listbox"], [role="combobox"], .dropdown-menu, [class*="dropdown" i], [class*="sidebar" i]'));

    const explicitSubject = [];
    const explicitTopic = [];
    const breadcrumbs = [];
    const headings = [];

    const pushUniq = (arr, val, max, maxLen) => {
      if (arr.length >= max) return;
      const clean = normLine(val);
      if (!clean || clean.length > maxLen) return;
      if (!arr.includes(clean)) arr.push(clean);
    };

    if (ogTitle && ogTitle !== title) {
      pushUniq(headings, ogTitle, 8, 160);
    }

    // Cabeçalhos visíveis (inclui YouTube, cursos online e cabeçalhos de questões)
    document.querySelectorAll('h1, h2, h3, [role="heading"], ytd-watch-metadata h1, [class*="caderno-titulo" i], [class*="questao-cabecalho" i]').forEach((el) => {
      if (headings.length >= 8) return;
      if (!isVisible(el) || isInsideMenuOrPicker(el)) return;
      pushUniq(headings, el.innerText, 8, 160);
    });

    // Breadcrumbs e trilhas de pastas/cursos
    document.querySelectorAll('[aria-label*="breadcrumb" i], [class*="breadcrumb" i], [class*="migalha" i], [class*="caminho" i], [class*="trilha" i], ol.breadcrumb').forEach((el) => {
      if (breadcrumbs.length >= 6) return;
      if (!isVisible(el)) return;
      pushUniq(breadcrumbs, el.innerText, 6, 240);
    });

    // Seletores semânticos diretos de matéria/disciplina/assunto (TecConcursos, QConcursos, cursinhos)
    const subjNodes = document.querySelectorAll(
      '[data-materia], [data-disciplina], [class*="questao" i] [class*="materia" i], [class*="questao" i] [class*="disciplina" i], [class*="question" i] [class*="disciplina" i], [class*="cabecalho" i] [class*="materia" i], a[href*="/disciplinas/"], a[href*="/materias/"], a[href*="materia="], a[href*="disciplina="]'
    );
    if (subjNodes.length <= 12) {
      subjNodes.forEach((el) => {
        if (explicitSubject.length >= 4) return;
        if (!isVisible(el) || isInsideMenuOrPicker(el)) return;
        const attrVal = el.getAttribute('data-materia') || el.getAttribute('data-disciplina');
        const txt = normLine(attrVal || el.innerText).replace(/^(?:mat[eé]ria|disciplina)\\s*:?\\s*/i, '');
        if (txt && txt.length >= 2 && txt.length <= 100 && !/^(?:mat[eé]ria|disciplina|todas|filtrar|selecionar)$/i.test(txt)) {
          pushUniq(explicitSubject, txt, 4, 120);
        }
      });
    }

    const topicNodes = document.querySelectorAll(
      '[data-assunto], [class*="questao" i] [class*="assunto" i], [class*="question" i] [class*="assunto" i], [class*="cabecalho" i] [class*="assunto" i], a[href*="/assuntos/"], a[href*="assunto="]'
    );
    if (topicNodes.length <= 12) {
      topicNodes.forEach((el) => {
        if (explicitTopic.length >= 4) return;
        if (!isVisible(el) || isInsideMenuOrPicker(el)) return;
        const attrVal = el.getAttribute('data-assunto');
        const txt = normLine(attrVal || el.innerText).replace(/^(?:assunto|t[oó]pico|tema)\\s*:?\\s*/i, '');
        if (txt && txt.length >= 3 && txt.length <= 140 && !/^(?:assunto|t[oó]pico|todos|filtrar)$/i.test(txt)) {
          pushUniq(explicitTopic, txt, 4, 160);
        }
      });
    }

    if (breadcrumbs.length === 0) {
      document.querySelectorAll('nav, header, [class*="header" i], [class*="topo" i], [class*="pasta" i]').forEach((el) => {
        if (breadcrumbs.length >= 4) return;
        if (!isVisible(el)) return;
        const t = normLine(el.innerText);
        if (t && t.length <= 240 && (t.includes('>') || t.includes('›') || t.includes('»'))) {
          pushUniq(breadcrumbs, t, 4, 240);
        }
      });
    }

    const root = document.querySelector('main, [role="main"], article, .questao, [class*="questao" i], [class*="question" i], [class*="enunciado" i]') || document.body;
    const rawText = root ? (root.innerText || '') : '';
    const lines = rawText.split(/\\r?\\n/);
    const headLines = [];
    for (let i = 0; i < lines.length && i < 100; i++) {
      const line = normLine(lines[i]);
      if (!line) continue;
      if (headLines.length < 30) headLines.push(line);

      const mSubj = /^(?:mat[eé]ria|disciplina)\\s*:\\s*(.+)$/i.exec(line);
      if (mSubj && mSubj[1]) {
        pushUniq(explicitSubject, mSubj[1], 4, 140);
      } else if (/^(?:mat[eé]ria|disciplina)\\s*:?$/i.test(line)) {
        for (let k = i + 1; k < lines.length && k <= i + 3; k++) {
          const nxt = normLine(lines[k]);
          if (nxt && nxt.length <= 120) {
            pushUniq(explicitSubject, nxt, 4, 140);
            break;
          }
        }
      }

      const mTopic = /^(?:assunto|t[oó]pico|tema)\\s*:\\s*(.+)$/i.exec(line);
      if (mTopic && mTopic[1]) {
        pushUniq(explicitTopic, mTopic[1], 4, 160);
      } else if (/^(?:assunto|t[oó]pico|tema)\\s*:?$/i.test(line)) {
        for (let k = i + 1; k < lines.length && k <= i + 3; k++) {
          const nxt = normLine(lines[k]);
          if (nxt && nxt.length <= 140) {
            pushUniq(explicitTopic, nxt, 4, 160);
            break;
          }
        }
      }

      if (breadcrumbs.length < 4 && (line.includes(' > ') || line.includes(' › ') || line.includes(' » ')) && line.length <= 240) {
        pushUniq(breadcrumbs, line, 4, 240);
      }
    }

    if (explicitSubject.length === 0 && document.body) {
      const walker = document.createTreeWalker(root || document.body, NodeFilter.SHOW_ELEMENT);
      let node;
      let steps = 0;
      while ((node = walker.nextNode()) && steps++ < 600 && explicitSubject.length < 3) {
        if (!isVisible(node) || isInsideMenuOrPicker(node)) continue;
        if (node.children.length > 3) continue;
        const txt = normLine(node.innerText);
        if (/^(?:mat[eé]ria|disciplina)\\s*:?$/i.test(txt)) {
          const parentTxt = normLine(node.parentElement ? node.parentElement.innerText : '');
          const cleaned = parentTxt.replace(/^(?:mat[eé]ria|disciplina)\\s*:?\\s*/i, '').trim();
          if (cleaned && cleaned.length <= 140) pushUniq(explicitSubject, cleaned, 3, 140);
          else if (node.nextElementSibling) {
            const sib = normLine(node.nextElementSibling.innerText);
            if (sib && sib.length <= 140) pushUniq(explicitSubject, sib, 3, 140);
          }
        }
      }
    }

    if (breadcrumbs.length === 0 && document.body) {
      const topLines = (document.body.innerText || '').split(/\\r?\\n/);
      for (let i = 0; i < topLines.length && i < 40; i++) {
        const line = normLine(topLines[i]);
        if (line && line.length <= 240 && (line.includes(' > ') || line.includes(' › ') || line.includes(' » '))) {
          pushUniq(breadcrumbs, line, 4, 240);
          break;
        }
      }
    }

    if (explicitSubject.length === 0 && root !== document.body && document.body) {
      const bodyLines = (document.body.innerText || '').split(/\\r?\\n/);
      for (let i = 0; i < bodyLines.length && i < 70; i++) {
        const line = normLine(bodyLines[i]);
        const mSubj = /^(?:mat[eé]ria|disciplina)\\s*:\\s*(.+)$/i.exec(line);
        if (mSubj && mSubj[1]) {
          pushUniq(explicitSubject, mSubj[1], 3, 140);
          break;
        }
      }
    }

    return {
      title,
      url,
      explicitSubject,
      explicitTopic,
      breadcrumbs,
      headings,
      bodyHead: headLines.join(' ').slice(0, 1500),
    };
  } catch {
    return { title: document.title || '', url: location.href || '' };
  }
})()`;
