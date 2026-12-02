import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import { Check, Copy, ExternalLink, GripHorizontal, Maximize2, Minimize2, RotateCw, Send, Sparkles, X } from 'lucide-react';
import { bridge, type AiExplainTurn, type WebAskAiPayload } from '../lib/bridge';
import { useWeb } from '../lib/web';
import { hostOf } from '../lib/util';

interface AiTurn {
  id: number;
  role: 'user' | 'model';
  text: string;
  isInitial?: boolean;
}

const mdParser = new Marked({ gfm: true, breaks: true });

function renderSafeMarkdown(raw: string): string {
  const html = mdParser.parse(raw, { async: false }) as string;
  return DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'p', 'br', 'strong', 'b', 'em', 'i', 'code', 'pre', 'blockquote',
      'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'hr', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'a',
    ],
    ALLOWED_ATTR: ['href', 'title', 'target', 'rel'],
  });
}

function googleAiModeUrl(excerpt: string, question?: string): string {
  const q = question
    ? `${question}\n\nTrecho: "${excerpt.slice(0, 600)}"`
    : `Explique de forma clara e objetiva para concurso: "${excerpt.slice(0, 650)}"`;
  return 'https://www.google.com/search?udm=50&q=' + encodeURIComponent(q.trim());
}

const QUICK_PROMPTS = [
  { label: 'Simplificar', prompt: 'Explique esse trecho de forma ainda mais simples e direta, em poucas linhas.' },
  { label: 'Exemplo prático', prompt: 'Dê um exemplo prático ou caso concreto que ilustre esse trecho.' },
  { label: 'Como cai em prova', prompt: 'Como esse ponto costuma ser cobrado em provas de concurso e quais pegadinhas devo observar?' },
] as const;

