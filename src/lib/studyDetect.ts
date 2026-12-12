import type { Subject } from './types';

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
  /^(?:(?:\d+[.\s-]*)+)?(?:nocoes(?:\s+basicas)?\s+de|fundamentos\s+de|introducao\s+ao?|principios\s+de|elementos\s+de|topicos\s+de|curso\s+de|aula\s+\d*\s*(?:de)?)\s+/;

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

function buildAliases(strippedNorm: string): string[] {
  const aliases = new Set<string>();
  if (strippedNorm === 'lingua portuguesa' || strippedNorm === 'portugues') {
    aliases.add('lingua portuguesa');
    aliases.add('portugues');
  }
  if (strippedNorm.includes('raciocinio logico')) {
    aliases.add('raciocinio logico');
    aliases.add('raciocinio logico matematico');
    aliases.add('rlm');
  }
  if (strippedNorm === 'informatica' || strippedNorm.includes('informatica')) {
    aliases.add('informatica');
  }
  if (strippedNorm.includes('atendimento pre hospitalar') || strippedNorm === 'aph') {
    aliases.add('atendimento pre hospitalar');
    aliases.add('aph');
    aliases.add('primeiros socorros');
  }
  if (strippedNorm.includes('redac') || strippedNorm.includes('discursiv')) {
    aliases.add('redacao');
    aliases.add('discursiva');
  }
  aliases.delete(strippedNorm);
  return Array.from(aliases);
}

interface CompiledTopic {
  phrase: string;
  tokens: string[];
}

interface CompiledSubject {
  id: string;
  fullNorm: string;
  strippedNorm: string;
  corePhrase: string;
  coreTokens: string[];
  aliases: string[];
  topics: CompiledTopic[];
}

