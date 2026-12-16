import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const SYSTEM_INSTRUCTION = [
  'Você é um tutor especialista em estudos para concursos públicos no Brasil, integrado ao navegador do app Vértice.',
  'Responda sempre em português do Brasil, de forma clara, direta, didática e bem organizada em Markdown.',
  'Quando o estudante enviar um trecho selecionado de uma página ou uma imagem:',
  '- Explique o significado central em linguagem acessível, sem enrolação.',
  '- Destaque termos técnicos, regras, exceções ou pegadinhas comuns em provas quando fizer sentido.',
  '- Quando o estudante enviar imagens (prints de questões, gráficos, tabelas, fórmulas ou esquemas), leia com atenção todos os detalhes visuais e responda de forma didática.',
  '- Use parágrafos curtos e tópicos objetivos (entre 100 e 220 palavras na primeira explicação, salvo se o estudante pedir mais detalhes).',
  '- Se o trecho ou imagem parecer incompleto ou ambíguo, explique com base no que está visível e sinalize brevemente o contexto que pode estar faltando.',
  '- Nunca invente artigos de lei, súmulas ou dados que não tenha certeza.',
].join('\n');

interface InlineImageData {
  mimeType: string;
  data: string;
}

type ContentPart =
  | { text: string }
  | { inlineData: InlineImageData };

interface ContentTurn {
  role: 'user' | 'model';
  parts: ContentPart[];
}

interface HistoryTurn {
  role: 'user' | 'model';
  text: string;
  images?: InlineImageData[];
}

interface ExplainBody {
  excerpt?: unknown;
  question?: unknown;
  images?: unknown;
  pageTitle?: unknown;
  pageUrl?: unknown;
  history?: unknown;
}

const DATA_URL_IMAGE_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;