export default function BrowserAiWidget({
  request,
  stageRef,
  onClose,
}: {
  request: (WebAskAiPayload & { id: number }) | null;
  stageRef: React.RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const [turns, setTurns] = useState<AiTurn[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [webFallbackUrl, setWebFallbackUrl] = useState<string | null>(null);
  const [followUp, setFollowUp] = useState('');
  const [copiedId, setCopiedId] = useState<number | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [excerptOpen, setExcerptOpen] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const widgetRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const turnSeqRef = useRef(1);

  const excerpt = request?.text?.trim() || '';
  const pageTitle = request?.title?.trim() || '';
  const pageUrl = request?.url?.trim() || '';
  const sourceHost = useMemo(() => (pageUrl && /^https?:/i.test(pageUrl) ? hostOf(pageUrl) : ''), [pageUrl]);

  const runQuery = useCallback(
    async (opts: { excerptText: string; question?: string; history: AiExplainTurn[]; isInitial?: boolean }) => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      const seq = ++reqSeqRef.current;

      setLoading(true);
      setError(null);
      setWebFallbackUrl(null);

      const res = await bridge.askAi(
        {
          excerpt: opts.excerptText,
          question: opts.question,
          pageTitle: pageTitle || undefined,
          pageUrl: pageUrl || undefined,
          history: opts.history.length ? opts.history : undefined,
        },
        ctrl.signal,
      );

      if (seq !== reqSeqRef.current) return;
      setLoading(false);

      if (res.ok) {
        setTurns((prev) => [
          ...prev,
          { id: turnSeqRef.current++, role: 'model', text: res.text, isInitial: opts.isInitial },
        ]);
      } else if (res.noKey && bridge.native && (opts.excerptText || opts.question)) {
        // No Electron sem chave de API no ambiente, abre o Modo IA do Google (Gemini) dentro do próprio widget
        setWebFallbackUrl(googleAiModeUrl(opts.excerptText || opts.question || '', opts.excerptText ? opts.question : undefined));
      } else {
        setError(res.error || 'Não foi possível obter a explicação do Gemini.');
      }
    },
    [pageTitle, pageUrl],
  );

  // Dispara nova explicação sempre que um novo trecho chegar
  useEffect(() => {
    if (!request) return;
    abortRef.current?.abort();
    setTurns([]);
    setError(null);
    setWebFallbackUrl(null);
    setFollowUp('');
    setExcerptOpen(false);
    if (request.text.trim()) {
      runQuery({ excerptText: request.text.trim(), history: [], isInitial: true });
    } else {
      setLoading(false);
      setTimeout(() => inputRef.current?.focus(), 60);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [request?.id]);

  // Rola para o final ao receber nova resposta
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [turns.length, loading]);

  // Mantém a posição dentro dos limites se a janela mudar de tamanho
  useEffect(() => {
    if (!pos) return;
    const clamp = () => {
      const stage = stageRef.current;
      const box = widgetRef.current;
      if (!stage || !box) return;
      const sr = stage.getBoundingClientRect();
      const br = box.getBoundingClientRect();
      const maxX = Math.max(12, sr.width - br.width - 12);
      const maxY = Math.max(12, sr.height - br.height - 12);
      setPos((cur) => (cur ? { x: Math.max(12, Math.min(maxX, cur.x)), y: Math.max(12, Math.min(maxY, cur.y)) } : null));
    };
    window.addEventListener('resize', clamp);
    return () => window.removeEventListener('resize', clamp);
  }, [pos, stageRef]);

  if (!request) return null;

  const sendQuestion = (rawQ: string) => {
    const q = rawQ.trim();
    if (!q || loading) return;
    setFollowUp('');
    const history: AiExplainTurn[] = turns.map((t) => ({ role: t.role, text: t.text }));
    setTurns((prev) => [...prev, { id: turnSeqRef.current++, role: 'user', text: q }]);
    runQuery({ excerptText: excerpt, question: q, history });
  };

  const retryLast = () => {
    if (loading) return;
    if (turns.length === 0) {
      if (excerpt) runQuery({ excerptText: excerpt, history: [], isInitial: true });
      return;
    }
    const last = turns[turns.length - 1];
    if (last.role === 'user') {
      const history = turns.slice(0, -1).map((t) => ({ role: t.role, text: t.text }));
      runQuery({ excerptText: excerpt, question: last.text, history });
    } else if (excerpt) {
      setTurns([]);
      runQuery({ excerptText: excerpt, history: [], isInitial: true });
    }
  };

  const copyTurn = async (turn: AiTurn) => {
    try {
      await navigator.clipboard.writeText(turn.text);
      setCopiedId(turn.id);
      setTimeout(() => setCopiedId((cur) => (cur === turn.id ? null : cur)), 1600);
    } catch {}
  };

  const startDrag = (e: React.MouseEvent) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest('button')) return;
    const stage = stageRef.current;
    const box = widgetRef.current;
    if (!stage || !box) return;
    e.preventDefault();
    const sr = stage.getBoundingClientRect();
    const br = box.getBoundingClientRect();
    const offsetX = e.clientX - br.left;
    const offsetY = e.clientY - br.top;
    setDragging(true);

    const onMove = (ev: MouseEvent) => {
      const maxX = Math.max(12, sr.width - br.width - 12);
      const maxY = Math.max(12, sr.height - br.height - 12);
      const x = Math.max(12, Math.min(maxX, ev.clientX - sr.left - offsetX));
      const y = Math.max(12, Math.min(maxY, ev.clientY - sr.top - offsetY));
      setPos({ x, y });
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const openInTab = () => {
    const query = excerpt || turns[0]?.text || '';
    if (!query) {
      useWeb.getState().open('https://gemini.google.com/app', { title: 'Gemini' });
      return;
    }
    const short = query.slice(0, 26) + (query.length > 26 ? '…' : '');
    useWeb.getState().open(googleAiModeUrl(query), { title: `Gemini · ${short}` });
  };

  const hasAnswer = turns.some((t) => t.role === 'model');

  return (
    <aside
      ref={widgetRef}
      className={`web-ai-widget${expanded ? ' expanded' : ''}${dragging ? ' dragging' : ''}`}
      style={pos ? { left: pos.x, top: pos.y, right: 'auto' } : undefined}
      role="dialog"
      aria-label="Explicação da IA (Gemini)"
      onMouseDown={(e) => e.stopPropagation()}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }}
    >
      <div className="web-ai-head" onMouseDown={startDrag} title="Arraste para mover o widget">
        <div className="web-ai-title">
          <Sparkles size={14} className="web-ai-ico" />
          <b>Gemini</b>
          {sourceHost && <span className="web-ai-host">{sourceHost}</span>}
        </div>
        <div className="web-ai-head-acts">
          <GripHorizontal size={14} className="web-ai-grip" aria-hidden="true" />
          <button
            className="icon-btn sm"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Reduzir widget' : 'Expandir widget'}
            title={expanded ? 'Tamanho compacto' : 'Expandir'}
          >
            {expanded ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
          </button>
          <button
            className="icon-btn sm"
            onClick={openInTab}
            aria-label="Abrir em nova aba"
            title="Abrir em nova aba no Modo IA"
          >
            <ExternalLink size={13} />
          </button>
          <button
            className="icon-btn sm"
            onClick={onClose}
            aria-label="Fechar explicação da IA"
            title="Fechar (Esc)"
          >
            <X size={14} />
          </button>
        </div>
      </div>

      {excerpt && (
        <div className={`web-ai-quote${excerptOpen ? ' open' : ''}`}>
          <p>{excerpt}</p>
          {excerpt.length > 150 && (
            <button className="web-ai-quote-toggle" onClick={() => setExcerptOpen((v) => !v)}>
              {excerptOpen ? 'Ver menos' : 'Ver trecho completo'}
            </button>
          )}
        </div>
      )}

      {webFallbackUrl && bridge.native ? (
        <div className="web-ai-webview-wrap">
          <webview
            key={webFallbackUrl}
            src={webFallbackUrl}
            className="web-ai-webview"
            partition="persist:vertice-web"
          />
        </div>
      ) : (
        <>
          <div className="web-ai-body" ref={scrollRef}>
            {!excerpt && turns.length === 0 && !loading && !error && (
              <div className="web-ai-empty">
                <p>Selecione qualquer trecho na página, clique com o botão direito e escolha <b>Perguntar à IA</b> — ou escreva sua dúvida abaixo.</p>
              </div>
            )}

            {turns.map((turn) => (
              <div key={turn.id} className={`web-ai-turn ${turn.role}`}>
                {turn.role === 'user' ? (
                  <div className="web-ai-user-msg">{turn.text}</div>
                ) : (
                  <div className="web-ai-model-msg">
                    <div
                      className="web-ai-md"
                      onClick={(e) => {
                        const anchor = (e.target as HTMLElement).closest('a');
                        if (!anchor) return;
                        const href = anchor.getAttribute('href');
                        if (href && /^https?:/i.test(href)) {
                          e.preventDefault();
                          useWeb.getState().open(href);
                        }
                      }}
                      dangerouslySetInnerHTML={{ __html: renderSafeMarkdown(turn.text) }}
                    />
                    <div className="web-ai-msg-acts">
                      <button className="web-ai-mini-btn" onClick={() => copyTurn(turn)}>
                        {copiedId === turn.id ? <><Check size={12} />Copiado</> : <><Copy size={12} />Copiar</>}
                      </button>
                      {turn.isInitial && (
                        <button className="web-ai-mini-btn" onClick={retryLast} disabled={loading}>
                          <RotateCw size={12} />Refazer
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {loading && (
              <div className="web-ai-loading" role="status">
                <span className="spin" />
                <span>Explicando com o Gemini…</span>
              </div>
            )}

            {error && !loading && (
              <div className="web-ai-error" role="alert">
                <p>{error}</p>
                <div className="web-ai-error-acts">
                  <button className="btn" onClick={retryLast}>
                    <RotateCw size={13} />Tentar de novo
                  </button>
                  <button className="btn ghost" onClick={openInTab}>
                    <ExternalLink size={13} />Abrir no Modo IA
                  </button>
                </div>
              </div>
            )}

            {hasAnswer && !loading && (
              <div className="web-ai-chips" aria-label="Ações rápidas">
                {QUICK_PROMPTS.map((item) => (
                  <button
                    key={item.label}
                    className="web-ai-chip"
                    onClick={() => sendQuestion(item.prompt)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <form
            className="web-ai-foot"
            onSubmit={(e) => {
              e.preventDefault();
              sendQuestion(followUp);
            }}
          >
            <input
              ref={inputRef}
              className="web-ai-input"
              value={followUp}
              onChange={(e) => setFollowUp(e.target.value)}
              placeholder={excerpt ? 'Perguntar mais sobre esse trecho…' : 'Digite um trecho ou dúvida para o Gemini…'}
              disabled={loading}
              aria-label="Perguntar ao Gemini"
            />
            <button
              type="submit"
              className="web-ai-send"
              disabled={loading || !followUp.trim()}
              aria-label="Enviar pergunta"
              title="Enviar"
            >
              <Send size={14} />
            </button>
          </form>
        </>
      )}
    </aside>
  );
}
