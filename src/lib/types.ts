export type Ink = 'amarelo' | 'vermelho' | 'rosa' | 'verde' | 'azul' | 'laranja' | 'lilas' | 'menta' | 'giz';

export interface SyncMeta {
  updatedAt?: number;
  deletedAt?: number | null;
}

export type SyncEntityType =
  | 'subject'
  | 'topic'
  | 'task'
  | 'session'
  | 'station'
  | 'playlist'
  | 'playlistTrack'
  | 'pdf'
  | 'essay'
  | 'essayTheme'
  | 'question'
  | 'questionLog'
  | 'summary'
  | 'flashcard'
  | 'flashcardLog'
  | 'trash';

export interface SyncTombstone {
  id: string;
  entity: SyncEntityType;
  updatedAt: number;
  deletedAt: number;
}

export interface Topic extends SyncMeta {
  id: string;
  title: string;
  level: number; // 0 = tópico, 1 = subtópico, 2 = item
  done: boolean;
  notes: string;
  doneAt?: number;
  tecUrl?: string;
}

export interface Subject extends SyncMeta {
  id: string;
  name: string;
  ink: Ink;
  weight: number; // peso no edital
  topics: Topic[];
}

export interface Task extends SyncMeta {
  id: string;
  title: string;
  done: boolean;
  due?: string; // YYYY-MM-DD
  subjectId?: string;
  priority: 0 | 1 | 2; // normal, alta, urgente
  createdAt: number;
  doneAt?: number;
}

export interface Session extends SyncMeta {
  id: string;
  subjectId?: string;
  start: number;
  minutes: number;
}

export interface Station extends SyncMeta {
  id: string;
  name: string;
  genre: string;
  description: string;
  urls: string[];
  custom?: boolean;
}

export interface PlaylistTrack extends SyncMeta {
  id: string;
  kind: 'youtube' | 'local';
  title: string;
  source: string; // YouTube videoId (11 chars) ou caminho local do arquivo
  url?: string;
}

export interface Playlist extends SyncMeta {
  id: string;
  name: string;
  tracks: PlaylistTrack[];
}

export type LastAudio =
  | { kind: 'station'; stationId: string }
  | { kind: 'track'; playlistId: string; trackId: string };

export type FlashcardFormatColor =
  | 'default'
  | 'verde'
  | 'azul'
  | 'vermelho'
  | 'amarelo'
  | 'laranja'
  | 'lilas'
  | 'rosa'
  | 'menta';

export type FlashcardCardStyle = 'paper' | 'theme';

export interface FlashcardDeckOverride {
  dailyNewLimit?: number;
  dailyReviewLimit?: number;
  desiredRetention?: number;
  maxIntervalDays?: number;
  learningSteps?: string;
  burySiblings?: boolean;
}

export interface FlashcardDeckLayoutNode {
  parentId?: string;
  order: number;
  collapsed?: boolean;
}

export interface FlashcardSettings {
  dailyNewLimit: number;
  dailyReviewLimit: number;
  desiredRetention: number; // 0.80 – 0.97 (padrão Anki: 0.90)
  maxIntervalDays: number; // 1 – 36500 dias (padrão Anki: 36500)
  learningSteps: string; // passos com m, h ou d (ex.: "1m 10m" ou "10m 1d")
  relearningSteps: string; // passos com m, h ou d (ex.: "10m")
  dayRolloverHour?: number; // hora da virada do dia dos flashcards (0–23, padrão: 4h)
  clampToExamDate?: boolean; // limita o intervalo para nenhum card vencer depois da data da prova
  burySiblings: boolean;
  semanticColors: boolean;
  boldColor: FlashcardFormatColor;
  italicColor: FlashcardFormatColor;
  underlineColor: FlashcardFormatColor;
  fontScale?: number; // escala do cartão e do texto no revisor (0.6 – 2.2, padrão 1)
  cardStyle?: FlashcardCardStyle; // 'paper' (papel + cabeçalho azul) ou 'theme' (segue tema do app)
  deckOverrides?: Record<string, FlashcardDeckOverride>;
  deckLayout?: Record<string, FlashcardDeckLayoutNode>;
}

export interface Settings {
  name: string;
  exam: string;
  examDate?: string;
  goalMinutes: number;
  floatingTimer?: boolean;
  theme?: 'dark' | 'light';
  flashcards?: FlashcardSettings;
  keybindings?: Record<string, string | null>;
  autoBackupEnabled?: boolean;
  autoBackupDir?: string;
  autoBackupLastAt?: number;
}

export type EssayBanca = 'cebraspe' | 'fgv' | 'fcc' | 'vunesp' | 'aocp' | 'idecan' | 'livre';

export interface EssayCriterion {
  id: string;
  name: string;
  score: number;
  maxScore: number;
  feedback: string;
}

