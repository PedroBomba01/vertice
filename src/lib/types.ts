export type Ink = 'amarelo' | 'vermelho' | 'rosa' | 'verde' | 'azul' | 'laranja' | 'lilas' | 'menta' | 'giz';

export interface Topic {
  id: string;
  title: string;
  level: number; // 0 = tópico, 1 = subtópico, 2 = item
  done: boolean;
  notes: string;
  doneAt?: number;
  tecUrl?: string;
}

export interface Subject {
  id: string;
  name: string;
  ink: Ink;
  weight: number; // peso no edital
  topics: Topic[];
}

export interface Task {
  id: string;
  title: string;
  done: boolean;
  due?: string; // YYYY-MM-DD
  subjectId?: string;
  priority: 0 | 1 | 2; // normal, alta, urgente
  createdAt: number;
  doneAt?: number;
}

export type ShortcutKind = 'app' | 'site' | 'file';
export interface Shortcut {
  id: string;
  name: string;
  kind: ShortcutKind;
  target: string;
  icon?: string | null;
  pinned?: boolean;
  external?: boolean; // site abre no navegador padrão em vez de dentro do Vértice
}

export interface Session {
  id: string;
  subjectId?: string;
  start: number;
  minutes: number;
}

export interface Station {
  id: string;
  name: string;
  genre: string;
  description: string;
  urls: string[];
  custom?: boolean;
}

export interface PlaylistTrack {
  id: string;
  kind: 'youtube' | 'local';
  title: string;
  source: string; // YouTube videoId (11 chars) ou caminho local do arquivo
  url?: string;
}

export interface Playlist {
  id: string;
  name: string;
  tracks: PlaylistTrack[];
}

export interface Settings {
  name: string;
  exam: string;
  examDate?: string;
  goalMinutes: number;
  focus: number;
  ankiFocus?: number;
  short: number;
  long: number;
  longEvery: number;
  autoStart: boolean;
  chime: boolean;
  notifications: boolean;
  floatingTimer?: boolean;
  theme?: 'dark' | 'light';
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

export interface EssayThemeItem {
  id: string;
  title: string;
  banca: EssayBanca;
  axis: string;
  motivatingTexts: string[];
  command: string;
  createdAt: number;
}

export interface Essay {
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

export interface StudyQuestion {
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
  bookmarked?: boolean;
  userNote?: string;
  createdAt: number;
}

export interface SavedTimer {
  mode: TimerMode;
  remaining: number;
  completed: number;
  subjectId?: string;
  startedAt: number | null;
  accrued: number;
  sessionId?: string | null;
  sessionIds?: string[];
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

export interface Summary {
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
  | { id: string; kind: 'pdf'; deletedAt: number; doc: PdfDoc }
  | { id: string; kind: 'summary'; deletedAt: number; summary: Summary }
  | { id: string; kind: 'essay'; deletedAt: number; essay: Essay };

export interface VideoLesson {
  id: string;
  subjectId: string;
  topicId?: string;
  kind: 'local' | 'youtube';
  title: string;
  source: string; // caminho absoluto local ou YouTube videoId (11 chars)
  url?: string;
  watched: boolean;
  watchedAt?: number;
  positionSec?: number;
  durationSec?: number;
  order?: number;
  addedAt: number;
}

export interface LastStudied {
  subjectId: string;
  topicId?: string;
  kind: 'topic' | 'video' | 'pdf' | 'summary';
  itemId?: string;
  title: string;
  at: number;
}

export interface Data {
  version: 1;
  subjects: Subject[];
  tasks: Task[];
  shortcuts: Shortcut[];
  sessions: Session[];
  stations: Station[]; // rádios personalizadas
  playlists?: Playlist[]; // playlists de YouTube e músicas locais
  settings: Settings;
  timer?: SavedTimer;
  pdfs?: PdfDoc[];
  openPdfIds?: string[];
  editalPdfId?: string;
  videos?: VideoLesson[];
  lastStudied?: LastStudied;
  essays?: Essay[];
  essayThemes?: EssayThemeItem[];
  questions?: StudyQuestion[];
  summaries?: Summary[];
  trash?: TrashItem[];
  seeded?: boolean;
  welcomed?: boolean;
}

export type TimerMode = 'focus' | 'short' | 'long';
export type View = 'inicio' | 'edital' | 'tarefas' | 'foco' | 'ajustes' | 'web' | 'pdf' | 'marcacoes' | 'noticias' | 'redacoes' | 'questoes';

export interface PdfExcerpt {
  id: string;
  subjectId: string;
  topicId: string;
  startPage: number;
  endPage?: number;
  label?: string;
}

export interface PdfDoc {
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
