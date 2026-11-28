export type Ink = 'amarelo' | 'vermelho' | 'rosa' | 'verde' | 'azul' | 'laranja' | 'lilas' | 'menta' | 'giz';

export interface Topic {
  id: string;
  title: string;
  level: number; // 0 = tópico, 1 = subtópico, 2 = item
  done: boolean;
  revisions: number; // 0..3
  qTotal: number;
  qRight: number;
  notes: string;
  doneAt?: number;
}

export interface Subject {
  id: string;
  name: string;
  ink: Ink;
  weight: number; // peso no edital
  topics: Topic[];
  qExtraTotal?: number; // questões registradas sem tópico
  qExtraRight?: number;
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
  googleId?: string;
  googleUpdatedAt?: number;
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

export interface Settings {
  name: string;
  exam: string;
  examDate?: string;
  goalMinutes: number;
  focus: number;
  short: number;
  long: number;
  longEvery: number;
  autoStart: boolean;
  chime: boolean;
  notifications: boolean;
  theme?: 'dark' | 'light';
}

export interface Data {
  version: 1;
  subjects: Subject[];
  tasks: Task[];
  shortcuts: Shortcut[];
  sessions: Session[];
  stations: Station[]; // rádios personalizadas
  settings: Settings;
  questionLogs?: QuestionLog[];
  pdfs?: PdfDoc[];
  openPdfIds?: string[];
  editalPdfId?: string;
  googleTaskListId?: string;
  hiddenGoogleTaskListIds?: string[];
  seeded?: boolean;
  welcomed?: boolean;
}

export type TimerMode = 'focus' | 'short' | 'long';
export type View = 'inicio' | 'edital' | 'tarefas' | 'foco' | 'atalhos' | 'ajustes' | 'web' | 'pdf' | 'noticias';

export interface PdfDoc { id: string; path: string; name: string; pages: number; lastPage: number; openedAt: number; addedAt: number; subjectId?: string; topicId?: string; notes?: number }

export interface QuestionLog { id: string; at: number; subjectId: string; topicId?: string; right: number; total: number; source?: string }