export interface EssayReview {
  reviewedAt: number;
  source: 'claude' | 'local' | 'manual';
  totalScore: number;
  maxScore: number;
  summary: string;
  criteria: EssayCriterion[];
  strengths: string[];
  improvements: string[];
  grammarCorrections: { excerpt: string; correction: string; explanation: string }[];
  rewriteSuggestion?: string;
}

export interface EssayThemeItem extends SyncMeta {
  id: string;
  title: string;
  banca: EssayBanca;
  axis: string;
  motivatingTexts: string[];
  command: string;
  createdAt: number;
}

export interface Essay extends SyncMeta {
  id: string;
  title: string;
  theme: string;
  axis?: string;
  banca: EssayBanca;
  command?: string;
  motivatingTexts?: string[];
  maxScore: number;
  minLines: number;
  maxLines: number;
  content: string;
  linesCount: number;
  wordsCount: number;
  durationMinutes?: number;
  status: 'draft' | 'reviewed';
  createdAt: number;
  updatedAt: number;
  review?: EssayReview;
}

export type QuestionFormat = 'mc5' | 'mc4' | 'tf';
export type QuestionDifficulty = 'facil' | 'media' | 'dificil';
export type QuestionAiSource = 'gemini' | 'claude' | 'local';

export interface QuestionOption {
  id: string; // 'A' | 'B' | 'C' | 'D' | 'E' ou 'C' | 'E'
  text: string;
  explanation: string;
}

export interface QuestionAttempt {
  answeredAt: number;
  selectedOptionId: string;
  eliminatedIds?: string[];
  correct: boolean;
}

export interface StudyQuestion extends SyncMeta {
  id: string;
  deckId?: string;
  banca: EssayBanca;
  format: QuestionFormat;
  difficulty: QuestionDifficulty;
  aiSource: QuestionAiSource;
  subjectId?: string;
  topicId?: string;
  customSubject?: string;
  sourceTitle?: string;
  sourceExcerpt?: string;
  stem: string;
  options: QuestionOption[];
  correctOptionId: string;
  generalExplanation: string;
  attempts: QuestionAttempt[];
  reviewStage?: number; // estágio da revisão espaçada de erro: 0 (1d), 1 (3d), 2 (7d), 3 (15d)
  reviewDueDay?: string; // YYYY-MM-DD em que a questão volta para revisão
  reviewGraduated?: boolean; // true após concluir a etapa de 15 dias sem errar
  bookmarked?: boolean;
  userNote?: string;
  createdAt: number;
}

export interface QuestionPracticeLog extends SyncMeta {
  id: string;
  at: number;
  subjectId?: string;
  topicId?: string;
  total: number;
  correct: number;
  sourceUrl?: string;
  sourceTitle?: string;
}

export interface TimerSubjectBucket {
  accrued: number; // ms acumulados nesta matéria durante o ciclo atual
  startedAt: number; // início do 1º trecho desta matéria neste ciclo
  sessionId: string | null; // sessão correspondente em data.sessions
}

export interface SavedTimer {
  subjectId?: string;
  startedAt: number | null;
  accrued: number;
  priorElapsed?: number;
  sessionId?: string | null;
  sessionIds?: string[];
  buckets?: Record<string, TimerSubjectBucket>;
  savedAt: number;
}

export type SummarySource = 'claude' | 'chatgpt' | 'gemini' | 'outra' | 'eu';
export type SummaryStatus = 'a-conferir' | 'conferido';

export interface SummaryHighlight {
  id: string;
  text: string;
  color: string;
  prefix?: string;
  suffix?: string;
  startOffset?: number;
  headingId?: string;
  headingText?: string;
  createdAt: number;
}

export interface Summary extends SyncMeta {
  id: string;
  title: string;
  subjectId?: string;
  topicIds: string[];
  source: SummarySource;
  sourceLabel?: string;
  content: string;
  status: SummaryStatus;
  order?: number;
  checkNotes?: string;
  highlights?: SummaryHighlight[];
  createdAt: number;
  updatedAt: number;
  lastReadAt?: number;
  readCount?: number;
}

export type TrashItem =
  | { id: string; kind: 'pdf'; deletedAt: number; updatedAt?: number; doc: PdfDoc }
  | { id: string; kind: 'summary'; deletedAt: number; updatedAt?: number; summary: Summary }
  | { id: string; kind: 'essay'; deletedAt: number; updatedAt?: number; essay: Essay }
  | { id: string; kind: 'flashcard'; deletedAt: number; updatedAt?: number; card: Flashcard }
  | { id: string; kind: 'question'; deletedAt: number; updatedAt?: number; question: StudyQuestion };

export type FlashcardKind = 'basic' | 'cloze' | 'occlusion';
export type FlashcardState = 'new' | 'learning' | 'review' | 'relearning';
export type FlashcardRating = 1 | 2 | 3 | 4; // 1=Errei, 2=Difícil, 3=Bom, 4=Fácil