function parseInlineImages(raw: unknown): InlineImageData[] {
  if (!Array.isArray(raw)) return [];
  const out: InlineImageData[] = [];
  for (const item of raw.slice(0, 4)) {
    if (typeof item !== 'string') continue;
    const m = DATA_URL_IMAGE_RE.exec(item.trim());
    if (!m) continue;
    const mimeType = m[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : m[1].toLowerCase();
    const data = m[2].replace(/\s+/g, '');
    if (!data || data.length > 8_000_000) continue;
    out.push({ mimeType, data });
  }
  return out;
}

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sanitizeHistory(raw: unknown): HistoryTurn[] {
  if (!Array.isArray(raw)) return [];
  const out: HistoryTurn[] = [];
  for (const item of raw.slice(-12)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const role = rec.role;
    const text = typeof rec.text === 'string' ? rec.text.trim().slice(0, 4000) : '';
    const images = role === 'user' ? parseInlineImages(rec.images) : [];
    if ((role === 'user' || role === 'model') && (text || images.length > 0)) {
      out.push({ role, text, images: images.length ? images : undefined });
    }
  }
  return out;
}

function buildUserPrompt(excerpt: string, question: string, pageTitle: string, pageUrl: string, hasImages = false): string {
  const lines: string[] = [];
  if (pageTitle) lines.push(`Página: ${pageTitle}`);
  if (pageUrl && /^https?:/i.test(pageUrl)) {
    try {
      lines.push(`Site: ${new URL(pageUrl).hostname}`);
    } catch {
      // ignore invalid url
    }
  }
  if (excerpt) {
    lines.push('', 'Trecho selecionado:', `"""`, excerpt, `"""`);
  }
  const fallback = hasImages
    ? (excerpt
        ? 'Explique este trecho e a imagem enviada de forma clara e objetiva para quem está estudando para concurso.'
        : 'Analise a imagem enviada e explique o conteúdo de forma clara e objetiva para quem está estudando para concurso.')
    : 'Explique este trecho de forma clara e objetiva para quem está estudando para concurso.';
  lines.push('', question || fallback);
  return lines.join('\n');
}

function isRetryableError(err: unknown): boolean {
  const status = typeof err === 'object' && err !== null && 'status' in err ? Number((err as { status?: unknown }).status) : 0;
  if (status === 429 || (status >= 500 && status < 600)) return true;
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return msg.includes('fetch failed') || msg.includes('econnreset') || msg.includes('timeout') || msg.includes('unavailable');
}

function formatApiError(err: unknown): { status: number; message: string } {
  const rawStatus = typeof err === 'object' && err !== null && 'status' in err ? Number((err as { status?: unknown }).status) : 0;
  const msg = String(err instanceof Error ? err.message : err);
  if (rawStatus === 403 || /PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
    return { status: 403, message: 'Chave da API Gemini inválida ou sem permissão. Verifique a configuração em Settings > Secrets.' };
  }
  if (rawStatus === 429 || /RESOURCE_EXHAUSTED/i.test(msg)) {
    return { status: 429, message: 'Limite de requisições da API Gemini atingido no momento. Tente novamente em instantes.' };
  }
  if (rawStatus === 404 || /NOT_FOUND/i.test(msg)) {
    return { status: 404, message: 'Modelo Gemini indisponível no momento.' };
  }
  return { status: rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500, message: 'Não foi possível obter a explicação do Gemini agora. Tente novamente.' };
}

async function generateWithRetry(ai: GoogleGenAI, contents: ContentTurn[]): Promise<string> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction: SYSTEM_INSTRUCTION,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const text = (response.text ?? '').trim();
      if (!text) throw new Error('Resposta vazia do Gemini.');
      return text;
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && isRetryableError(err)) {
        await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function start() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  app.post('/api/ai/explain', async (req, res) => {
    const body = (req.body ?? {}) as ExplainBody;
    const excerpt = typeof body.excerpt === 'string' ? body.excerpt.trim().slice(0, 4000) : '';
    const question = typeof body.question === 'string' ? body.question.trim().slice(0, 1000) : '';
    const images = parseInlineImages(body.images);
    const pageTitle = typeof body.pageTitle === 'string' ? body.pageTitle.trim().slice(0, 200) : '';
    const pageUrl = typeof body.pageUrl === 'string' ? body.pageUrl.trim().slice(0, 500) : '';
    const history = sanitizeHistory(body.history);

    if (!excerpt && !question && images.length === 0) {
      res.status(400).json({ ok: false, error: 'Selecione um trecho, cole uma imagem ou escreva uma dúvida para perguntar à IA.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ ok: false, noKey: true, error: 'Chave da API Gemini não configurada no servidor (Settings > Secrets).' });
      return;
    }

    try {
      const buildCurrentParts = (text: string): ContentPart[] => [
        ...images.map((img): ContentPart => ({ inlineData: img })),
        { text },
      ];

      const contents: ContentTurn[] = [];
      if (history.length > 0) {
        if (excerpt && history[0].role === 'model') {
          contents.push({
            role: 'user',
            parts: [{ text: buildUserPrompt(excerpt, '', pageTitle, pageUrl, false) }],
          });
        }
        for (const turn of history) {
          const parts: ContentPart[] = [];
          if (turn.images?.length) {
            for (const img of turn.images) parts.push({ inlineData: img });
          }
          parts.push({ text: turn.text || 'Analise a imagem enviada.' });
          contents.push({ role: turn.role, parts });
        }
        if (question || images.length > 0) {
          const curText = question || 'Analise a imagem enviada e explique de forma clara e objetiva.';
          contents.push({ role: 'user', parts: buildCurrentParts(curText) });
        }
      } else {
        contents.push({
          role: 'user',
          parts: buildCurrentParts(buildUserPrompt(excerpt, question, pageTitle, pageUrl, images.length > 0)),
        });
      }

      const text = await generateWithRetry(ai, contents);
      res.json({ ok: true, text, model: 'gemini-4-hydrogen' });
    } catch (err) {
      const mapped = formatApiError(err);
      res.status(mapped.status).json({ ok: false, error: mapped.message });
    }
  });

  app.post('/api/ai/flashcards', async (req, res) => {
    const body = (req.body ?? {}) as {
      text?: unknown;
      subjectName?: unknown;
      topicTitle?: unknown;
      mode?: unknown;
      count?: unknown;
    };
    const text = typeof body.text === 'string' ? body.text.trim().slice(0, 6000) : '';
    const subjectName = typeof body.subjectName === 'string' ? body.subjectName.trim().slice(0, 120) : '';
    const topicTitle = typeof body.topicTitle === 'string' ? body.topicTitle.trim().slice(0, 160) : '';
    const mode = body.mode === 'cloze' || body.mode === 'basic' ? body.mode : 'mixed';
    const count = Math.max(1, Math.min(6, Number(body.count) || 3));

    if (!text) {
      res.status(400).json({ ok: false, error: 'Envie um trecho ou texto de estudo para gerar flashcards.' });
      return;
    }

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({ ok: false, noKey: true, error: 'Chave da API Gemini não configurada no servidor (Settings > Secrets).' });
      return;
    }

    const flashcardInstruction = [
      'Você é um especialista em elaboração de flashcards de alta retenção para concursos públicos no Brasil.',
      'Crie flashcards atômicos, curtos, diretos e fiéis ao texto fornecido — sem inventar artigos, prazos ou dados.',
      'Use HTML simples nos campos (<b>, <i>, <u>, <br>) seguindo esta convenção visual de cores do estudante:',
      '- <b>negrito</b> (verde): regra principal, conceito-chave, resposta central.',
      '- <i>itálico</i> (azul): termos técnicos, latim, exemplos ou detalhes complementares.',
      '- <u>sublinhado</u> (vermelho): exceções, proibições, prazos críticos ou pegadinhas de prova.',
      'Para cards do tipo "cloze", coloque o texto com omissões no campo "front" usando a sintaxe {{c1::trecho omitido}} (e opcionalmente {{c2::...}}) e deixe "back" vazio.',
      'Para cards do tipo "basic", coloque uma pergunta direta em "front" e a resposta concisa em "back".',
      'O campo "extra" é opcional para uma observação curta, súmula ou bizu.',
    ].join('\n');

    const modeHint =
      mode === 'cloze'
        ? 'Crie todos os cards no formato "cloze" (omissão de palavras).'
        : mode === 'basic'
          ? 'Crie todos os cards no formato "basic" (frente e verso).'
          : 'Misture formato "basic" e "cloze" escolhendo o melhor para cada ponto.';

    const promptLines = [
      subjectName ? `Matéria: ${subjectName}` : '',
      topicTitle ? `Assunto: ${topicTitle}` : '',
      `Quantidade desejada: ${count} flashcards. ${modeHint}`,
      '',
      'Texto base:',
      '"""',
      text,
      '"""',
    ].filter(Boolean).join('\n');

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: promptLines,
        config: {
          systemInstruction: flashcardInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                kind: { type: Type.STRING, description: '"basic" ou "cloze"' },
                front: { type: Type.STRING, description: 'Pergunta ou texto com {{c1::...}} em HTML simples (<b>, <i>, <u>, <br>).' },
                back: { type: Type.STRING, description: 'Resposta concisa em HTML simples (vazio quando kind for "cloze").' },
                extra: { type: Type.STRING, description: 'Observação ou bizu curto opcional.' },
              },
              required: ['kind', 'front', 'back'],
            },
          },
        },
      });
      const raw = (response.text ?? '[]').trim();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) throw new Error('Formato inválido.');
      const cards = parsed
        .filter((x) => x && typeof x === 'object' && typeof x.front === 'string' && x.front.trim())
        .slice(0, 6)
        .map((x) => ({
          kind: x.kind === 'cloze' ? 'cloze' : 'basic',
          front: String(x.front).trim(),
          back: x.kind === 'cloze' ? '' : String(x.back || '').trim(),
          extra: typeof x.extra === 'string' && x.extra.trim() ? x.extra.trim() : undefined,
        }));
      res.json({ ok: true, cards });
    } catch (err) {
      const mapped = formatApiError(err);
      res.status(mapped.status).json({ ok: false, error: mapped.message });
    }
  });

  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Vértice server listening on http://0.0.0.0:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
