import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle, ArrowLeft, ArrowRight, Bookmark, BookOpen, Check, CheckCircle2,
  Copy, ExternalLink, Eye, FileText, Globe, HelpCircle, Layers, ListChecks,
  RotateCcw, Scissors, Search, Sparkles, StickyNote, Trash2, Wand2, XCircle,
} from 'lucide-react';
import { useStore } from '../lib/store';
import { useWeb } from '../lib/web';
import { bridge } from '../lib/bridge';
import { loadPdf } from '../lib/pdf';
import { openFlashcardModal } from '../lib/flashcardDraft';
import { markdownToFlashcardHtml } from '../lib/fsrs';
import { ask } from '../lib/confirm';
import { dayKey, inkHex, parseJsonFromAiResponse, pct, shortDate, uid } from '../lib/util';
import type {
  EssayBanca, QuestionDifficulty, QuestionFormat,
  QuestionOption, StudyQuestion,
} from '../lib/types';
import { Collapse, Empty, Mark, Modal, Select, inkVar } from '../components/ui';
import { shouldIgnoreViewShortcut } from '../lib/uiGuards';
import { detectStudyContextFromWebSignals, resolveQuestionStudyContext, resolveValidSubjectId } from '../lib/studyDetect';
import { aggregateQuestionStats, getQuestionReviewState, questionAccuracyColor } from '../lib/questionReview';

/* ================= constantes ================= */

const BANCAS: { id: EssayBanca; name: string; shortName: string; styleHint: string }[] = [
  {
    id: 'cebraspe',
    name: 'Cebraspe (Cespe)',
    shortName: 'Cebraspe',
    styleHint: 'Cobrança rigorosa da literalidade combinada com casos práticos, inversão sutil de conceitos, troca de "vedado/permitido", "exclusivamente/preferencialmente" e prazos.',
  },
  {
    id: 'fgv',
    name: 'FGV',
    shortName: 'FGV',
    styleHint: 'Enunciados contextualizados com situações-problema e casos práticos operacionais ou administrativos, exigindo aplicação direta da norma.',
  },
  {
    id: 'aocp',
    name: 'Instituto AOCP',
    shortName: 'AOCP',
    styleHint: 'Muito frequente em concursos militares (CBM/PM). Cobra domínio literal e técnico de artigos, incisos, conceitos, classificações e exceções.',
  },
  {
    id: 'idecan',
    name: 'Idecan',
    shortName: 'Idecan',
    styleHint: 'Foco em detalhes técnicos, prazos, competências de órgãos/autoridades e distinção precisa entre conceitos semelhantes da fonte.',
  },
  {
    id: 'fcc',
    name: 'FCC',
    shortName: 'FCC',
    styleHint: 'Questões diretas e técnicas que testam o domínio completo dos dispositivos, condições, requisitos e exceções previstas no texto-base.',
  },
  {
    id: 'vunesp',
    name: 'Vunesp',
    shortName: 'Vunesp',
    styleHint: 'Enunciados objetivos focados na letra da norma/fonte, cobrando atenção a termos restritivos, prazos e atribuições.',
  },
  {
    id: 'livre',
    name: 'Geral / Outra banca',
    shortName: 'Geral',
    styleHint: 'Questões objetivas de alto nível para concursos públicos, com distratores plausíveis e fundamentação estrita no texto-fonte.',
  },
];

const getBanca = (id: EssayBanca) => BANCAS.find((b) => b.id === id) || BANCAS[0];

const FORMATS: { id: QuestionFormat; label: string; short: string }[] = [
  { id: 'mc5', label: 'Múltipla escolha (A, B, C, D, E)', short: 'A–E (5 opções)' },
  { id: 'mc4', label: 'Múltipla escolha (A, B, C, D)', short: 'A–D (4 opções)' },
  { id: 'tf', label: 'Certo ou Errado (padrão Cebraspe)', short: 'Certo / Errado' },
];

const DIFFICULTIES: { id: QuestionDifficulty; label: string }[] = [
  { id: 'facil', label: 'Fácil' },
  { id: 'media', label: 'Média' },
  { id: 'dificil', label: 'Difícil' },
];

/* ================= construtor de prompt e parser de IA ================= */

function buildQuestionsPrompt(params: {
  sourceText: string;
  sourceTitle: string;
  subjectName: string;
  topicName?: string;
  banca: EssayBanca;
  format: QuestionFormat;
  difficulty: QuestionDifficulty;
  count: number;
  focusHint?: string;
}): string {
  const bancaSpec = getBanca(params.banca);
  const diffLabel = DIFFICULTIES.find((d) => d.id === params.difficulty)?.label || 'Média';
  const formatInstruction =
    params.format === 'tf'
      ? `Formato OBRIGATÓRIO: JULGAMENTO DE ITEM (Certo ou Errado). Cada questão deve ter exatamente 2 alternativas com "id": "C" ("text": "Certo") e "id": "E" ("text": "Errado"). O campo "correctOptionId" deve ser "C" ou "E". Tanto a opção "C" quanto a opção "E" DEVEM ter o campo "explanation" preenchido explicando detalhadamente por que o item é Certo e por que não é Errado (ou vice-versa), citando o trecho exato da fonte.`
      : params.format === 'mc4'
        ? `Formato OBRIGATÓRIO: MÚLTIPLA ESCOLHA com 4 alternativas ("id": "A", "B", "C", "D"). O campo "correctOptionId" deve ser a letra correta ("A", "B", "C" ou "D"). CADA UMA das 4 alternativas DEVE ter o campo "explanation" explicando detalhadamente por que aquela alternativa específica está correta ou qual é o erro/pegadinha que a torna incorreta segundo a fonte.`
        : `Formato OBRIGATÓRIO: MÚLTIPLA ESCOLHA com 5 alternativas ("id": "A", "B", "C", "D", "E"). O campo "correctOptionId" deve ser a letra correta ("A", "B", "C", "D" ou "E"). CADA UMA das 5 alternativas DEVE ter o campo "explanation" explicando detalhadamente por que aquela alternativa específica está correta ou qual é o erro/pegadinha que a torna incorreta segundo a fonte.`;

  return `Você é um examinador sênior da banca ${bancaSpec.name}, especialista em elaborar questões inéditas de alto nível para concursos públicos.

REGRA DE OURO (FIDELIDADE TOTAL À FONTE):
Você deve elaborar ${params.count} questões inéditas baseando-se EXCLUSIVAMENTE na FONTE BASE fornecida abaixo.
- NÃO utilize conhecimentos externos que contradigam ou extrapolem a fonte.
- Crie distratores (alternativas incorretas) inteligentes e realistas no estilo da banca ${bancaSpec.name} (${bancaSpec.styleHint}).
- OBRIGATÓRIO: Explique CADA alternativa individualmente no campo "explanation" de cada opção, apontando o trecho/artigo exato da fonte e explicando qual foi a alteração/pegadinha nas alternativas erradas.

PARÂMETROS DA BATERIA DE QUESTÕES:
- Matéria: ${params.subjectName}${params.topicName ? ` · Tópico: ${params.topicName}` : ''}
- Fonte / Referência: ${params.sourceTitle || 'Texto-base fornecido pelo candidato'}
- Banca: ${bancaSpec.name}
- Nível de dificuldade: ${diffLabel}
- Quantidade: ${params.count} questões
- ${formatInstruction}
${params.focusHint?.trim() ? `- Direcionamento específico pedido pelo aluno: ${params.focusHint.trim()}` : ''}

================ FONTE BASE OBRIGATÓRIA ================
"""
${params.sourceText.trim()}
"""
========================================================

Responda APENAS com um bloco JSON válido (sem texto antes ou depois) seguindo exatamente esta estrutura:

\`\`\`json
{
  "questions": [
    {
      "stem": "<enunciado completo e claro da questão no padrão da banca ${bancaSpec.shortName}>",
      "correctOptionId": "${params.format === 'tf' ? 'C' : 'A'}",
      "sourceExcerpt": "<citação curta do artigo, parágrafo ou trecho exato da fonte usado como base>",
      "generalExplanation": "<comentário geral do professor sintetizando a regra da fonte e o raciocínio para resolver a questão>",
      "options": [
        ${
          params.format === 'tf'
            ? `{ "id": "C", "text": "Certo", "explanation": "<explicação detalhada sobre a veracidade da assertiva com base na fonte>" },
        { "id": "E", "text": "Errado", "explanation": "<explicação detalhada apontando o erro da assertiva ou por que ela não está errada segundo a fonte>" }`
            : `{ "id": "A", "text": "<texto da alternativa A>", "explanation": "<Por que a A está certa ou qual é o erro exato da A segundo a fonte>" },
        { "id": "B", "text": "<texto da alternativa B>", "explanation": "<Por que a B está certa ou qual é o erro exato da B segundo a fonte>" },
        { "id": "C", "text": "<texto da alternativa C>", "explanation": "<Por que a C está certa ou qual é o erro exato da C segundo a fonte>" },
        { "id": "D", "text": "<texto da alternativa D>", "explanation": "<Por que a D está certa ou qual é o erro exato da D segundo a fonte>" }${
          params.format === 'mc5'
            ? `,\n        { "id": "E", "text": "<texto da alternativa E>", "explanation": "<Por que a E está certa ou qual é o erro exato da E segundo a fonte>" }`
            : ''
        }`
        }
      ]
    }
  ]
}
\`\`\``;
}