export type OcclusionMode = 'hide-all' | 'hide-one';

export interface OcclusionMask {
  id: string;
  x: number; // 0..1 (fração da largura da imagem)
  y: number; // 0..1 (fração da altura da imagem)
  w: number; // 0..1
  h: number; // 0..1
  group: number; // 1..50 (caixas com mesmo grupo revelam juntas no mesmo card)
  label?: string; // rótulo curto opcional
}

export interface FlashcardOcclusion {
  image: string; // data:image/(png|jpeg|jpg|webp|gif);base64,...
  mode: OcclusionMode; // 'hide-all' (ocultar tudo, adivinhar um) | 'hide-one' (ocultar um, adivinhar um)
  masks: OcclusionMask[];
  imageWidthPct?: number; // largura opcional (25..100%)
}

export interface FlashcardSource {
  kind: 'pdf' | 'summary' | 'question' | 'web' | 'manual';
  id?: string;
  page?: number;
  title?: string;
  url?: string;
}

export interface Flashcard extends SyncMeta {
  id: string;
  guid?: string; // identificador global de importação (.apkg / Anki)
  noteId?: string; // agrupa cards irmãos de uma mesma nota Cloze ou Oclusão de imagem
  clozeIndex?: number; // índice da omissão/grupo ativo (1, 2, 3…) quando kind === 'cloze' ou 'occlusion'
  kind: FlashcardKind;
  header?: string; // título/cabeçalho opcional exibido no topo do card
  front: string; // HTML sanitizado (suporta <b>, <i>, <u>, <br> e {{c1::...}}); legenda/pergunta opcional em occlusion
  back: string; // HTML sanitizado (vazio em cloze/occlusion; verso em básico)
  extra?: string; // observação/bizu exibido após revelar
  occlusion?: FlashcardOcclusion; // dados de imagem e máscaras quando kind === 'occlusion'
  subjectId?: string;
  topicId?: string;
  tags?: string[];
  source?: FlashcardSource;
  suspended?: boolean;
  buriedUntil?: string; // YYYY-MM-DD (enterrado até esta data)
  // Estado FSRS-5
  state: FlashcardState;
  dueAt: number;
  stability: number;
  difficulty: number;
  elapsedDays: number;
  scheduledDays: number;
  reps: number;
  lapses: number;
  step?: number;
  lastReviewAt?: number;
  createdAt: number;
  updatedAt: number;
}

export interface FlashcardReviewLog extends SyncMeta {
  id: string;
  cardId: string;
  subjectId?: string;
  rating: FlashcardRating;
  prevState: FlashcardState;
  nextState: FlashcardState;
  scheduledDays: number;
  reviewedAt: number;
  durationMs?: number;
}

export interface LastStudied {
  subjectId: string;
  topicId?: string;
  kind: 'topic' | 'pdf' | 'summary' | 'flashcards';
  itemId?: string;
  title: string;
  at: number;
}

export interface Data {
  version: 1;
  syncSchemaVersion?: number;
  syncTombstones?: SyncTombstone[];
  subjects: Subject[];
  tasks: Task[];
  sessions: Session[];
  stations: Station[]; // rádios personalizadas
  hiddenStations?: string[]; // IDs de rádios padrão excluídas pelo usuário
  playlists?: Playlist[]; // playlists de YouTube e músicas locais
  lastAudio?: LastAudio; // última rádio ou música tocada
  settings: Settings;
  timer?: SavedTimer;
  pdfs?: PdfDoc[];
  openPdfIds?: string[];
  editalPdfId?: string;
  lastStudied?: LastStudied;
  essays?: Essay[];
  essayThemes?: EssayThemeItem[];
  questions?: StudyQuestion[];
  questionLogs?: QuestionPracticeLog[];
  summaries?: Summary[];
  flashcards?: Flashcard[];
  flashcardLogs?: FlashcardReviewLog[];
  trash?: TrashItem[];
  seeded?: boolean;
  welcomed?: boolean;
}

export type View = 'inicio' | 'edital' | 'flashcards' | 'biblioteca' | 'tarefas' | 'foco' | 'ajustes' | 'web' | 'pdf' | 'marcacoes' | 'noticias' | 'redacoes' | 'questoes' | 'mais';

export interface PdfExcerpt {
  id: string;
  subjectId: string;
  topicId: string;
  startPage: number;
  endPage?: number;
  label?: string;
}

export interface PdfDoc extends SyncMeta {
  id: string;
  path: string;
  name: string;
  pages: number;
  lastPage: number;
  openedAt: number;
  addedAt: number;
  subjectId?: string;
  topicId?: string;
  excerpts?: PdfExcerpt[];
  notes?: number;
}
