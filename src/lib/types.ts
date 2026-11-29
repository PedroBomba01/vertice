export type Ink = 'amarelo' | 'vermelho' | 'rosa' | 'verde' | 'azul' | 'laranja' | 'lilas' | 'menta' | 'giz';

export interface Topic {
  id: string;
  title: string;
  level: number; // 0 = tópico, 1 = subtópico, 2 = item
  done: boolean;
  revisions?: number;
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
  playlists?: Playlist[]; // playlists de YouTube e músicas locais
  settings: Settings;
  pdfs?: PdfDoc[];
  openPdfIds?: string[];
  editalPdfId?: string;
  seeded?: boolean;
  welcomed?: boolean;
}

export type TimerMode = 'focus' | 'short' | 'long';
export type View = 'inicio' | 'edital' | 'tarefas' | 'foco' | 'atalhos' | 'ajustes' | 'web' | 'pdf' | 'marcacoes' | 'noticias';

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