function compileSubjects(subjects: Subject[]): CompiledSubject[] {
  const out: CompiledSubject[] = [];
  for (let i = 0; i < subjects.length; i++) {
    const s = subjects[i];
    const fullNorm = normDetect(s.name);
    if (!fullNorm) continue;
    const strippedNorm = fullNorm.replace(PREFIX_FLUFF_RE, '').trim() || fullNorm;
    const coreTokens = coreTokensOf(strippedNorm);
    const corePhrase = coreTokens.join(' ') || strippedNorm;
    const aliases = buildAliases(strippedNorm);

    const topics: CompiledTopic[] = [];
    for (let j = 0; j < s.topics.length; j++) {
      const tNorm = normDetect(s.topics[j].title).replace(/^(?:\d+\s+)+/, '').trim();
      if (!tNorm) continue;
      const tTokens = coreTokensOf(tNorm);
      const tPhrase = tTokens.join(' ');
      if (tPhrase.length >= 6 && (tTokens.length >= 2 || tPhrase.length >= 8)) {
        topics.push({ phrase: tPhrase, tokens: tTokens });
      }
    }

    out.push({
      id: s.id,
      fullNorm,
      strippedNorm,
      corePhrase,
      coreTokens,
      aliases,
      topics,
    });
  }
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
): number {
  const norm = normDetect(rawText);
  if (!norm) return 0;
  const padded = ` ${norm} `;
  let best = 0;

  if (norm === subj.fullNorm || norm === subj.strippedNorm || norm === subj.corePhrase) {
    best = Math.max(best, weight * 1.4 + subj.coreTokens.length * 4);
  } else if (containsWholePhrase(padded, subj.fullNorm)) {
    best = Math.max(best, weight * 1.15 + subj.coreTokens.length * 4);
  } else if (containsWholePhrase(padded, subj.strippedNorm) || containsWholePhrase(padded, subj.corePhrase)) {
    best = Math.max(best, weight * 1.0 + subj.coreTokens.length * 4);
  } else {
    for (let i = 0; i < subj.aliases.length; i++) {
      if (containsWholePhrase(padded, subj.aliases[i])) {
        best = Math.max(best, weight * 0.95 + 4);
      }
    }
    if (best === 0 && allowTokenBag && subj.coreTokens.length >= 2) {
      const bag = new Set(norm.split(' '));
      if (containsAllTokens(bag, subj.coreTokens)) {
        best = Math.max(best, weight * 0.85 + subj.coreTokens.length * 3);
      }
    }
  }

  if (allowTopics && subj.topics.length > 0) {
    let bestTopicScore = 0;
    for (let i = 0; i < subj.topics.length; i++) {
      const tp = subj.topics[i];
      if (containsWholePhrase(padded, tp.phrase)) {
        const sc = Math.min(weight, 48) + tp.tokens.length * 3;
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
    const parts = raw.split(/[>›»/|]+/);
    for (let j = 0; j < parts.length; j++) {
      const p = parts[j].trim();
      if (p) out.push(p);
    }
  }
  return out;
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
    let urlText = signals.url;
    try {
      urlText = decodeURIComponent(signals.url);
    } catch {
      // ignora URL malformada
    }
    evalTopicList([urlText], 45, false);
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

  let subjectId = preferredSubjectId && subjects.some((s) => s.id === preferredSubjectId)
    ? preferredSubjectId
    : undefined;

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
    ) => {
      if (!items || !items.length) return;
      for (let i = 0; i < compiled.length; i++) {
        const subj = compiled[i];
        let maxForField = 0;
        for (let j = 0; j < items.length; j++) {
          const sc = scoreSubjectOnField(subj, items[j], weight, allowTopics, allowTokenBag);
          if (sc > maxForField) maxForField = sc;
        }
        addScore(subj.id, maxForField);
      }
    };

    // Tier 1: rótulos explícitos de matéria/disciplina (ex.: "Matéria: Direito Administrativo ...")
    evalList(signals.explicitSubject, 120, false, true);

    // Tier 2: breadcrumbs / caminho de pastas (ex.: "Estudo > Minhas pastas > ... > 3. Direito Administrativo")
    const crumbItems = signals.breadcrumbs?.length ? splitBreadcrumbSegments(signals.breadcrumbs) : undefined;
    evalList(crumbItems, 75, true, true);

    // Tier 3: título da aba, cabeçalhos e URL
    if (signals.title) evalList([signals.title], 65, true, true);
    evalList(signals.headings, 55, true, true);
    if (signals.url && !signals.url.startsWith('vertice:')) {
      let urlText = signals.url;
      try {
        urlText = decodeURIComponent(signals.url);
      } catch {
        // ignora URL malformada
      }
      evalList([urlText], 45, false, false);
    }

    // Tier 4: assunto explícito (ex.: "Assunto: Regime Jurídico Administrativo")
    evalList(signals.explicitTopic, 35, true, true);

    // Só recorre ao corpo da página se nenhum sinal estruturado acima identificou uma matéria
    let hasStructuredHit = false;
    for (const v of totals.values()) {
      if (v >= 30) {
        hasStructuredHit = true;
        break;
      }
    }
    if (!hasStructuredHit && signals.bodyHead) {
      evalList([signals.bodyHead], 14, false, false);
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
 * (especialmente útil em sites SPA de questões como TecConcursos e QConcursos).
 */
export const EXTRACT_WEB_SIGNALS_JS = `(() => {
  try {
    const title = document.title || '';
    const url = location.href || '';
    const normLine = (s) => (s || '').replace(/\\s+/g, ' ').trim();
    const isVisible = (el) => {
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'OPTION' || tag === 'SELECT') return false;
      if (el.getAttribute('aria-hidden') === 'true') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const explicitSubject = [];
    const explicitTopic = [];
    const breadcrumbs = [];
    const headings = [];

    document.querySelectorAll('h1, h2').forEach((el) => {
      if (headings.length >= 6) return;
      if (!isVisible(el)) return;
      const t = normLine(el.innerText);
      if (t && t.length <= 160) headings.push(t);
    });

    document.querySelectorAll('[aria-label*="breadcrumb" i], [class*="breadcrumb" i], [class*="migalha" i], [class*="caminho" i]').forEach((el) => {
      if (breadcrumbs.length >= 6) return;
      if (!isVisible(el)) return;
      const t = normLine(el.innerText);
      if (t && t.length <= 220) breadcrumbs.push(t);
    });

    if (breadcrumbs.length === 0) {
      document.querySelectorAll('nav, header, [class*="header" i], [class*="topo" i], [class*="pasta" i]').forEach((el) => {
        if (breadcrumbs.length >= 4) return;
        if (!isVisible(el)) return;
        const t = normLine(el.innerText);
        if (t && t.length <= 220 && (t.includes('>') || t.includes('›') || t.includes('»'))) {
          breadcrumbs.push(t);
        }
      });
    }

    const root = document.querySelector('main, [role="main"], article, .questao, [class*="questao" i], [class*="enunciado" i]') || document.body;
    const rawText = root ? (root.innerText || '') : '';
    const lines = rawText.split(/\\r?\\n/);
    const headLines = [];
    for (let i = 0; i < lines.length && i < 80; i++) {
      const line = normLine(lines[i]);
      if (!line) continue;
      if (headLines.length < 25) headLines.push(line);

      const mSubj = /^(?:mat[eé]ria|disciplina)\\s*:\\s*(.+)$/i.exec(line);
      if (mSubj && mSubj[1] && explicitSubject.length < 4) {
        explicitSubject.push(mSubj[1].slice(0, 140));
      }
      const mTopic = /^(?:assunto|t[oó]pico|tema)\\s*:\\s*(.+)$/i.exec(line);
      if (mTopic && mTopic[1] && explicitTopic.length < 4) {
        explicitTopic.push(mTopic[1].slice(0, 160));
      }
      if (breadcrumbs.length < 4 && (line.includes(' > ') || line.includes(' › ')) && line.length <= 220) {
        breadcrumbs.push(line);
      }
    }

    if (explicitSubject.length === 0 && document.body) {
      const walker = document.createTreeWalker(root || document.body, NodeFilter.SHOW_ELEMENT);
      let node;
      let steps = 0;
      while ((node = walker.nextNode()) && steps++ < 450 && explicitSubject.length < 3) {
        if (!isVisible(node)) continue;
        if (node.children.length > 3) continue;
        const txt = normLine(node.innerText);
        if (/^(?:mat[eé]ria|disciplina)\\s*:?$/i.test(txt)) {
          const parentTxt = normLine(node.parentElement ? node.parentElement.innerText : '');
          const cleaned = parentTxt.replace(/^(?:mat[eé]ria|disciplina)\\s*:?\\s*/i, '').trim();
          if (cleaned && cleaned.length <= 140) explicitSubject.push(cleaned);
          else if (node.nextElementSibling) {
            const sib = normLine(node.nextElementSibling.innerText);
            if (sib && sib.length <= 140) explicitSubject.push(sib);
          }
        }
      }
    }

    if (breadcrumbs.length === 0 && document.body) {
      const topLines = (document.body.innerText || '').split(/\\r?\\n/);
      for (let i = 0; i < topLines.length && i < 35; i++) {
        const line = normLine(topLines[i]);
        if (line && line.length <= 220 && (line.includes(' > ') || line.includes(' › '))) {
          breadcrumbs.push(line);
          break;
        }
      }
    }

    if (explicitSubject.length === 0 && root !== document.body && document.body) {
      const bodyLines = (document.body.innerText || '').split(/\\r?\\n/);
      for (let i = 0; i < bodyLines.length && i < 60; i++) {
        const line = normLine(bodyLines[i]);
        const mSubj = /^(?:mat[eé]ria|disciplina)\\s*:\\s*(.+)$/i.exec(line);
        if (mSubj && mSubj[1]) {
          explicitSubject.push(mSubj[1].slice(0, 140));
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