/* ================= componente principal: Questões ================= */

export default function Questions({
  embedded = false,
  scopeSubjectId,
  scopeTopicId,
}: {
  embedded?: boolean;
  scopeSubjectId?: string;
  scopeTopicId?: string;
} = {}) {
  const allQuestions = useStore((s) => s.data.questions) || [];
  const allQuestionLogs = useStore((s) => s.data.questionLogs) || [];
  const subjects = useStore((s) => s.data.subjects);
  const questionJump = useStore((s) => s.questionJump);
  const questionsFilterIntent = useStore((s) => s.questionsFilterIntent);
  const minuteTick = useStore((s) => Math.floor(s.now / 60000));
  const today = useMemo(() => dayKey(minuteTick * 60000 + 59999), [minuteTick]);
  const { addQuestions, answerQuestion, updateQuestion, removeQuestion, resetQuestionAttempts, clearQuestionsFilterIntent, notify } = useStore.getState();

  const isTopicScoped = Boolean(scopeSubjectId && scopeTopicId);
  const questions = useMemo(() => {
    if (scopeSubjectId && scopeTopicId) {
      return allQuestions.filter((item) => item.subjectId === scopeSubjectId && item.topicId === scopeTopicId);
    }
    if (scopeSubjectId) {
      return allQuestions.filter((item) => item.subjectId === scopeSubjectId);
    }
    return allQuestions;
  }, [allQuestions, scopeSubjectId, scopeTopicId]);

  const scopedLogs = useMemo(() => {
    if (scopeSubjectId && scopeTopicId) {
      return allQuestionLogs.filter((l) => l.subjectId === scopeSubjectId && l.topicId === scopeTopicId);
    }
    if (scopeSubjectId) {
      return allQuestionLogs.filter((l) => l.subjectId === scopeSubjectId);
    }
    return allQuestionLogs;
  }, [allQuestionLogs, scopeSubjectId, scopeTopicId]);

  const [genOpen, setGenOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'caderno' | 'lista'>('caderno');
  const [activeIndex, setActiveIndex] = useState(0);

  // Filtros
  const [statusFilter, setStatusFilter] = useState<'all' | 'review-due' | 'unanswered' | 'correct' | 'wrong' | 'bookmarked'>('all');
  const [subjectFilter, setSubjectFilter] = useState<string>('all');
  const [bancaFilter, setBancaFilter] = useState<string>('all');
  const [aiFilter, setAiFilter] = useState<string>('all');
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!questionsFilterIntent) return;
    setStatusFilter(questionsFilterIntent.status);
    setSubjectFilter('all');
    setBancaFilter('all');
    setAiFilter('all');
    setQ('');
    setActiveIndex(0);
    clearQuestionsFilterIntent();
  }, [questionsFilterIntent, clearQuestionsFilterIntent]);

  // Estatísticas globais do histórico (banco + registradas no navegador)
  const stats = useMemo(() => {
    let resolvedQuestions = 0;
    let lastCorrectCount = 0;
    let lastWrongCount = 0;
    let dueTodayCount = 0;

    for (const item of questions) {
      const atts = item.attempts || [];
      if (atts.length > 0) {
        resolvedQuestions++;
        const last = atts[atts.length - 1];
        if (last.correct) lastCorrectCount++;
        else lastWrongCount++;
      }
      if (getQuestionReviewState(item, today).isDueToday) {
        dueTodayCount++;
      }
    }

    const agg = aggregateQuestionStats(questions, scopedLogs);
    const webLoggedTotal = scopedLogs.reduce((acc, l) => acc + Math.max(0, Math.round(l.total || 0)), 0);
    const totalAttempts = agg.overall.total;
    const totalHits = agg.overall.correct;
    const totalMisses = totalAttempts - totalHits;
    const hitRate = agg.overall.pct ?? 0;

    return {
      total: questions.length,
      resolvedQuestions,
      unanswered: questions.length - resolvedQuestions,
      lastCorrectCount,
      lastWrongCount,
      dueTodayCount,
      webLoggedTotal,
      totalAttempts,
      totalHits,
      totalMisses,
      hitRate,
    };
  }, [questions, scopedLogs, today]);

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    return questions.filter((item) => {
      const atts = item.attempts || [];
      const last = atts[atts.length - 1];
      if (statusFilter === 'review-due' && !getQuestionReviewState(item, today).isDueToday) return false;
      if (statusFilter === 'unanswered' && atts.length > 0) return false;
      if (statusFilter === 'correct' && (!last || !last.correct)) return false;
      if (statusFilter === 'wrong' && (!last || last.correct)) return false;
      if (statusFilter === 'bookmarked' && !item.bookmarked) return false;
      if (subjectFilter !== 'all') {
        if (subjectFilter.startsWith('custom:')) {
          if (item.customSubject !== subjectFilter.slice(7)) return false;
        } else if (item.subjectId !== subjectFilter) {
          return false;
        }
      }
      if (bancaFilter !== 'all' && item.banca !== bancaFilter) return false;
      if (aiFilter !== 'all' && item.aiSource !== aiFilter) return false;
      if (query) {
        const hay = `${item.stem} ${item.sourceTitle || ''} ${item.generalExplanation || ''} ${item.customSubject || ''}`.toLowerCase();
        if (!hay.includes(query)) return false;
      }
      return true;
    });
  }, [questions, statusFilter, subjectFilter, bancaFilter, aiFilter, q, today]);

  useEffect(() => {
    if (!questionJump) return;
    const targetIdx = questions.findIndex((x) => x.id === questionJump.id);
    if (targetIdx < 0) return;
    setStatusFilter('all');
    setSubjectFilter('all');
    setBancaFilter('all');
    setAiFilter('all');
    setQ('');
    setViewMode('caderno');
    setActiveIndex(targetIdx);
  }, [questionJump, questions]);

  useEffect(() => {
    const hasFilter = statusFilter !== 'all' || subjectFilter !== 'all' || bancaFilter !== 'all' || aiFilter !== 'all' || Boolean(q);
    if (!hasFilter) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || genOpen) return;
      if (shouldIgnoreViewShortcut(e.target, { blockWhenDrawerOpen: true })) return;
      setStatusFilter('all');
      setSubjectFilter('all');
      setBancaFilter('all');
      setAiFilter('all');
      setQ('');
      setActiveIndex(0);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [statusFilter, subjectFilter, bancaFilter, aiFilter, q, genOpen]);

  useEffect(() => {
    if (activeIndex >= filtered.length) {
      setActiveIndex(Math.max(0, filtered.length - 1));
    }
  }, [filtered.length, activeIndex]);

  useEffect(() => {
    const cur = filtered[activeIndex];
    const filterId = subjectFilter !== 'all'
      ? (subjectFilter.startsWith('custom:')
          ? detectStudyContextFromWebSignals({ explicitSubject: [subjectFilter.slice(7)] }, subjects).subjectId
          : resolveValidSubjectId(subjectFilter, subjects))
      : undefined;
    const id =
      resolveValidSubjectId(scopeSubjectId, subjects)
      || filterId
      || resolveQuestionStudyContext(cur, subjects).subjectId;
    if (id) useStore.getState().reportStudySubject(id);
  }, [scopeSubjectId, subjectFilter, filtered, activeIndex, subjects]);

  const subjectBreakdown = useMemo(() => {
    const map = new Map<string, { key: string; name: string; ink?: typeof subjects[number]['ink']; total: number; resolved: number; hits: number; attempts: number }>();
    for (const item of questions) {
      const subj = item.subjectId ? subjects.find((s) => s.id === item.subjectId) : undefined;
      const key = subj ? subj.id : item.customSubject ? `custom:${item.customSubject}` : '';
      if (!key) continue;
      const cur = map.get(key) || {
        key,
        name: subj ? subj.name : item.customSubject!,
        ink: subj?.ink,
        total: 0,
        resolved: 0,
        hits: 0,
        attempts: 0,
      };
      cur.total++;
      const atts = item.attempts || [];
      if (atts.length > 0) cur.resolved++;
      for (const a of atts) {
        cur.attempts++;
        if (a.correct) cur.hits++;
      }
      map.set(key, cur);
    }
    for (const log of scopedLogs) {
      if (!log.subjectId) continue;
      const subj = subjects.find((s) => s.id === log.subjectId);
      if (!subj) continue;
      const tot = Math.max(0, Math.round(log.total || 0));
      if (tot <= 0) continue;
      const hit = Math.max(0, Math.min(tot, Math.round(log.correct || 0)));
      const cur = map.get(subj.id) || {
        key: subj.id,
        name: subj.name,
        ink: subj.ink,
        total: 0,
        resolved: 0,
        hits: 0,
        attempts: 0,
      };
      cur.attempts += tot;
      cur.hits += hit;
      map.set(subj.id, cur);
    }
    return [...map.values()].sort((a, b) => (b.total + b.attempts) - (a.total + a.attempts));
  }, [questions, scopedLogs, subjects]);

  const customSubjectsList = useMemo(() => {
    const s = new Set<string>();
    for (const item of questions) {
      if (item.customSubject && !item.subjectId) s.add(item.customSubject);
    }
    return [...s];
  }, [questions]);

  const currentQuestion = filtered[activeIndex] || null;

  return (
    <div className={embedded ? 'q-page q-embedded' : 'page q-page'}>
      {embedded ? (
        <div className="q-emb-bar">
          <div className="q-emb-meta num">
            <span><b>{stats.total}</b> {stats.total === 1 ? 'questão' : 'questões'}</span>
            {stats.totalAttempts > 0 && (
              <>
                <span className="sep">·</span>
                <span style={{ color: questionAccuracyColor(stats.hitRate) }}><b>{stats.hitRate}%</b> acerto</span>
              </>
            )}
            {stats.dueTodayCount > 0 && (
              <>
                <span className="sep">·</span>
                <span style={{ color: 'var(--amber)' }}><b>{stats.dueTodayCount}</b> para revisar hoje</span>
              </>
            )}
            {stats.unanswered > 0 && (
              <>
                <span className="sep">·</span>
                <span>{stats.unanswered} {stats.unanswered === 1 ? 'inédita' : 'inéditas'}</span>
              </>
            )}
          </div>
          <div className="actions">
            {stats.dueTodayCount > 0 && (
              <button
                className={`btn sm${statusFilter === 'review-due' ? ' primary' : ''}`}
                onClick={() => {
                  setStatusFilter(statusFilter === 'review-due' ? 'all' : 'review-due');
                  setActiveIndex(0);
                }}
              >
                <RotateCcw />Para revisar hoje ({stats.dueTodayCount})
              </button>
            )}
            {stats.lastWrongCount > 0 && (
              <button
                className={`btn sm${statusFilter === 'wrong' ? ' primary' : ''}`}
                onClick={() => {
                  setStatusFilter(statusFilter === 'wrong' ? 'all' : 'wrong');
                  setActiveIndex(0);
                }}
              >
                <XCircle />Caderno de erros ({stats.lastWrongCount})
              </button>
            )}
            <button className="btn sm primary" onClick={() => setGenOpen(true)}>
              <Sparkles />Gerar questões
            </button>
          </div>
        </div>
      ) : (
        <div className="page-head">
          <div>
            <h1>Questões</h1>
            <p>Envie qualquer lei seca, norma técnica ou PDF como fonte para o Gemini ou o Claude criarem questões interativas com explicação alternativa por alternativa.</p>
          </div>
          <div className="actions">
            {stats.dueTodayCount > 0 && (
              <button
                className={`btn${statusFilter === 'review-due' ? ' primary' : ''}`}
                onClick={() => {
                  setStatusFilter(statusFilter === 'review-due' ? 'all' : 'review-due');
                  setActiveIndex(0);
                }}
                title="Questões erradas agendadas para revisão hoje (ciclo de 1, 3, 7 e 15 dias)"
              >
                <RotateCcw />Para revisar hoje ({stats.dueTodayCount})
              </button>
            )}
            {stats.lastWrongCount > 0 && (
              <button
                className={`btn${statusFilter === 'wrong' ? ' primary' : ''}`}
                onClick={() => {
                  setStatusFilter(statusFilter === 'wrong' ? 'all' : 'wrong');
                  setActiveIndex(0);
                }}
                title="Filtrar apenas questões que você errou na última tentativa"
              >
                <XCircle />Caderno de erros ({stats.lastWrongCount})
              </button>
            )}
            <button className="btn primary" onClick={() => setGenOpen(true)}>
              <Sparkles />Gerar questões pela fonte
            </button>
          </div>
        </div>
      )}

      {/* KPIs de histórico de questões */}
      {!isTopicScoped && (
      <section className="kpis q-kpis" aria-label="Histórico e desempenho em questões">
        <div className="kpi">
          <div className="k-label">Questões no banco</div>
          <div className="k-value num">
            {stats.total}
            <small>{stats.resolvedQuestions} {stats.resolvedQuestions === 1 ? 'resolvida' : 'resolvidas'}</small>
          </div>
          <div className="k-sub">
            {stats.dueTodayCount > 0
              ? `${stats.dueTodayCount} ${stats.dueTodayCount === 1 ? 'questão para revisar hoje' : 'questões para revisar hoje'}`
              : stats.unanswered > 0
                ? `${stats.unanswered} ${stats.unanswered === 1 ? 'inédita pendente' : 'inéditas pendentes'}`
                : stats.total > 0
                  ? 'Todas as questões já foram resolvidas'
                  : 'Gere seu primeiro caderno a partir de uma fonte'}
          </div>
        </div>

        <div className="kpi">
          <div className="k-label">Aproveitamento geral</div>
          <div
            className="k-value num"
            style={{ color: stats.totalAttempts > 0 ? questionAccuracyColor(stats.hitRate) : undefined }}
          >
            {stats.totalAttempts > 0 ? <>{stats.hitRate}<small style={{ color: 'inherit' }}>%</small></> : '—'}
          </div>
          <div className={`goal${stats.hitRate > 80 ? ' met' : ''}`}>
            <i style={{ width: `${Math.min(100, stats.hitRate)}%`, background: stats.totalAttempts > 0 ? questionAccuracyColor(stats.hitRate) : undefined }} />
          </div>
          <div className="k-sub num">
            {stats.totalAttempts > 0
              ? `${stats.totalHits} ${stats.totalHits === 1 ? 'acerto' : 'acertos'} · ${stats.totalMisses} ${stats.totalMisses === 1 ? 'erro' : 'erros'}${stats.webLoggedTotal > 0 ? ` (${stats.webLoggedTotal} do navegador)` : ''}`
              : 'Responda questões para registrar sua precisão'}
          </div>
        </div>

        <div className="kpi">
          <div className="k-label">Balanço atual do banco</div>
          <div className="k-value num" style={{ display: 'flex', alignItems: 'baseline', gap: 14 }}>
            <span style={{ color: 'var(--go)' }}>{stats.lastCorrectCount} <small style={{ color: 'var(--text-3)' }}>acertos</small></span>
            <span style={{ color: 'var(--red)' }}>{stats.lastWrongCount} <small style={{ color: 'var(--text-3)' }}>erros</small></span>
          </div>
          <div className="k-sub">
            {stats.resolvedQuestions > 0 ? (
              <button
                className="link"
                onClick={async () => {
                  const ok = await ask('Zerar histórico de tentativas das questões filtradas?', {
                    text: 'As questões continuam salvas no banco, mas os registros de certo/errado serão limpos para você refazer do zero.',
                    action: 'Zerar tentativas',
                    danger: true,
                  });
                  if (ok) {
                    resetQuestionAttempts(filtered.map((x) => x.id));
                    notify('Tentativas zeradas para refazer o caderno.');
                  }
                }}
              >
                Refazer caderno do zero
              </button>
            ) : (
              'Histórico salvo por questão e por matéria'
            )}
          </div>
        </div>
      </section>
      )}

      {questions.length === 0 ? (
        <Empty
          icon={<HelpCircle size={20} />}
          title={isTopicScoped ? 'Nenhuma questão neste assunto ainda' : 'Seu banco de questões está vazio'}
          text={isTopicScoped
            ? 'Gere questões comentadas pelo Gemini ou Claude usando um resumo, lei seca ou páginas de um PDF — elas já ficam vinculadas direto a este assunto.'
            : 'Tem uma matéria, lei estadual ou norma de bombeiros com poucas questões nos sites? Cole o texto ou extraia páginas de um PDF do Vértice e gere questões comentadas pelo Gemini ou pelo Claude.'}
        >
          <button className="btn primary" onClick={() => setGenOpen(true)}>
            <Sparkles />Gerar questões com Gemini ou Claude
          </button>
        </Empty>
      ) : (
        <div className="q-workspace">
          {!isTopicScoped && subjectBreakdown.length > 1 && (
            <section className="q-subj-strip" aria-label="Desempenho por matéria">
              <div className="sec-row" style={{ marginBottom: 8 }}>
                <span className="q-subj-strip-title">Desempenho por matéria</span>
                <span className="aside">
                  {subjectFilter !== 'all' ? 'clique novamente para limpar (Esc)' : 'clique numa matéria para filtrar o caderno'}
                </span>
              </div>
              <div className="q-subj-cards">
                {subjectBreakdown.map((sb) => {
                  const rate = sb.attempts > 0 ? pct(sb.hits, sb.attempts) : null;
                  const on = subjectFilter === sb.key;
                  const dim = subjectFilter !== 'all' && !on;
                  return (
                    <button
                      key={sb.key}
                      type="button"
                      className={`q-subj-card${on ? ' on' : ''}${dim ? ' dim' : ''}`}
                      aria-pressed={on}
                      onClick={() => {
                        setSubjectFilter((cur) => (cur === sb.key ? 'all' : sb.key));
                        setActiveIndex(0);
                      }}
                    >
                      <div className="q-subj-card-top">
                        <i className="dot" style={sb.ink ? inkVar(sb.ink) : undefined} />
                        <span className="q-subj-card-name">{sb.name}</span>
                        <b className="num" style={{ color: rate !== null ? questionAccuracyColor(rate) : 'var(--text-3)' }}>
                          {rate !== null ? `${rate}%` : '—'}
                        </b>
                      </div>
                      <div className="q-subj-bar">
                        <i style={{ width: `${rate ?? 0}%`, background: rate !== null ? questionAccuracyColor(rate) : 'var(--line-2)' }} />
                      </div>
                      <div className="q-subj-card-sub num">
                        {sb.total > 0
                          ? `${sb.resolved}/${sb.total} ${sb.total === 1 ? 'questão' : 'questões'}`
                          : `${sb.attempts} ${sb.attempts === 1 ? 'registrada' : 'registradas'}`}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>
          )}
          {/* Barra de filtros estilo plataforma de questões */}
          <div className="q-filter-bar">
            <div className="seg q-status-seg" role="group" aria-label="Status das questões">
              <button aria-pressed={statusFilter === 'all'} onClick={() => { setStatusFilter('all'); setActiveIndex(0); }}>
                Todas<span className="count">{questions.length}</span>
              </button>
              <button aria-pressed={statusFilter === 'review-due'} onClick={() => { setStatusFilter('review-due'); setActiveIndex(0); }}>
                Para revisar hoje<span className="count">{stats.dueTodayCount}</span>
              </button>
              <button aria-pressed={statusFilter === 'unanswered'} onClick={() => { setStatusFilter('unanswered'); setActiveIndex(0); }}>
                Não resolvidas<span className="count">{stats.unanswered}</span>
              </button>
              <button aria-pressed={statusFilter === 'correct'} onClick={() => { setStatusFilter('correct'); setActiveIndex(0); }}>
                Acertos<span className="count">{stats.lastCorrectCount}</span>
              </button>
              <button aria-pressed={statusFilter === 'wrong'} onClick={() => { setStatusFilter('wrong'); setActiveIndex(0); }}>
                Erros<span className="count">{stats.lastWrongCount}</span>
              </button>
              <button aria-pressed={statusFilter === 'bookmarked'} onClick={() => { setStatusFilter('bookmarked'); setActiveIndex(0); }}>
                Favoritas<span className="count">{questions.filter((x) => x.bookmarked).length}</span>
              </button>
            </div>

            <div className="q-filter-controls">
              <div className="q-search">
                <Search size={14} />
                <input
                  className="field"
                  placeholder="Buscar enunciado, lei ou fonte…"
                  value={q}
                  onChange={(e) => { setQ(e.target.value); setActiveIndex(0); }}
                />
              </div>

              <Select
                value={subjectFilter}
                onChange={(val) => { setSubjectFilter(val); setActiveIndex(0); }}
                ariaLabel="Filtrar por matéria"
                options={[
                  { value: 'all', label: 'Todas as matérias' },
                  ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                  ...customSubjectsList.map((c) => ({ value: `custom:${c}`, label: c })),
                ]}
              />

              <Select
                value={bancaFilter}
                onChange={(val) => { setBancaFilter(val); setActiveIndex(0); }}
                ariaLabel="Filtrar por banca"
                options={[
                  { value: 'all', label: 'Todas as bancas' },
                  ...BANCAS.map((b) => ({ value: b.id, label: b.shortName })),
                ]}
              />

              <Select
                value={aiFilter}
                onChange={(val) => { setAiFilter(val); setActiveIndex(0); }}
                ariaLabel="Filtrar por IA"
                options={[
                  { value: 'all', label: 'Gemini + Claude' },
                  { value: 'gemini', label: 'Geradas pelo Gemini' },
                  { value: 'claude', label: 'Geradas pelo Claude' },
                ]}
              />

              <div className="seg" role="group" aria-label="Modo de visualização">
                <button aria-pressed={viewMode === 'caderno'} onClick={() => setViewMode('caderno')} title="Uma questão por vez">
                  Caderno
                </button>
                <button aria-pressed={viewMode === 'lista'} onClick={() => setViewMode('lista')} title="Lista vertical com todas">
                  Lista
                </button>
              </div>
            </div>
          </div>

          {filtered.length === 0 ? (
            <Empty
              icon={<ListChecks size={20} />}
              title="Nenhuma questão neste filtro"
              text="Altere os filtros acima ou gere uma nova bateria de questões a partir da sua fonte."
            />
          ) : viewMode === 'caderno' ? (
            <div className="q-notebook">
              {/* Índice numérico de questões estilo TecConcursos / Qconcursos */}
              <div className="q-nav-strip">
                <div className="q-pills">
                  {filtered.map((item, idx) => {
                    const last = item.attempts?.[item.attempts.length - 1];
                    const cls = [
                      'q-pill num',
                      idx === activeIndex ? 'current' : '',
                      last ? (last.correct ? 'hit' : 'miss') : '',
                    ].filter(Boolean).join(' ');
                    return (
                      <button
                        key={item.id}
                        className={cls}
                        onClick={() => setActiveIndex(idx)}
                        title={`Questão ${idx + 1}${last ? (last.correct ? ' (Acertou)' : ' (Errou)') : ' (Não resolvida)'}`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
                <div className="q-nav-arrows">
                  <span className="faint num" style={{ fontSize: 12.5, marginRight: 6 }}>
                    Questão {activeIndex + 1} de {filtered.length}
                  </span>
                  <button
                    className="btn"
                    disabled={activeIndex <= 0}
                    onClick={() => setActiveIndex((i) => Math.max(0, i - 1))}
                  >
                    <ArrowLeft />Anterior
                  </button>
                  <button
                    className="btn"
                    disabled={activeIndex >= filtered.length - 1}
                    onClick={() => setActiveIndex((i) => Math.min(filtered.length - 1, i + 1))}
                  >
                    Próxima<ArrowRight />
                  </button>
                </div>
              </div>

              {currentQuestion && (
                <QuestionRunnerCard
                  key={currentQuestion.id}
                  question={currentQuestion}
                  index={activeIndex}
                  total={filtered.length}
                  onAnswer={(optId, elim) => answerQuestion(currentQuestion.id, optId, elim)}
                  onUpdate={(patch) => updateQuestion(currentQuestion.id, patch)}
                  onDelete={async () => {
                    if (await ask('Excluir esta questão do banco?', { action: 'Excluir questão', danger: true })) {
                      removeQuestion(currentQuestion.id);
                    }
                  }}
                  onNext={activeIndex < filtered.length - 1 ? () => setActiveIndex((i) => i + 1) : undefined}
                />
              )}
            </div>
          ) : (
            <div className="q-list-feed">
              {filtered.map((item, idx) => (
                <QuestionRunnerCard
                  key={item.id}
                  question={item}
                  index={idx}
                  total={filtered.length}
                  onAnswer={(optId, elim) => answerQuestion(item.id, optId, elim)}
                  onUpdate={(patch) => updateQuestion(item.id, patch)}
                  onDelete={async () => {
                    if (await ask('Excluir esta questão do banco?', { action: 'Excluir questão', danger: true })) {
                      removeQuestion(item.id);
                    }
                  }}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {genOpen && (
        <GenerateQuestionsModal
          defaultSubjectId={scopeSubjectId}
          defaultTopicId={scopeTopicId}
          onCreated={(items) => {
            addQuestions(items);
            setStatusFilter('all');
            setActiveIndex(0);
            setGenOpen(false);
            notify(`${items.length} ${items.length === 1 ? 'questão adicionada' : 'questões adicionadas'} ao seu caderno!`);
          }}
          onClose={() => setGenOpen(false)}
        />
      )}
    </div>
  );
}

/* ================= cartão interativo de questão (estilo site de questões) ================= */

function QuestionRunnerCard({
  question,
  index,
  total,
  onAnswer,
  onUpdate,
  onDelete,
  onNext,
}: {
  question: StudyQuestion;
  index: number;
  total: number;
  onAnswer: (selectedOptionId: string, eliminatedIds?: string[]) => boolean;
  onUpdate: (patch: Partial<StudyQuestion>) => void;
  onDelete: () => void;
  onNext?: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const subject = subjects.find((s) => s.id === question.subjectId);
  const topic = subject?.topics.find((t) => t.id === question.topicId);
  const banca = getBanca(question.banca);
  const today = dayKey();
  const reviewState = getQuestionReviewState(question, today);

  const attempts = question.attempts || [];
  const lastAttempt = attempts[attempts.length - 1] || null;
  const startFreshForDueReview = Boolean(
    reviewState.isDueToday && lastAttempt && dayKey(lastAttempt.answeredAt) < today,
  );

  const [selectedId, setSelectedId] = useState<string>(startFreshForDueReview ? '' : (lastAttempt?.selectedOptionId || ''));
  const [eliminated, setEliminated] = useState<Set<string>>(() => new Set(startFreshForDueReview ? [] : (lastAttempt?.eliminatedIds || [])));
  const [submittedResult, setSubmittedResult] = useState<{ chosenId: string; correct: boolean } | null>(() =>
    (!startFreshForDueReview && lastAttempt) ? { chosenId: lastAttempt.selectedOptionId, correct: lastAttempt.correct } : null,
  );
  const [showExplanations, setShowExplanations] = useState<boolean>(!startFreshForDueReview && !!lastAttempt);
  const [showSource, setShowSource] = useState<boolean>(false);
  const [showNote, setShowNote] = useState<boolean>(!!question.userNote);
  const [noteDraft, setNoteDraft] = useState<string>(question.userNote || '');

  const toggleEliminate = (optId: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setEliminated((prev) => {
      const next = new Set(prev);
      if (next.has(optId)) next.delete(optId);
      else {
        next.add(optId);
        if (selectedId === optId) setSelectedId('');
      }
      return next;
    });
  };

  const handleConfirmAnswer = () => {
    if (!selectedId) return;
    const isCorrect = onAnswer(selectedId, [...eliminated]);
    setSubmittedResult({ chosenId: selectedId, correct: isCorrect });
    setShowExplanations(true);
  };

  const handleRetryHere = () => {
    setSelectedId('');
    setEliminated(new Set());
    setSubmittedResult(null);
    setShowExplanations(false);
  };

  const hitsCount = attempts.filter((a) => a.correct).length;
  const missesCount = attempts.length - hitsCount;
  const code = `Q${question.id.slice(-4).toUpperCase()}`;
  const aiLabel = question.aiSource === 'gemini' ? 'Gemini' : question.aiSource === 'claude' ? 'Claude' : 'Fonte local';
  const diffLabel = DIFFICULTIES.find((d) => d.id === question.difficulty)?.label || 'Média';

  return (
    <article className="q-card" aria-label={`Questão ${index + 1}`}>
      {/* Cabeçalho estilo site de questões */}
      <header className="q-card-head">
        <div className="q-meta-left">
          <span className="q-code num">#{index + 1} · {code}</span>
          <span className="q-badge banca">{banca.shortName}</span>
          {subject ? (
            <span className="q-subj-tag" style={inkVar(subject.ink)}>
              <Mark ink={subject.ink} progress={1}>{subject.name}</Mark>
              {topic && <span className="q-topic-name"> · {topic.title}</span>}
            </span>
          ) : question.customSubject ? (
            <span className="q-badge">{question.customSubject}</span>
          ) : null}
          <span className={`q-badge ai-${question.aiSource}`}>{aiLabel}</span>
          <span className="q-badge">{diffLabel}</span>
          {reviewState.isDueToday ? (
            <span
              className="q-badge num"
              style={{ color: 'var(--amber)', borderColor: 'color-mix(in srgb, var(--amber) 45%, transparent)' }}
              title="Agendada para revisar hoje (ciclo 1, 3, 7 e 15 dias)"
            >
              Revisar hoje · {reviewState.intervalDays}d
            </span>
          ) : reviewState.stage !== null && reviewState.daysUntilDue !== null ? (
            <span
              className="q-badge num"
              title={`Próxima revisão em ${reviewState.dueDay} (etapa de ${reviewState.intervalDays} dias)`}
            >
              Revisão em {reviewState.daysUntilDue} {reviewState.daysUntilDue === 1 ? 'dia' : 'dias'} ({reviewState.intervalDays}d)
            </span>
          ) : null}
          {question.sourceTitle && (
            <span className="q-source-ref" title={question.sourceTitle}>
              <BookOpen size={12} />{question.sourceTitle}
            </span>
          )}
        </div>

        <div className="q-meta-right">
          {attempts.length > 0 && (
            <span className={`q-history-pill num ${lastAttempt?.correct ? 'hit' : 'miss'}`}>
              {lastAttempt?.correct ? <CheckCircle2 size={13} /> : <XCircle size={13} />}
              {hitsCount}C / {missesCount}E · {shortDate(dayKey(lastAttempt!.answeredAt))}
            </span>
          )}
          {question.sourceExcerpt && (
            <button
              className={`icon-btn sm${showSource ? ' active-tool' : ''}`}
              onClick={() => setShowSource((v) => !v)}
              title="Ver trecho da fonte-base"
              aria-label="Ver trecho da fonte-base"
            >
              <FileText />
            </button>
          )}
          <button
            className={`icon-btn sm${showNote || question.userNote ? ' active-tool' : ''}`}
            onClick={() => setShowNote((v) => !v)}
            title="Anotação pessoal / bizu nesta questão"
            aria-label="Anotação pessoal"
          >
            <StickyNote />
          </button>
          <button
            className="icon-btn sm"
            onClick={() => {
              const correctOpt = question.options.find((o) => o.id === question.correctOptionId);
              const backParts = [
                correctOpt ? `<b>Gabarito (${correctOpt.id}):</b> ${correctOpt.text}` : '',
                question.generalExplanation ? markdownToFlashcardHtml(question.generalExplanation) : '',
                correctOpt?.explanation ? markdownToFlashcardHtml(correctOpt.explanation) : '',
              ].filter(Boolean);
              openFlashcardModal({
                front: markdownToFlashcardHtml(question.stem),
                back: backParts.join('<br><br>'),
                extra: question.userNote ? markdownToFlashcardHtml(question.userNote) : undefined,
                aiSourceText: `${question.stem}\n\nGabarito: ${correctOpt?.text || question.correctOptionId}\n${question.generalExplanation || ''}`,
                subjectId: question.subjectId,
                topicId: question.topicId,
                source: { kind: 'question', id: question.id, title: question.sourceTitle || 'Questão' },
              });
            }}
            title="Transformar questão em flashcard"
            aria-label="Transformar questão em flashcard"
          >
            <Layers />
          </button>
          <button
            className={`icon-btn sm${question.bookmarked ? ' bookmarked' : ''}`}
            onClick={() => onUpdate({ bookmarked: !question.bookmarked })}
            title={question.bookmarked ? 'Remover de revisão' : 'Guardar para revisão'}
            aria-label="Marcar para revisão"
          >
            <Bookmark />
          </button>
          <button className="icon-btn sm" onClick={onDelete} title="Excluir questão" aria-label="Excluir questão">
            <Trash2 />
          </button>
        </div>
      </header>

      {/* Gaveta com o trecho exato da fonte enviado à IA */}
      <Collapse open={Boolean(showSource && question.sourceExcerpt)}>
        <div className="q-source-drawer">
          <b>Trecho da fonte-base ({question.sourceTitle || 'Fonte'}):</b>
          <p>{question.sourceExcerpt}</p>
        </div>
      </Collapse>

      {/* Enunciado da questão */}
      <div className="q-stem">
        {question.stem.split('\n').map((line, i) => (
          <p key={i}>{line}</p>
        ))}
      </div>

      {/* Lista de alternativas interativas com botão de riscar ("tesoura") */}
      <div className="q-options" role="radiogroup" aria-label="Alternativas">
        {question.options.map((opt) => {
          const isSelected = selectedId === opt.id;
          const isEliminated = eliminated.has(opt.id);
          const isCorrectOption = opt.id.trim().toUpperCase() === question.correctOptionId.trim().toUpperCase();
          const showResult = !!submittedResult || showExplanations;

          const cls = [
            'q-option',
            isSelected ? 'selected' : '',
            isEliminated ? 'eliminated' : '',
            showResult && isCorrectOption ? 'correct' : '',
            showResult && isSelected && !isCorrectOption ? 'wrong' : '',
          ].filter(Boolean).join(' ');

          return (
            <div key={opt.id} className={cls}>
              <button
                type="button"
                className="q-option-main"
                onClick={() => {
                  if (submittedResult) return;
                  if (isEliminated) {
                    setEliminated((prev) => {
                      const next = new Set(prev);
                      next.delete(opt.id);
                      return next;
                    });
                  }
                  setSelectedId(opt.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  if (!submittedResult) toggleEliminate(opt.id, e);
                }}
              >
                <span className="q-opt-letter num">{opt.id}</span>
                <span className="q-opt-text">{opt.text}</span>
              </button>

              {!submittedResult && (
                <button
                  type="button"
                  className={`icon-btn sm q-cut-btn${isEliminated ? ' on' : ''}`}
                  onClick={(e) => toggleEliminate(opt.id, e)}
                  title={isEliminated ? 'Restaurar alternativa' : 'Riscar/eliminar alternativa (ou clique com botão direito)'}
                  aria-label={isEliminated ? 'Restaurar alternativa' : 'Eliminar alternativa'}
                >
                  <Scissors size={13} />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Barra de ação da questão */}
      <div className="q-card-actions">
        {!submittedResult ? (
          <button
            className="btn primary"
            disabled={!selectedId}
            onClick={handleConfirmAnswer}
          >
            <Check />Responder
          </button>
        ) : (
          <button className="btn" onClick={handleRetryHere} title="Limpar marcação na tela para responder de novo (o histórico continua salvo)">
            <RotateCcw />Tentar novamente
          </button>
        )}

        <button
          className="btn ghost"
          onClick={() => setShowExplanations((v) => !v)}
        >
          <Eye />{showExplanations ? 'Ocultar comentários' : 'Ver gabarito e explicação de cada alternativa'}
        </button>

        {submittedResult && onNext && (
          <button className="btn primary" style={{ marginLeft: 'auto' }} onClick={onNext}>
            Próxima questão ({index + 2}/{total})<ArrowRight />
          </button>
        )}
      </div>

      {/* Campo de anotação pessoal do aluno na questão */}
      <Collapse open={showNote}>
        <div className="q-note-box">
          <label className="label">Minha anotação / mnemônico nesta questão</label>
          <textarea
            className="field"
            rows={2}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            onBlur={() => onUpdate({ userNote: noteDraft.trim() || undefined })}
            placeholder="Anote aqui o artigo, pegadinha ou resumo para não esquecer…"
          />
        </div>
      </Collapse>

      {/* Gabarito comentado e explicação detalhada de CADA alternativa */}
      <Collapse open={showExplanations}>
        <div className="q-explanations">
          {submittedResult ? (
            <div className={`q-result-banner ${submittedResult.correct ? 'hit' : 'miss'}`}>
              {submittedResult.correct ? (
                <>
                  <CheckCircle2 size={18} />
                  <div>
                    <b>Você acertou! Gabarito: Alternativa {question.correctOptionId}</b>
                    <span>Resposta registrada no seu histórico de acertos.</span>
                  </div>
                </>
              ) : (
                <>
                  <AlertCircle size={18} />
                  <div>
                    <b>Você errou. Você marcou {submittedResult.chosenId} · Gabarito oficial: {question.correctOptionId}</b>
                    <span>Confira abaixo a explicação detalhada de cada alternativa segundo a sua fonte.</span>
                  </div>
                </>
              )}
            </div>
          ) : (
            <div className="q-result-banner neutral">
              <CheckCircle2 size={18} />
              <div>
                <b>Gabarito oficial: Alternativa {question.correctOptionId}</b>
                <span>Explicação detalhada fundamentada na fonte.</span>
              </div>
            </div>
          )}

          {question.generalExplanation && (
            <div className="q-general-exp">
              <h4>Fundamentação geral na fonte</h4>
              <p>{question.generalExplanation}</p>
            </div>
          )}

          <div className="q-per-option-list">
            <h4>Análise de cada alternativa</h4>
            {question.options.map((opt) => {
              const isCorrect = opt.id.trim().toUpperCase() === question.correctOptionId.trim().toUpperCase();
              const isUserChoice = submittedResult?.chosenId === opt.id;
              return (
                <div key={opt.id} className={`q-opt-exp ${isCorrect ? 'is-correct' : 'is-wrong'}`}>
                  <div className="q-opt-exp-head">
                    <span className="q-opt-letter num">{opt.id}</span>
                    <span className={`q-opt-verdict ${isCorrect ? 'go' : 'err'}`}>
                      {isCorrect ? 'Alternativa correta' : 'Incorreta'}
                    </span>
                    {isUserChoice && (
                      <span className="q-opt-yours">Sua escolha</span>
                    )}
                    <span className="q-opt-summary">{opt.text}</span>
                  </div>
                  <p className="q-opt-exp-body">
                    {opt.explanation || (isCorrect
                      ? 'Alternativa em conformidade com o texto-base fornecido.'
                      : 'Alternativa em desacordo com o texto-base fornecido.')}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </Collapse>
    </article>
  );
}

/* ================= modal: gerador de questões pela fonte (Gemini & Claude) ================= */

function GenerateQuestionsModal({
  defaultSubjectId,
  defaultTopicId,
  onCreated,
  onClose,
}: {
  defaultSubjectId?: string;
  defaultTopicId?: string;
  onCreated: (items: Omit<StudyQuestion, 'id' | 'createdAt' | 'attempts'>[]) => void;
  onClose: () => void;
}) {
  const subjects = useStore((s) => s.data.subjects);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const { go, notify } = useStore.getState();

  const [aiSource, setAiSource] = useState<'gemini' | 'claude'>('gemini');
  const [subjectId, setSubjectId] = useState<string>(defaultSubjectId || subjects[0]?.id || '');
  const [topicId, setTopicId] = useState<string>(defaultTopicId || '');
  const [customSubject, setCustomSubject] = useState<string>('');
  const [sourceTitle, setSourceTitle] = useState<string>('');
  const [sourceText, setSourceText] = useState<string>('');
  const [banca, setBanca] = useState<EssayBanca>('cebraspe');
  const [format, setFormat] = useState<QuestionFormat>('mc5');
  const [difficulty, setDifficulty] = useState<QuestionDifficulty>('media');
  const [count, setCount] = useState<number>(5);
  const [focusHint, setFocusHint] = useState<string>('');

  // Extrator rápido de páginas de um Arquivo (PDF) do Vértice
  const [selectedPdfId, setSelectedPdfId] = useState<string>(pdfs[0]?.id || '');
  const [pdfStartPage, setPdfStartPage] = useState<string>('1');
  const [pdfEndPage, setPdfEndPage] = useState<string>('3');
  const [extractingPdf, setExtractingPdf] = useState<boolean>(false);
  const [showPdfPicker, setShowPdfPicker] = useState<boolean>(false);

  // Resposta da IA colada pelo usuário
  const [aiReply, setAiReply] = useState<string>('');
  const [copied, setCopied] = useState<boolean>(false);
  const [error, setError] = useState<string>('');

  const selectedSubject = subjects.find((s) => s.id === subjectId);
  const selectedTopic = selectedSubject?.topics.find((t) => t.id === topicId);
  const subjectLabel = selectedSubject?.name || customSubject.trim() || 'Matéria específica';

  const prompt = useMemo(
    () =>
      buildQuestionsPrompt({
        sourceText: sourceText || '(Cole aqui o texto da lei, norma técnica, apostila ou artigo)',
        sourceTitle: sourceTitle.trim() || subjectLabel,
        subjectName: subjectLabel,
        topicName: selectedTopic?.title,
        banca,
        format,
        difficulty,
        count,
        focusHint,
      }),
    [sourceText, sourceTitle, subjectLabel, selectedTopic?.title, banca, format, difficulty, count, focusHint],
  );

  const extractFromPdf = async () => {
    const doc = pdfs.find((p) => p.id === selectedPdfId);
    if (!doc) return;
    setExtractingPdf(true);
    setError('');
    try {
      const r = await bridge.pdfRead(doc.path);
      if (!r.ok) {
        setError('Não foi possível ler este arquivo PDF.');
        setExtractingPdf(false);
        return;
      }
      const proxy = await loadPdf(r.data.slice());
      const start = Math.max(1, Math.min(proxy.numPages, Number(pdfStartPage) || 1));
      const end = Math.max(start, Math.min(proxy.numPages, Math.min(start + 14, Number(pdfEndPage) || start)));
      const chunks: string[] = [];
      for (let p = start; p <= end; p++) {
        const page = await proxy.getPage(p);
        const content = await page.getTextContent();
        const pageText = (content.items as any[])
          .map((it) => (typeof it.str === 'string' ? it.str : ''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
        if (pageText) chunks.push(`[Página ${p}]\n${pageText}`);
      }
      proxy?.loadingTask?.destroy?.();
      if (!chunks.length) {
        setError('Essas páginas não possuem camada de texto selecionável.');
      } else {
        setSourceText((prev) => (prev.trim() ? `${prev.trim()}\n\n${chunks.join('\n\n')}` : chunks.join('\n\n')));
        if (!sourceTitle.trim()) setSourceTitle(`${doc.name} (p. ${start}–${end})`);
        if (!subjectId && doc.subjectId) {
          setSubjectId(doc.subjectId);
          setTopicId('');
        }
        setShowPdfPicker(false);
        notify(`Texto extraído das páginas ${start} a ${end} de ${doc.name}.`);
      }
    } catch {
      setError('Erro ao extrair o texto do PDF.');
    } finally {
      setExtractingPdf(false);
    }
  };

  const aiUrl = aiSource === 'gemini' ? 'https://gemini.google.com/app' : 'https://claude.ai/new';
  const aiName = aiSource === 'gemini' ? 'Gemini' : 'Claude';

  const copyPrompt = () => {
    if (!sourceText.trim()) {
      setError('Cole ou extraia primeiro a fonte-base (lei, norma, PDF ou resumo) no passo 1.');
      return false;
    }
    setError('');
    navigator.clipboard?.writeText(prompt).catch(() => {});
    setCopied(true);
    notify(`Prompt copiado! Cole (Ctrl+V) no ${aiName}.`);
    setTimeout(() => setCopied(false), 2600);
    return true;
  };

  const openAiInApp = () => {
    if (aiSource === 'gemini') {
      openAiExternal();
      return;
    }
    if (!copyPrompt()) return;
    useWeb.getState().open(aiUrl, { title: aiName });
    go('web');
  };

  const openAiExternal = () => {
    if (!copyPrompt()) return;
    bridge.external(aiUrl);
  };

  const handleImportAiResponse = () => {
    setError('');
    if (!aiReply.trim()) {
      setError(`Cole a resposta gerada pelo ${aiName} no campo abaixo.`);
      return;
    }
    const parsed = parseJsonFromAiResponse(aiReply);
    const rawList = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.questions)
        ? parsed.questions
        : null;
    if (!rawList || !rawList.length) {
      setError('Não foi possível identificar o bloco JSON das questões. Verifique se copiou a resposta completa da IA.');
      return;
    }

    const deckId = uid();
    const valid: Omit<StudyQuestion, 'id' | 'createdAt' | 'attempts'>[] = [];

    for (const item of rawList) {
      if (!item || typeof item.stem !== 'string' || !item.stem.trim()) continue;
      const rawOpts = Array.isArray(item.options) ? item.options : [];
      const options: QuestionOption[] = rawOpts
        .map((o: any, idx: number) => ({
          id: String(o?.id || ['A', 'B', 'C', 'D', 'E'][idx] || 'A').trim().toUpperCase(),
          text: String(o?.text || '').trim(),
          explanation: String(o?.explanation || o?.comment || '').trim(),
        }))
        .filter((o: QuestionOption) => o.text);

      if (options.length < 2) continue;
      const correctOptionId = String(item.correctOptionId || item.answer || options[0].id).trim().toUpperCase();

      valid.push({
        deckId,
        banca,
        format: options.length === 2 ? 'tf' : options.length === 4 ? 'mc4' : 'mc5',
        difficulty,
        aiSource,
        subjectId: subjectId || undefined,
        topicId: subjectId && topicId ? topicId : undefined,
        customSubject: !subjectId && customSubject.trim() ? customSubject.trim() : undefined,
        sourceTitle: sourceTitle.trim() || subjectLabel,
        sourceExcerpt: item.sourceExcerpt ? String(item.sourceExcerpt).trim() : undefined,
        stem: item.stem.trim(),
        options,
        correctOptionId,
        generalExplanation: String(item.generalExplanation || item.explanation || '').trim(),
      });
    }

    if (!valid.length) {
      setError('Nenhuma questão válida encontrada no JSON colado.');
      return;
    }

    onCreated(valid);
  };

  return (
    <Modal
      title="Gerar questões inéditas a partir da sua fonte"
      onClose={onClose}
      wide
      footer={(close) => (
        <>
          <button className="btn ghost" onClick={close}>Cancelar</button>
          <button className="btn primary" disabled={!aiReply.trim()} onClick={handleImportAiResponse}>
            <Check />Importar e resolver questões ({aiName})
          </button>
        </>
      )}
    >
      <div className="claude-flow">
        {/* Escolha da IA: Gemini ou Claude */}
        <div className="q-gen-ai-row">
          <div>
            <span className="label" style={{ marginBottom: 4 }}>Escolha a Inteligência Artificial</span>
            <p className="hint" style={{ margin: 0 }}>
              A IA criará questões baseadas 100% na fonte que você colar abaixo, com explicação para cada alternativa.
            </p>
          </div>
          <div className="seg" role="radiogroup" aria-label="Inteligência Artificial">
            <button
              aria-pressed={aiSource === 'gemini'}
              onClick={() => setAiSource('gemini')}
            >
              <Sparkles size={13} style={{ marginRight: 5 }} />Gemini
            </button>
            <button
              aria-pressed={aiSource === 'claude'}
              onClick={() => setAiSource('claude')}
            >
              <Wand2 size={13} style={{ marginRight: 5 }} />Claude
            </button>
          </div>
        </div>

        {/* Passo 1: Configuração da matéria, banca e fonte */}
        <div className="claude-step">
          <div className="claude-step-head">
            <b>1. Defina a matéria, o estilo da banca e envie a Fonte Base</b>
            {pdfs.length > 0 && (
              <button
                type="button"
                className="link"
                onClick={() => setShowPdfPicker((v) => !v)}
              >
                <FileText size={13} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                {showPdfPicker ? 'Fechar extrator de PDF' : 'Extrair texto de um Arquivo (PDF) do Vértice'}
              </button>
            )}
          </div>

          <Collapse open={showPdfPicker && pdfs.length > 0}>
            <div className="q-pdf-extractor">
              <div style={{ flex: 1, minWidth: 180 }}>
                <label className="label">Arquivo PDF</label>
                <Select
                  value={selectedPdfId}
                  onChange={setSelectedPdfId}
                  ariaLabel="Arquivo PDF"
                  options={pdfs.map((p) => ({
                    value: p.id,
                    label: `${p.name}${p.pages ? ` (${p.pages} pág.)` : ''}`,
                  }))}
                />
              </div>
              <div style={{ width: 90 }}>
                <label className="label">Pág. inicial</label>
                <input
                  className="field num"
                  value={pdfStartPage}
                  onChange={(e) => setPdfStartPage(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <div style={{ width: 90 }}>
                <label className="label">Pág. final</label>
                <input
                  className="field num"
                  value={pdfEndPage}
                  onChange={(e) => setPdfEndPage(e.target.value.replace(/\D/g, ''))}
                />
              </div>
              <button
                type="button"
                className="btn primary"
                disabled={extractingPdf}
                onClick={extractFromPdf}
              >
                {extractingPdf ? 'Extraindo…' : 'Puxar páginas'}
              </button>
            </div>
          </Collapse>

          <div className="q-gen-grid">
            <div>
              <label className="label">Matéria do edital</label>
              <Select
                value={subjectId}
                onChange={(val) => { setSubjectId(val); setTopicId(''); }}
                ariaLabel="Matéria do edital"
                options={[
                  { value: '', label: 'Outra matéria / Legislação específica…' },
                  ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
                ]}
              />
            </div>

            {subjectId && selectedSubject ? (
              <div>
                <label className="label">Tópico (opcional)</label>
                <Select
                  value={topicId}
                  onChange={setTopicId}
                  ariaLabel="Tópico"
                  options={[
                    { value: '', label: 'Geral da matéria' },
                    ...selectedSubject.topics.map((t) => ({ value: t.id, label: t.title, depth: t.level })),
                  ]}
                />
              </div>
            ) : (
              <div>
                <label className="label">Nome da matéria específica</label>
                <input
                  className="field"
                  value={customSubject}
                  onChange={(e) => setCustomSubject(e.target.value)}
                  placeholder="Ex.: Legislação CBM, IT 08 Bombeiros…"
                />
              </div>
            )}

            <div>
              <label className="label">Referência da fonte</label>
              <input
                className="field"
                value={sourceTitle}
                onChange={(e) => setSourceTitle(e.target.value)}
                placeholder="Ex.: Lei Estadual nº 15.802 / Norma Técnica 01"
              />
            </div>
          </div>

          <div className="q-gen-grid-4">
            <div>
              <label className="label">Banca</label>
              <Select
                value={banca}
                onChange={(val) => setBanca(val as EssayBanca)}
                ariaLabel="Banca"
                options={BANCAS.map((b) => ({ value: b.id, label: b.name }))}
              />
            </div>
            <div>
              <label className="label">Formato</label>
              <Select
                value={format}
                onChange={(val) => setFormat(val as QuestionFormat)}
                ariaLabel="Formato"
                options={FORMATS.map((f) => ({ value: f.id, label: f.short }))}
              />
            </div>
            <div>
              <label className="label">Dificuldade</label>
              <Select
                value={difficulty}
                onChange={(val) => setDifficulty(val as QuestionDifficulty)}
                ariaLabel="Dificuldade"
                options={DIFFICULTIES.map((d) => ({ value: d.id, label: d.label }))}
              />
            </div>
            <div>
              <label className="label">Quantidade</label>
              <Select
                className="num"
                value={String(count)}
                onChange={(val) => setCount(Number(val))}
                ariaLabel="Quantidade"
                searchable={false}
                options={[3, 5, 8, 10, 15, 20].map((n) => ({ value: String(n), label: `${n} questões` }))}
              />
            </div>
          </div>

          <div>
            <label className="label">
              Fonte Base (a IA criará as questões baseando-se exclusivamente neste conteúdo)
            </label>
            <textarea
              className="field"
              rows={6}
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              placeholder="Cole aqui o texto da lei seca, artigos do estatuto dos bombeiros, instrução técnica, portaria ou trecho da apostila…"
            />
          </div>

          <div>
            <label className="label">Foco especial (opcional)</label>
            <input
              className="field"
              value={focusHint}
              onChange={(e) => setFocusHint(e.target.value)}
              placeholder="Ex.: Cobrar prazos, exceções, competências e casos práticos operacionais"
            />
          </div>
        </div>

        {/* Passo 2: Enviar ao Gemini ou Claude */}
        <div className="claude-step">
          <div className="claude-step-head">
            <b>2. Gere no {aiName} e cole o resultado abaixo</b>
            <span className="faint" style={{ fontSize: 12 }}>
              Prompt estruturado com a fonte completa ({prompt.length} caracteres)
            </span>
          </div>
          <div className="claude-btns" style={{ marginTop: 8 }}>
            <button className="btn primary" onClick={copyPrompt}>
              {copied ? <><Check />Prompt copiado!</> : <><Copy />1. Copiar prompt para o {aiName}</>}
            </button>
            {aiSource === 'claude' && (
              <button className="btn" onClick={openAiInApp}>
                <Globe />Abrir Claude no Vértice
              </button>
            )}
            <button className="btn" onClick={openAiExternal}>
              <ExternalLink />Abrir {aiName} no navegador padrão
            </button>
          </div>

          <textarea
            className="field"
            style={{ marginTop: 10 }}
            rows={5}
            value={aiReply}
            onChange={(e) => setAiReply(e.target.value)}
            placeholder={`2. Cole aqui o JSON das questões gerado pelo ${aiName}…`}
          />
          {error && <p style={{ color: 'var(--red)', fontSize: 12.5, margin: '6px 0 0' }}>{error}</p>}
        </div>
      </div>
    </Modal>
  );
}
