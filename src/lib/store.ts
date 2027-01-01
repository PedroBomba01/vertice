import { create } from 'zustand';
import type { Data, Essay, EssayThemeItem, Flashcard, FlashcardDeckOverride, FlashcardKind, FlashcardOcclusion, FlashcardRating, FlashcardReviewLog, FlashcardSettings, FlashcardSource, LastAudio, LastStudied, PdfDoc, PdfExcerpt, PlaylistTrack, QuestionPracticeLog, Session, Settings, Station, StudyQuestion, Subject, Summary, Task, Topic, TrashItem, View } from './types';
import type { ImportedCardScheduling } from './ankiTransfer';
import { KEYBINDING_DEF_MAP, normalizeBinding, sanitizeKeybindingsMap } from './keybindings';
import { bridge, type DataLoadResult } from './bridge';
import { computeNextQuestionReview } from './questionReview';
import { emptyData, defaultSettings, demoData, createDemoSummaries } from './demo';
import { fmtMinutes, newTopic, nextInk, uid } from './util';
import * as audio from './audio';
import type { AmbientId } from './audio';
import {
  ANKI_SUBJECT_ID,
  commitTimerCycle,
  deductTimerIdle,
  freshTimer,
  pauseTimerAt,
  processTimerTick,
  restoreTimer,
  sessionTimestampForDay,
  switchTimerSubject,
  timerBucketKey,
  timerSegmentElapsed,
  timerTotalElapsed,
  toSavedTimer,
  upsertFocusSession,
  type Timer,
} from './timer';
import {
  applyBatchTagEdits,
  createInitialFlashcardFields,
  dedupeTags,
  extractClozeIndices,
  extractOcclusionGroups,
  hasFlashcardContent,
  isSameClozeNote,
  isSameMultiCardNote,
  isSameOcclusionNote,
  moveDeckInLayout,
  removeClozeCardFromList,
  removeTagPathFromList,
  renameTagPathInList,
  resolveDeckFlashcardSettings,
  resolveFlashcardSettings,
  sanitizeFlashcardHtml,
  sanitizeFlashcardOcclusion,
  scheduleCard,
  tomorrowKey,
  type DeckDropPosition,
} from './fsrs';
import { resolveEffectiveSidebarCollapsed, type SidebarAutoMode, type SidebarAutoOverride } from './sidebarAuto';
import { migrateDataForSync, needsSyncMigration, stampSyncChanges } from './syncMeta';
import { onWebStorageQuotaError } from './webDb';

export { ANKI_SUBJECT_ID, timerSegmentElapsed, timerTotalElapsed, resolveEffectiveSidebarCollapsed };
export type { SidebarAutoMode, SidebarAutoOverride };
export type LibraryTab = 'arquivos' | 'resumos' | 'questoes' | 'flashcards' | 'marcacoes' | 'lixeira';
export type TopicTab = 'pdfs' | 'resumos' | 'questoes' | 'flashcards' | 'notas';

export interface FlashcardInput {
  kind: FlashcardKind;
  guid?: string;
  header?: string;
  front: string;
  back: string;
  extra?: string;
  occlusion?: FlashcardOcclusion;
  subjectId?: string;
  topicId?: string;
  tags?: string[];
  source?: FlashcardSource;
  scheduling?: ImportedCardScheduling;
  schedulingByCloze?: Record<number, ImportedCardScheduling>;
}

export interface FlashcardImportOptions {
  duplicateMode?: 'update' | 'skip';
  importScheduling?: boolean;
}

export interface FlashcardImportResult {
  created: number;
  updated: number;
  skipped: number;
  ids: string[];
}

export interface FlashcardUndoSnapshot {
  card: Flashcard;
  logId: string;
  buriedSiblingIds: string[];
}

interface Sound {
  stationId: string | null;
  status: 'idle' | 'loading' | 'playing' | 'paused' | 'error';
  radioVolume: number;
  ambient: Partial<Record<AmbientId, number>>;
  playlistId: string | null;
  trackId: string | null;
  trackPlaying: boolean;
  trackShuffle: boolean;
  trackRepeat: 'all' | 'one';
  showVideo: boolean;
}

export type DataRecoveryState =
  | null
  | {
      status: 'recovered';
      backupDate: string;
      backupFile: string;
      backupTimestamp: number;
      error: string;
      reason?: 'missing' | 'read-error';
    }
  | {
      status: 'error';
      error: string;
    };

interface State {
  loaded: boolean;
  dataRecovery: DataRecoveryState;
  writeLocked: boolean;
  data: Data;
  view: View;
  subjectId: string | null;
  topicId: string | null;
  topicTab: TopicTab;
  courseTab: 'materias' | 'biblioteca';
  libraryTab: LibraryTab;
  returnTopic: { subjectId: string; topicId: string } | null;
  timer: Timer;
  sound: Sound;
  toast: { id: number; text: string } | null;
  now: number;

  init(): Promise<void>;
  go(v: View): void;
  openShortcuts(): void;
  openSummaries(): void;
  openLibrary(tab?: LibraryTab): void;
  setCourseTab(t: 'materias' | 'biblioteca'): void;
  setLibraryTab(t: LibraryTab): void;
  openTopic(subjectId: string, topicId: string, opts?: { tab?: TopicTab }): void;
  closeTopic(): void;
  setTopicTab(tab: TopicTab): void;
  setReturnTopic(ctx: { subjectId: string; topicId: string } | null): void;
  returnToTopic(): void;
  recordLastStudied(item: Omit<LastStudied, 'at'>): void;
  commandOpen: boolean;
  toggleCommand(open?: boolean): void;
  sidebarCollapsed: boolean;
  sidebarAutoMode: SidebarAutoMode | null;
  sidebarAutoOverride: SidebarAutoOverride;
  toggleSidebar(collapsed?: boolean): void;
  setSidebarAutoMode(mode: SidebarAutoMode | null): void;
  flashcardReviewActive: boolean;
  setFlashcardReviewActive(active: boolean): void;
  mobileSubjectOpen: boolean;
  setMobileSubjectOpen(open: boolean): void;
  settingsTab: 'geral' | 'flashcards' | 'atalhos' | 'dados' | 'atualizacoes';
  setSettingsTab(t: 'geral' | 'flashcards' | 'atalhos' | 'dados' | 'atualizacoes'): void;
  materialsTab: 'arquivos' | 'resumos' | 'lixeira';
  setMaterialsTab(t: 'arquivos' | 'resumos' | 'lixeira'): void;
  notify(text: string): void;
  loadDemo(): void;
  startEmpty(): void;
  replaceData(d: Data, opts?: { preserveDiskLogs?: boolean }): void;
  restoreBackupData(d: Data, opts?: { hasBackupLogs?: boolean }): Promise<void>;
  retryDataLoad(): Promise<boolean>;
  acceptRecoveredData(): Promise<void>;
  startFreshAfterError(): Promise<void>;

  // sessões de estudo (registro manual e edição)
  manualSessionOpen: boolean;
  setManualSessionOpen(open: boolean): void;
  addManualSession(input: { date: string; minutes: number; subjectId?: string }): string;
  updateSession(id: string, patch: { date?: string; minutes?: number; subjectId?: string | null }): void;
  removeSession(id: string): void;

  // edital / matérias
  selectSubject(id: string | null): void;
  addSubject(name: string): string;
  updateSubject(id: string, patch: Partial<Subject>): void;
  removeSubject(id: string): void;
  moveSubject(id: string, dir: -1 | 1): void;
  addTopics(subjectId: string, items: { title: string; level: number }[]): void;
  updateTopic(subjectId: string, topicId: string, patch: Partial<Topic>): void;
  removeTopic(subjectId: string, topicId: string): void;
  moveTopic(subjectId: string, from: number, to: number): void;
  importEdital(blocks: { subject?: string; topics: { title: string; level: number }[] }[], fallbackSubjectId?: string): number;

  // tarefas
  tasksOpen: boolean;
  toggleTasks(open?: boolean): void;
  addTask(t: Partial<Task> & { title: string }): Task;
  updateTask(id: string, patch: Partial<Task>): void;
  removeTask(id: string): void;
  clearDone(): void;

  // pdfs
  pdfOpen: string | null;
  pdfSplit: string | null;
  webPdfId: string | null;
  pdfJump: { id: string; page: number; seq: number; target?: 'pdf' | 'web' } | null;
  addPdfs(list: { path: string; name: string }[]): string[];
  openPdf(id: string | null, page?: number): void;
  openPdfSplit(id: string | null): void;
  openWebPdf(id: string | null, page?: number): void;
  closePdfSplit(): void;
  closePdfTab(id: string): void;
  movePdfTab(fromId: string, toId: string, after?: boolean): void;
  openPdfPath(path: string, name?: string): void;
  updatePdf(id: string, p: Partial<PdfDoc>): void;
  relocatePdf(id: string, newPath: string): Promise<boolean>;
  addPdfExcerpt(pdfId: string, ex: Omit<PdfExcerpt, 'id'>): string;
  updatePdfExcerpt(pdfId: string, excerptId: string, patch: Partial<Omit<PdfExcerpt, 'id'>>): void;
  removePdfExcerpt(pdfId: string, excerptId: string): void;
  removePdf(id: string): void;
  setEditalPdf(id?: string): void;

  // redações
  addEssay(e: Omit<Essay, 'id' | 'createdAt' | 'updatedAt'>): string;
  updateEssay(id: string, patch: Partial<Essay>): void;
  removeEssay(id: string): void;
  addEssayTheme(t: Omit<EssayThemeItem, 'id' | 'createdAt'>): string;
  removeEssayTheme(id: string): void;

  // questões
  questionJump: { id: string; seq: number } | null;
  questionsFilterIntent: { status: 'review-due'; seq: number } | null;
  jumpToQuestion(id: string): void;
  openDueQuestions(): void;
  clearQuestionsFilterIntent(): void;
  addQuestions(items: Omit<StudyQuestion, 'id' | 'createdAt' | 'attempts'>[]): string[];
  answerQuestion(id: string, selectedOptionId: string, eliminatedIds?: string[]): boolean;
  updateQuestion(id: string, patch: Partial<StudyQuestion>): void;
  removeQuestion(id: string): void;
  resetQuestionAttempts(ids?: string[]): void;
  addQuestionLog(log: Omit<QuestionPracticeLog, 'id' | 'at'> & { at?: number }): string;
  removeQuestionLog(id: string): void;

  // resumos
  summaryOpen: string | null;
  webSummaryId: string | null;
  summaryJump: { id: string; highlightId?: string; seq: number; target?: 'summary' | 'web' } | null;
  summaryScrolls: Record<string, number>;
  summaryDraft: { subjectId?: string; topicIds?: string[] } | null;
  openSummary(id: string | null, highlightId?: string): void;
  openWebSummary(id: string | null, highlightId?: string): void;
  setSummaryScroll(id: string, top: number): void;
  startNewSummary(draft?: { subjectId?: string; topicIds?: string[] }): void;
  clearSummaryDraft(): void;
  addSummary(s: Omit<Summary, 'id' | 'createdAt' | 'updatedAt' | 'readCount'>, fixedId?: string): string;
  updateSummary(id: string, patch: Partial<Summary>): void;
  removeSummary(id: string): void;
  moveSummary(fromId: string, toId: string, after?: boolean): void;
  sortSummariesAlphabetically(subjectId?: string): void;

  // flashcards (FSRS-5)
  flashcardSearch: { query: string; seq: number } | null;
  searchFlashcards(query: string): void;
  clearFlashcardSearch(): void;
  flashcardExploreQuery: { query: string; seq: number } | null;
  openFlashcardsExplore(query: string): void;
  clearFlashcardExploreQuery(): void;
  addFlashcard(input: FlashcardInput): string[];
  addFlashcardsBatch(items: FlashcardInput[]): string[];
  importFlashcardsBatch(items: FlashcardInput[], opts?: FlashcardImportOptions): FlashcardImportResult;
  updateFlashcard(id: string, patch: Partial<FlashcardInput & { suspended?: boolean; buriedUntil?: string }>): void;
  removeFlashcard(id: string): void;
  removeClozeCard(id: string): void;
  removeFlashcardsBatch(ids: string[]): void;
  reviewFlashcard(id: string, rating: FlashcardRating, durationMs?: number): FlashcardUndoSnapshot | null;
  restoreFlashcardSnapshot(snap: FlashcardUndoSnapshot): void;
  toggleSuspendFlashcard(id: string): void;
  setFlashcardsSuspendedBatch(ids: string[], suspended: boolean): void;
  resetFlashcardProgress(id: string): void;
  resetFlashcardsBatch(ids: string[]): void;
  moveFlashcardsDeck(ids: string[], subjectId?: string): void;
  renameFlashcardTag(oldPath: string, newPath: string, scopeIds?: string[]): number;
  removeFlashcardTag(targetPath: string, scopeIds?: string[]): number;
  updateFlashcardsTagsBatch(ids: string[], opts: { add?: string[]; remove?: string[] }): number;
  updateFlashcardSettings(patch: Partial<FlashcardSettings>): void;
  updateFlashcardDeckOverride(deckId: string, override: FlashcardDeckOverride | null): void;
  moveFlashcardDeckHierarchy(orderedIds: string[], draggedId: string, targetId: string, position: DeckDropPosition): void;
  toggleFlashcardDeckCollapsed(deckId: string): void;

  // lixeira
  restoreTrashItem(trashId: string): boolean;
  purgeTrashItem(trashId: string): void;
  emptyTrash(): void;

  // ajustes
  updateSettings(p: Partial<Settings>): void;
  updateKeybinding(id: string, combo: string | null): void;
  resetKeybinding(id: string): void;
  resetAllKeybindings(): void;

  // cronômetro automático
  start(): void;
  pause(): void;
  pauseAt(at: number, reason?: 'suspend' | 'lock-screen'): void;
  deductIdleTime(deductMs: number): void;
  addBackgroundTime(ms: number, resume?: boolean): void;
  reset(): void;
  commitAndReset(): void;
  setTimerSubject(id?: string): void;
  reportStudySubject(id?: string | null): void;
  flushTimer(): void;
  tick(): void;

  // som e playlists
  playStation(st: Station): void;
  toggleStationPlay(): void;
  stopStation(): void;
  setRadioVolume(v: number): void;
  setAmbient(id: AmbientId, v: number): void;
  addStation(s: Omit<Station, 'id' | 'custom'>): void;
  removeStation(id: string): void;
  restoreDefaultStations(): void;
  addPlaylist(name: string): string;
  renamePlaylist(id: string, name: string): void;
  removePlaylist(id: string): void;
  addPlaylistTracks(playlistId: string, tracks: Omit<PlaylistTrack, 'id'>[]): void;
  removePlaylistTrack(playlistId: string, trackId: string): void;
  movePlaylistTrack(playlistId: string, from: number, to: number): void;
  playTrack(playlistId: string, trackId: string): void;
  toggleTrackPlay(): void;
  stopTrack(): void;
  nextTrack(auto?: boolean): void;
  prevTrack(): void;
  toggleShuffle(): void;
  toggleRepeat(): void;
  setShowVideo(v: boolean): void;
}

let pdfJumpSeq = 0;
let summaryJumpSeq = 0;
let questionJumpSeq = 0;
let flashcardSearchSeq = 0;
let flashcardExploreSeq = 0;
const SIDEBAR_COLLAPSED_KEY = 'vertice-sidebar-collapsed-v1';
function loadSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

let saveTimer: any = null;
let lastSaveErrorAt = 0;
let lastSavedPayload = '';
function notifySaveError() {
  const now = Date.now();
  if (now - lastSaveErrorAt < 60000) return;
  lastSaveErrorAt = now;
  useStore.getState().notify('Não consegui salvar seus dados. Verifique o espaço em disco.');
}
function stripLogsForDisk(data: Data): Data {
  if (!data.flashcardLogs || data.flashcardLogs.length === 0) return data;
  return { ...data, flashcardLogs: [] };
}

function externalizeHtmlImages(html: string): string {
  if (!html || !/data:image\//i.test(html)) return html;
  return html.replace(
    /(<img\b[^>]*?\bsrc\s*=\s*)(["'])(data:image\/[^"']+)\2/gi,
    (full, prefix: string, quote: string, dataUrl: string) => {
      const saved = bridge.fcImageSaveSync(dataUrl);
      if (!saved || saved === dataUrl) return full;
      return `${prefix}${quote}${saved}${quote}`;
    },
  );
}

function externalizeOcclusionImage(occ?: FlashcardOcclusion): FlashcardOcclusion | undefined {
  if (!occ || !occ.image || !/^data:image\//i.test(occ.image)) return occ;
  const saved = bridge.fcImageSaveSync(occ.image);
  if (!saved || saved === occ.image) return occ;
  return { ...occ, image: saved };
}

function applyImportedScheduling(
  base: ReturnType<typeof createInitialFlashcardFields>,
  sched: ImportedCardScheduling | undefined,
  now: number,
): ReturnType<typeof createInitialFlashcardFields> {
  if (!sched) return base;
  const reps = Math.max(0, Math.round(sched.reps || 0));
  const lapses = Math.max(0, Math.round(sched.lapses || 0));
  const scheduledDays = Math.max(0, Math.round(sched.scheduledDays || 0));
  const dueAt = Number.isFinite(sched.dueAt) ? sched.dueAt : base.dueAt;
  const stability =
    typeof sched.stability === 'number' && Number.isFinite(sched.stability) && sched.stability > 0
      ? sched.stability
      : (scheduledDays > 0 ? Math.max(0.4, scheduledDays) : base.stability);
  const difficulty =
    typeof sched.difficulty === 'number' && Number.isFinite(sched.difficulty) && sched.difficulty >= 1
      ? Math.max(1, Math.min(10, sched.difficulty))
      : base.difficulty;
  const lastReviewAt =
    reps > 0
      ? Math.min(now, Math.max(1, dueAt - Math.max(1, scheduledDays) * 86400000))
      : undefined;
  return {
    ...base,
    state: sched.state || base.state,
    dueAt,
    scheduledDays,
    reps,
    lapses,
    stability,
    difficulty,
    ...(lastReviewAt ? { lastReviewAt } : {}),
  };
}

function runSave(data: Data, force = false) {
  if (useStore.getState().writeLocked) return;
  const payload = stripLogsForDisk(data);
  let serialized = '';
  try {
    serialized = JSON.stringify(payload);
  } catch {
    serialized = '';
  }
  if (!force && serialized && serialized === lastSavedPayload) return;
  if (serialized) lastSavedPayload = serialized;
  Promise.resolve(bridge.save(payload))
    .then((res) => {
      if (res && typeof res === 'object' && res.blocked) {
        lastSavedPayload = '';
        return;
      }
      if (!res || (typeof res === 'object' && !res.ok)) {
        lastSavedPayload = '';
        notifySaveError();
      }
    })
    .catch(() => {
      lastSavedPayload = '';
      notifySaveError();
    });
}
function persist(data: Data) {
  if (useStore.getState().writeLocked) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => runSave(data), 450);
}
function persistNow(data: Data) {
  if (useStore.getState().writeLocked) return;
  clearTimeout(saveTimer);
  runSave(data, true);
}

function mergeWithEmpty(d: Partial<Data>): Data {
  const base = emptyData();
  const { shortcuts: _legacyShortcuts, videos: _legacyVideos, ...rest } = d as Partial<Data> & { shortcuts?: unknown; videos?: unknown };
  const rawSettings = (rest.settings && typeof rest.settings === 'object' ? rest.settings : {}) as Record<string, unknown>;
  const {
    focus: _f,
    ankiFocus: _af,
    short: _sh,
    long: _lg,
    longEvery: _le,
    autoStart: _as,
    chime: _ch,
    notifications: _nt,
    ...cleanSettings
  } = rawSettings;
  const mergedSettings: Settings = {
    ...defaultSettings,
    ...(cleanSettings as Partial<Settings>),
    flashcards: resolveFlashcardSettings(rest.settings?.flashcards),
    keybindings: sanitizeKeybindingsMap(rest.settings?.keybindings),
  };
  return {
    ...base,
    ...rest,
    subjects: Array.isArray(rest.subjects) ? rest.subjects : base.subjects,
    tasks: Array.isArray(rest.tasks) ? rest.tasks : base.tasks,
    sessions: Array.isArray(rest.sessions) ? rest.sessions : base.sessions,
    stations: Array.isArray(rest.stations) ? rest.stations : base.stations,
    hiddenStations: Array.isArray(rest.hiddenStations) ? rest.hiddenStations : base.hiddenStations,
    pdfs: Array.isArray(rest.pdfs) ? rest.pdfs : base.pdfs,
    openPdfIds: Array.isArray(rest.openPdfIds) ? rest.openPdfIds : base.openPdfIds,
    lastStudied: rest.lastStudied && typeof rest.lastStudied === 'object' ? rest.lastStudied : undefined,
    playlists: Array.isArray(rest.playlists) ? rest.playlists : base.playlists,
    lastAudio: rest.lastAudio && typeof rest.lastAudio === 'object' ? rest.lastAudio : undefined,
    essays: Array.isArray(rest.essays) ? rest.essays : base.essays,
    essayThemes: Array.isArray(rest.essayThemes) ? rest.essayThemes : base.essayThemes,
    questions: Array.isArray(rest.questions) ? rest.questions : base.questions,
    questionLogs: Array.isArray(rest.questionLogs) ? rest.questionLogs : base.questionLogs,
    summaries: Array.isArray(rest.summaries) ? rest.summaries : base.summaries,
    flashcards: Array.isArray(rest.flashcards) ? rest.flashcards : base.flashcards,
    flashcardLogs: Array.isArray(rest.flashcardLogs) ? rest.flashcardLogs : base.flashcardLogs,
    trash: Array.isArray(rest.trash) ? rest.trash : base.trash,
    settings: mergedSettings,
  };
}
// Ao fechar: preserva o estado atual do cronômetro (sem zerar), garante o tempo já contado no histórico e grava de forma síncrona
let lastUnloadFlush = 0;
function flushBeforeUnload() {
  clearTimeout(saveTimer);
  const st = useStore.getState();
  if (!st.loaded || st.writeLocked) return;
  const now = Date.now();
  if (now - lastUnloadFlush < 1000) return;
  lastUnloadFlush = now;
  st.flushTimer();
  clearTimeout(saveTimer);
  if (useStore.getState().writeLocked) return;
  bridge.saveSync(stripLogsForDisk(useStore.getState().data));
}
if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushBeforeUnload);
  window.addEventListener('pagehide', flushBeforeUnload);
}

const readSoundPrefs = (): { radioVolume?: number; lastAudio?: LastAudio } => {
  try {
    return JSON.parse(localStorage.getItem('vertice-sound') || '{}') || {};
  } catch {
    return {};
  }
};

const writeSoundPrefs = (patch: { radioVolume?: number; lastAudio?: LastAudio | null }) => {
  try {
    const cur = readSoundPrefs();
    const next: Record<string, unknown> = { ...cur };
    if (patch.radioVolume !== undefined) next.radioVolume = patch.radioVolume;
    if (patch.lastAudio === null) delete next.lastAudio;
    else if (patch.lastAudio !== undefined) next.lastAudio = patch.lastAudio;
    localStorage.setItem('vertice-sound', JSON.stringify(next));
  } catch {}
};

const loadSound = (): Sound => {
  const s = readSoundPrefs();
  return {
    stationId: null, status: 'idle', radioVolume: s.radioVolume ?? 0.6, ambient: {},
    playlistId: null, trackId: null, trackPlaying: false, trackShuffle: false, trackRepeat: 'all', showVideo: false,
  };
};

export const useStore = create<State>((set, get) => {
  const mut = (fn: (d: Data) => Data) => {
    const prev = get().data;
    const nextRaw = fn(prev);
    const data = nextRaw === prev ? prev : stampSyncChanges(prev, nextRaw);
    set({ data });
    persist(data);
  };
  const mapSubject = (id: string, fn: (s: Subject) => Subject) =>
    mut((d) => ({ ...d, subjects: d.subjects.map((s) => (s.id === id ? fn(s) : s)) }));

  audio.onRadioStatus((status) => set((s) => ({ sound: { ...s.sound, status } })));
  if (!bridge.native) {
    onWebStorageQuotaError((msg) => {
      try {
        useStore.getState().notify(msg);
      } catch {}
    });
  }

  return {
    loaded: false,
    dataRecovery: null,
    writeLocked: false,
    data: emptyData(),
    view: 'inicio',
    subjectId: null,
    topicId: null,
    topicTab: 'pdfs',
    courseTab: 'materias',
    libraryTab: 'arquivos',
    returnTopic: null,
    timer: freshTimer(),
    sound: loadSound(),
    toast: null,
    now: Date.now(),
    flashcardSearch: null,
    flashcardExploreQuery: null,
    sidebarCollapsed: loadSidebarCollapsed(),
    sidebarAutoMode: null,
    sidebarAutoOverride: null,
    flashcardReviewActive: false,
    mobileSubjectOpen: false,

    async init() {
      const res: DataLoadResult = await bridge.load();
      const wantsDemo = new URLSearchParams(location.search).has('demo') || import.meta.env.VITE_PREVIEW === '1';

      const hydrateData = (raw: Data, allowDemoSeed: boolean) => {
        const hadSummariesField = Array.isArray(raw.summaries);
        const prefs = readSoundPrefs();
        let data: Data = mergeWithEmpty({
          ...raw,
          lastAudio: raw.lastAudio ?? prefs.lastAudio,
        });
        let seededDemoSummaries = false;
        if (allowDemoSeed && wantsDemo && !hadSummariesField && data.subjects.length > 0) {
          data = { ...data, summaries: createDemoSummaries(data.subjects) };
          seededDemoSummaries = true;
        }
        const restored = restoreTimer(data);
        const nextData = restored.dirty
          ? { ...data, sessions: restored.sessions, timer: toSavedTimer(restored.timer, Date.now()) }
          : data;
        return { nextData, timer: restored.timer, shouldPersist: restored.dirty || seededDemoSummaries };
      };

      const mergeLogsReadOnly = (diskLogs: FlashcardReviewLog[], embeddedLogs: FlashcardReviewLog[]): FlashcardReviewLog[] => {
        if (!embeddedLogs.length) return diskLogs;
        const seen = new Set(diskLogs.map((l) => l.id));
        const extra = embeddedLogs.filter((l) => l?.id && !seen.has(l.id));
        if (!extra.length) return diskLogs;
        return [...diskLogs, ...extra].sort((a, b) => (a.reviewedAt || 0) - (b.reviewedAt || 0));
      };

      if (res.status === 'recovered') {
        const { nextData, timer } = hydrateData(res.data as Data, false);
        const diskLogs = await bridge.fcLogsLoad().catch(() => []);
        const combinedLogs = mergeLogsReadOnly(diskLogs, nextData.flashcardLogs || []);
        set({
          data: { ...nextData, flashcardLogs: combinedLogs },
          loaded: true,
          writeLocked: true,
          dataRecovery: {
            status: 'recovered',
            backupDate: res.backupDate,
            backupFile: res.backupFile,
            backupTimestamp: res.backupTimestamp,
            error: res.error,
            reason: res.reason,
          },
          subjectId: nextData.subjects[0]?.id ?? null,
          timer,
        });
        return;
      }

      if (res.status === 'error') {
        const empty = emptyData();
        const prefs = readSoundPrefs();
        set({
          loaded: true,
          writeLocked: true,
          dataRecovery: {
            status: 'error',
            error: res.error,
          },
          data: { ...empty, lastAudio: prefs.lastAudio },
          timer: freshTimer(),
        });
        return;
      }

      let rawData: Data | null = res.status === 'ok' ? (res.data as Data) : null;
      if (wantsDemo && (!rawData || !rawData.subjects?.length)) {
        rawData = demoData();
      }

      if (rawData) {
        const { nextData, timer, shouldPersist } = hydrateData(rawData, true);
        const legacyLogs = Array.isArray(rawData.flashcardLogs) ? rawData.flashcardLogs : [];
        const logs = legacyLogs.length
          ? await bridge.fcLogsMigrate(legacyLogs).catch(() => legacyLogs)
          : await bridge.fcLogsLoad().catch(() => []);
        let finalData: Data = { ...nextData, flashcardLogs: logs };
        let didSyncMigrate = false;
        if (needsSyncMigration(finalData)) {
          const mig = await migrateDataForSync(finalData, {
            createBackup: async (snapshot) => {
              if (bridge.savePreMigrationBackup) {
                return bridge.savePreMigrationBackup('pre-sync-v1', snapshot);
              }
              return true;
            },
          });
          if (mig.migrated) {
            finalData = mig.data;
            didSyncMigrate = true;
          }
        }
        set({
          data: finalData,
          loaded: true,
          writeLocked: false,
          dataRecovery: null,
          subjectId: finalData.subjects[0]?.id ?? null,
          timer,
        });
        if (didSyncMigrate) persistNow(finalData);
        else if (shouldPersist || legacyLogs.length > 0) persist(finalData);
      } else {
        const empty = emptyData();
        const prefs = readSoundPrefs();
        const logs = await bridge.fcLogsLoad().catch(() => []);
        set({
          loaded: true,
          writeLocked: false,
          dataRecovery: null,
          data: { ...empty, lastAudio: prefs.lastAudio, flashcardLogs: logs, syncSchemaVersion: 1, syncTombstones: [] },
          timer: freshTimer(),
        });
      }
    },

    go(view) {
      if (view === 'tarefas') { set((s) => ({ tasksOpen: !s.tasksOpen })); return; }
      if (view === 'ajustes') set({ view, settingsTab: 'geral' });
      else if (view === 'edital') set({ view: 'edital', courseTab: 'materias' });
      else set({ view });
    },
    openShortcuts() { set({ view: 'ajustes', settingsTab: 'atalhos' }); },
    openSummaries() { set({ view: 'biblioteca', libraryTab: 'resumos', materialsTab: 'resumos', summaryOpen: null, returnTopic: null }); },
    openLibrary(tab = 'arquivos') {
      if (tab === 'questoes') {
        set({ view: 'questoes', libraryTab: 'arquivos', pdfOpen: null, summaryOpen: null, returnTopic: null });
        return;
      }
      if (tab === 'flashcards') {
        set({ view: 'flashcards', pdfOpen: null, summaryOpen: null, returnTopic: null });
        return;
      }
      const matTab = tab === 'resumos' ? 'resumos' : tab === 'lixeira' ? 'lixeira' : 'arquivos';
      set({
        view: 'biblioteca',
        libraryTab: tab,
        materialsTab: matTab,
        pdfOpen: null,
        summaryOpen: null,
        returnTopic: null,
      });
    },
    setCourseTab(courseTab) {
      if (courseTab === 'biblioteca') {
        set({ view: 'biblioteca', courseTab: 'materias' });
        return;
      }
      set({ courseTab: 'materias' });
    },
    setLibraryTab(libraryTab) {
      if (libraryTab === 'questoes') {
        set({ view: 'questoes', libraryTab: 'arquivos' });
        return;
      }
      if (libraryTab === 'flashcards') {
        set({ view: 'flashcards' });
        return;
      }
      const matTab = libraryTab === 'resumos' ? 'resumos' : libraryTab === 'lixeira' ? 'lixeira' : 'arquivos';
      set({ libraryTab, materialsTab: matTab });
    },
    openTopic(subjectId, topicId, opts) {
      const st = get();
      const subj = st.data.subjects.find((s) => s.id === subjectId);
      const topic = subj?.topics.find((t) => t.id === topicId);
      const isMobileWeb =
        !bridge.native
        && typeof window !== 'undefined'
        && typeof window.matchMedia === 'function'
        && window.matchMedia('(max-width: 759px)').matches;
      const tab = opts?.tab || (isMobileWeb ? 'resumos' : 'pdfs');
      set({
        view: 'edital',
        courseTab: 'materias',
        subjectId,
        topicId,
        topicTab: tab,
        returnTopic: null,
      });
      if (subj && topic) {
        get().recordLastStudied({
          subjectId,
          topicId,
          kind: 'topic',
          title: topic.title,
        });
      }
    },
    closeTopic() { set({ topicId: null }); },
    setTopicTab(topicTab) { set({ topicTab }); },
    setReturnTopic(returnTopic) { set({ returnTopic }); },
    returnToTopic() {
      const rt = get().returnTopic;
      if (rt) {
        set({
          view: 'edital',
          courseTab: 'materias',
          subjectId: rt.subjectId,
          topicId: rt.topicId,
          returnTopic: null,
          pdfOpen: null,
          summaryOpen: null,
        });
      } else {
        set({ view: 'biblioteca', pdfOpen: null, summaryOpen: null });
      }
    },
    recordLastStudied(item) {
      const next: LastStudied = { ...item, at: Date.now() };
      mut((d) => ({ ...d, lastStudied: next }));
    },
    commandOpen: false,
    toggleCommand(open) { set((s) => ({ commandOpen: open ?? !s.commandOpen })); },
    toggleSidebar(collapsed) {
      const st = get();
      const currentEffective = resolveEffectiveSidebarCollapsed(st);
      const next = typeof collapsed === 'boolean' ? collapsed : !currentEffective;
      if (st.sidebarAutoMode !== null) {
        set({ sidebarAutoOverride: { mode: st.sidebarAutoMode, collapsed: next } });
        return;
      }
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? '1' : '0');
      } catch {}
      set({ sidebarCollapsed: next });
    },
    setSidebarAutoMode(mode) {
      const st = get();
      if (st.sidebarAutoMode === mode) return;
      set({
        sidebarAutoMode: mode,
        sidebarAutoOverride:
          mode !== null && st.sidebarAutoOverride?.mode === mode ? st.sidebarAutoOverride : null,
      });
    },
    setFlashcardReviewActive(active) {
      if (get().flashcardReviewActive === active) return;
      set({ flashcardReviewActive: active });
    },
    setMobileSubjectOpen(mobileSubjectOpen) {
      set({ mobileSubjectOpen });
    },
    tasksOpen: false,
    toggleTasks(open) { set((s) => ({ tasksOpen: open ?? !s.tasksOpen })); },
    settingsTab: 'geral',
    setSettingsTab(settingsTab) { set({ settingsTab }); },
    materialsTab: 'arquivos',
    setMaterialsTab(materialsTab) { set({ materialsTab }); },
    addManualSession({ date, minutes, subjectId }) {
      const id = uid();
      const mins = Math.max(1, Math.min(1440, Math.round(minutes)));
      const start = sessionTimestampForDay(date);
      const next: Session = { id, start, minutes: mins, ...(subjectId ? { subjectId } : {}) };
      mut((d) => ({ ...d, sessions: [...d.sessions, next] }));
      return id;
    },
    updateSession(id, patch) {
      mut((d) => ({
        ...d,
        sessions: d.sessions.map((s) => {
          if (s.id !== id) return s;
          const nextMinutes = patch.minutes !== undefined
            ? Math.max(1, Math.min(1440, Math.round(patch.minutes)))
            : s.minutes;
          const nextStart = patch.date ? sessionTimestampForDay(patch.date, Date.now(), s.start) : s.start;
          const nextSubjectId = patch.subjectId === undefined
            ? s.subjectId
            : (patch.subjectId || undefined);
          return { ...s, start: nextStart, minutes: nextMinutes, subjectId: nextSubjectId };
        }),
      }));
    },
    removeSession(id) {
      mut((d) => ({ ...d, sessions: d.sessions.filter((s) => s.id !== id) }));
    },
    notify(text) {
      const id = Date.now();
      set({ toast: { id, text } });
      setTimeout(() => { if (get().toast?.id === id) set({ toast: null }); }, 3200);
    },
    loadDemo() {
      const d = { ...demoData(), welcomed: true, timer: undefined };
      set({
        data: d,
        subjectId: d.subjects[0]?.id ?? null,
        topicId: null,
        returnTopic: null,
        pdfOpen: null,
        pdfSplit: null,
        webPdfId: null,
        pdfJump: null,
        summaryOpen: null,
        webSummaryId: null,
        summaryJump: null,
        summaryScrolls: {},
        summaryDraft: null,
        timer: freshTimer(d.subjects[0]?.id),
      });
      bridge.fcLogsReplace(d.flashcardLogs || []).catch(() => {});
      persist(d);
    },
    startEmpty() { mut((d) => ({ ...d, welcomed: true })); },
    replaceData(d, opts) {
      const data = { ...mergeWithEmpty(d), timer: undefined };
      audio.stopRadio();
      set((s) => ({
        data,
        subjectId: data.subjects[0]?.id ?? null,
        topicId: null,
        returnTopic: null,
        pdfOpen: null,
        pdfSplit: null,
        webPdfId: null,
        pdfJump: null,
        summaryOpen: null,
        webSummaryId: null,
        summaryJump: null,
        summaryScrolls: {},
        summaryDraft: null,
        flashcardSearch: null,
        flashcardReviewActive: false,
        manualSessionOpen: false,
        commandOpen: false,
        sound: {
          ...s.sound,
          stationId: null,
          status: 'idle',
          playlistId: null,
          trackId: null,
          trackPlaying: false,
          showVideo: false,
        },
        timer: freshTimer(data.subjects[0]?.id),
      }));
      if (!opts?.preserveDiskLogs) {
        bridge.fcLogsReplace(data.flashcardLogs || []).catch(() => {});
      }
      persistNow(data);
    },
    async restoreBackupData(d, opts) {
      if (get().writeLocked) {
        await bridge.resolveDataRecovery?.('unlock');
        set({ writeLocked: false, dataRecovery: null });
      }
      if (opts?.hasBackupLogs) {
        const restoredLogs = await bridge.fcLogsLoad().catch(() => []);
        get().replaceData({ ...d, flashcardLogs: restoredLogs }, { preserveDiskLogs: true });
      } else {
        get().replaceData(d);
      }
    },
    async retryDataLoad() {
      const rawRes = bridge.resolveDataRecovery
        ? await bridge.resolveDataRecovery('retry')
        : await bridge.load();
      const res = (rawRes && typeof rawRes === 'object' && 'status' in rawRes
        ? rawRes
        : await bridge.load()) as DataLoadResult;

      if (res.status === 'ok') {
        const merged = mergeWithEmpty(res.data as Partial<Data>);
        const restored = restoreTimer(merged);
        const legacyLogs = Array.isArray((res.data as Partial<Data>)?.flashcardLogs)
          ? ((res.data as Partial<Data>).flashcardLogs || [])
          : [];
        const logs = legacyLogs.length
          ? await bridge.fcLogsMigrate(legacyLogs).catch(() => legacyLogs)
          : await bridge.fcLogsLoad().catch(() => []);
        const nextData = restored.dirty
          ? { ...merged, sessions: restored.sessions, timer: toSavedTimer(restored.timer, Date.now()), flashcardLogs: logs }
          : { ...merged, flashcardLogs: logs };
        set({
          data: nextData,
          loaded: true,
          writeLocked: false,
          dataRecovery: null,
          subjectId: nextData.subjects[0]?.id ?? null,
          timer: restored.timer,
        });
        if (restored.dirty || legacyLogs.length > 0) persist(nextData);
        get().notify('Arquivo original carregado.');
        return true;
      }

      if (res.status === 'missing') {
        const empty = emptyData();
        const logs = await bridge.fcLogsLoad().catch(() => []);
        set({
          data: { ...empty, flashcardLogs: logs },
          loaded: true,
          writeLocked: false,
          dataRecovery: null,
          subjectId: null,
          timer: freshTimer(),
        });
        return true;
      }

      if (res.status === 'recovered') {
        const merged = mergeWithEmpty(res.data as Partial<Data>);
        const restored = restoreTimer(merged);
        const diskLogs = await bridge.fcLogsLoad().catch(() => []);
        const seen = new Set(diskLogs.map((l) => l.id));
        const extra = (merged.flashcardLogs || []).filter((l) => l?.id && !seen.has(l.id));
        const logs = extra.length ? [...diskLogs, ...extra] : diskLogs;
        const nextData = restored.dirty
          ? { ...merged, sessions: restored.sessions, timer: toSavedTimer(restored.timer, Date.now()), flashcardLogs: logs }
          : { ...merged, flashcardLogs: logs };
        set({
          data: nextData,
          loaded: true,
          writeLocked: true,
          dataRecovery: {
            status: 'recovered',
            backupDate: res.backupDate,
            backupFile: res.backupFile,
            backupTimestamp: res.backupTimestamp,
            error: res.error,
            reason: res.reason,
          },
          subjectId: nextData.subjects[0]?.id ?? null,
          timer: restored.timer,
        });
        get().notify('O arquivo original ainda não pôde ser lido.');
        return false;
      }

      set({
        loaded: true,
        writeLocked: true,
        dataRecovery: {
          status: 'error',
          error: res.error,
        },
      });
      get().notify('O arquivo original ainda não pôde ser lido.');
      return false;
    },
    async acceptRecoveredData() {
      await bridge.resolveDataRecovery?.('unlock');
      set({ writeLocked: false, dataRecovery: null });
      const cur = get().data;
      if (cur.flashcardLogs?.length) {
        await bridge.fcLogsMigrate(cur.flashcardLogs).catch(() => {});
      }
      persistNow(cur);
      get().notify('Cópia restaurada e salva como arquivo principal.');
    },
    async startFreshAfterError() {
      await bridge.resolveDataRecovery?.('unlock');
      const data = { ...emptyData(), welcomed: true };
      set({
        data,
        loaded: true,
        writeLocked: false,
        dataRecovery: null,
        subjectId: null,
        topicId: null,
        timer: freshTimer(),
      });
      bridge.fcLogsReplace([]).catch(() => {});
      persistNow(data);
      get().notify('Dados reiniciados. O arquivo anterior foi preservado na pasta de dados.');
    },

    /* edital / matérias */
    selectSubject(id) { set({ subjectId: id, topicId: null }); },
    addSubject(name) {
      const id = uid();
      mut((d) => ({ ...d, subjects: [...d.subjects, { id, name, ink: nextInk(d.subjects.map((s) => s.ink)), weight: 1, topics: [] }] }));
      set({ subjectId: id, topicId: null });
      return id;
    },
    updateSubject(id, patch) { mapSubject(id, (s) => ({ ...s, ...patch })); },
    removeSubject(id) {
      if (get().timer.subjectId === id) {
        get().setTimerSubject(undefined);
      }
      mut((d) => {
        const removedSubject = d.subjects.find((s) => s.id === id);
        return {
          ...d,
          subjects: d.subjects.filter((s) => s.id !== id),
          tasks: d.tasks.map((t) => (t.subjectId === id ? { ...t, subjectId: undefined } : t)),
          questions: (d.questions || []).map((q) =>
            q.subjectId === id
              ? { ...q, subjectId: undefined, topicId: undefined, customSubject: q.customSubject || removedSubject?.name }
              : q,
          ),
          questionLogs: (d.questionLogs || []).map((ql) =>
            ql.subjectId === id ? { ...ql, subjectId: undefined, topicId: undefined } : ql,
          ),
          pdfs: (d.pdfs || []).map((p) => {
            const excerpts = p.excerpts?.filter((ex) => ex.subjectId !== id);
            return {
              ...p,
              subjectId: p.subjectId === id ? undefined : p.subjectId,
              topicId: p.subjectId === id ? undefined : p.topicId,
              excerpts: excerpts?.length ? excerpts : undefined,
            };
          }),
          summaries: (d.summaries || []).map((sum) =>
            sum.subjectId === id ? { ...sum, subjectId: undefined, topicIds: [] } : sum,
          ),
          trash: (d.trash || []).map((tr) => {
            if (tr.kind === 'pdf') {
              const excerpts = tr.doc.excerpts?.filter((ex) => ex.subjectId !== id);
              return {
                ...tr,
                doc: {
                  ...tr.doc,
                  subjectId: tr.doc.subjectId === id ? undefined : tr.doc.subjectId,
                  topicId: tr.doc.subjectId === id ? undefined : tr.doc.topicId,
                  excerpts: excerpts?.length ? excerpts : undefined,
                },
              };
            }
            if (tr.kind === 'summary' && tr.summary.subjectId === id) {
              return { ...tr, summary: { ...tr.summary, subjectId: undefined, topicIds: [] } };
            }
            if (tr.kind === 'flashcard' && tr.card.subjectId === id) {
              return { ...tr, card: { ...tr.card, subjectId: undefined, topicId: undefined } };
            }
            if (tr.kind === 'question' && tr.question.subjectId === id) {
              return {
                ...tr,
                question: {
                  ...tr.question,
                  subjectId: undefined,
                  topicId: undefined,
                  customSubject: tr.question.customSubject || removedSubject?.name,
                },
              };
            }
            return tr;
          }),
          flashcards: (d.flashcards || []).map((fc) =>
            fc.subjectId === id ? { ...fc, subjectId: undefined, topicId: undefined } : fc,
          ),
          lastStudied: d.lastStudied?.subjectId === id ? undefined : d.lastStudied,
          timer: d.timer?.subjectId === id ? { ...d.timer, subjectId: undefined } : d.timer,
        };
      });
      set((s) => ({
        subjectId: s.subjectId === id ? (s.data.subjects[0]?.id ?? null) : s.subjectId,
        topicId: s.subjectId === id ? null : s.topicId,
      }));
    },
    moveSubject(id, dir) {
      mut((d) => {
        const arr = [...d.subjects];
        const i = arr.findIndex((s) => s.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= arr.length) return d;
        [arr[i], arr[j]] = [arr[j], arr[i]];
        return { ...d, subjects: arr };
      });
    },
    addTopics(subjectId, items) {
      mapSubject(subjectId, (s) => ({ ...s, topics: [...s.topics, ...items.map((i) => newTopic(i.title, i.level))] }));
    },
    updateTopic(subjectId, topicId, patch) {
      mapSubject(subjectId, (s) => ({
        ...s,
        topics: s.topics.map((t) => {
          if (t.id !== topicId) return t;
          const n = { ...t, ...patch };
          if (patch.done === true && !t.done) n.doneAt = Date.now();
          return n;
        }),
      }));
    },
    removeTopic(subjectId, topicId) {
      mut((d) => ({
        ...d,
        subjects: d.subjects.map((s) => (s.id === subjectId ? { ...s, topics: s.topics.filter((t) => t.id !== topicId) } : s)),
        questions: (d.questions || []).map((q) => (q.topicId === topicId ? { ...q, topicId: undefined } : q)),
        questionLogs: (d.questionLogs || []).map((ql) => (ql.topicId === topicId ? { ...ql, topicId: undefined } : ql)),
        pdfs: (d.pdfs || []).map((p) => {
          const excerpts = p.excerpts?.filter((ex) => ex.topicId !== topicId);
          return {
            ...p,
            topicId: p.topicId === topicId ? undefined : p.topicId,
            excerpts: excerpts?.length ? excerpts : undefined,
          };
        }),
        summaries: (d.summaries || []).map((sum) =>
          sum.topicIds.includes(topicId) ? { ...sum, topicIds: sum.topicIds.filter((tid) => tid !== topicId) } : sum,
        ),
        flashcards: (d.flashcards || []).map((fc) => (fc.topicId === topicId ? { ...fc, topicId: undefined } : fc)),
        lastStudied: d.lastStudied?.topicId === topicId ? undefined : d.lastStudied,
        trash: (d.trash || []).map((tr) => {
          if (tr.kind === 'pdf') {
            const excerpts = tr.doc.excerpts?.filter((ex) => ex.topicId !== topicId);
            return {
              ...tr,
              doc: {
                ...tr.doc,
                topicId: tr.doc.topicId === topicId ? undefined : tr.doc.topicId,
                excerpts: excerpts?.length ? excerpts : undefined,
              },
            };
          }
          if (tr.kind === 'summary' && tr.summary.topicIds.includes(topicId)) {
            return { ...tr, summary: { ...tr.summary, topicIds: tr.summary.topicIds.filter((tid) => tid !== topicId) } };
          }
          if (tr.kind === 'flashcard' && tr.card.topicId === topicId) {
            return { ...tr, card: { ...tr.card, topicId: undefined } };
          }
          if (tr.kind === 'question' && tr.question.topicId === topicId) {
            return { ...tr, question: { ...tr.question, topicId: undefined } };
          }
          return tr;
        }),
      }));
      set((s) => (s.topicId === topicId ? { topicId: null } : {}));
    },
    moveTopic(subjectId, from, to) {
      mapSubject(subjectId, (s) => {
        const arr = [...s.topics];
        const [it] = arr.splice(from, 1);
        arr.splice(to, 0, it);
        return { ...s, topics: arr };
      });
    },
    importEdital(blocks, fallbackSubjectId) {
      let count = 0;
      let firstNew: string | null = null;
      mut((d) => {
        const subjects = [...d.subjects];
        for (const b of blocks) {
          if (!b.topics.length && !b.subject) continue;
          let target: Subject | undefined;
          if (b.subject) {
            target = subjects.find((s) => s.name.toLowerCase() === b.subject!.toLowerCase());
            if (!target) {
              target = { id: uid(), name: b.subject, ink: nextInk(subjects.map((s) => s.ink)), weight: 1, topics: [] };
              subjects.push(target);
              firstNew = firstNew ?? target.id;
            }
          } else target = subjects.find((s) => s.id === fallbackSubjectId);
          if (!target) continue;
          const idx = subjects.indexOf(target);
          subjects[idx] = { ...target, topics: [...target.topics, ...b.topics.map((t) => newTopic(t.title, t.level))] };
          count += b.topics.length;
        }
        return { ...d, subjects };
      });
      if (firstNew) set({ subjectId: firstNew });
      return count;
    },

    /* tarefas */
    addTask(t) {
      const task: Task = { id: uid(), done: false, priority: 0, createdAt: Date.now(), ...t };
      mut((d) => ({ ...d, tasks: [task, ...d.tasks] }));
      return task;
    },
    updateTask(id, patch) {
      mut((d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === id ? { ...t, ...patch, doneAt: patch.done === true ? Date.now() : patch.done === false ? undefined : t.doneAt } : t)) }));
    },
    removeTask(id) { mut((d) => ({ ...d, tasks: d.tasks.filter((t) => t.id !== id) })); },
    clearDone() { mut((d) => ({ ...d, tasks: d.tasks.filter((t) => !t.done) })); },

    manualSessionOpen: false,
    setManualSessionOpen(manualSessionOpen) { set({ manualSessionOpen }); },

    pdfOpen: null,
    pdfSplit: null,
    webPdfId: null,
    pdfJump: null,
    addPdfs(list) {
      const ids: string[] = [];
      mut((d) => {
        const pdfs = [...(d.pdfs || [])];
        for (const f of list) {
          const ex = pdfs.find((p) => p.path.toLowerCase() === f.path.toLowerCase());
          if (ex) { ids.push(ex.id); continue; }
          const doc: PdfDoc = { id: uid(), path: f.path, name: f.name, pages: 0, lastPage: 1, addedAt: Date.now(), openedAt: 0 };
          pdfs.unshift(doc); ids.push(doc.id);
        }
        return { ...d, pdfs };
      });
      return ids;
    },
    openPdf(id, page) {
      if (!id) {
        get().openLibrary('arquivos');
        return;
      }
      const targetPage = page && page >= 1 ? Math.floor(page) : undefined;
      const doc = (get().data.pdfs || []).find((p) => p.id === id);
      mut((d) => {
        const openPdfIds = [...(d.openPdfIds || [])];
        if (!openPdfIds.includes(id)) openPdfIds.push(id);
        return {
          ...d,
          openPdfIds,
          pdfs: (d.pdfs || []).map((p) => (p.id === id ? { ...p, openedAt: Date.now() } : p)),
          lastStudied: doc
            ? { subjectId: doc.subjectId || '', topicId: doc.topicId, kind: 'pdf' as const, itemId: doc.id, title: doc.name, at: Date.now() }
            : d.lastStudied,
        };
      });
      set((s) => {
        const jump = targetPage ? { id, page: targetPage, seq: ++pdfJumpSeq, target: 'pdf' as const } : s.pdfJump;
        if (targetPage && s.pdfSplit === id && s.pdfOpen) {
          return { pdfJump: jump, view: 'pdf', materialsTab: 'arquivos' };
        }
        return {
          pdfOpen: id,
          pdfSplit: s.pdfSplit === id ? s.pdfOpen : s.pdfSplit,
          pdfJump: jump,
          view: 'pdf',
          materialsTab: 'arquivos',
        };
      });
    },
    openPdfSplit(id) {
      if (!id || id === get().pdfOpen) {
        set({ pdfSplit: null });
        return;
      }
      mut((d) => {
        const openPdfIds = [...(d.openPdfIds || [])];
        if (!openPdfIds.includes(id)) openPdfIds.push(id);
        return {
          ...d,
          openPdfIds,
          pdfs: (d.pdfs || []).map((p) => (p.id === id ? { ...p, openedAt: Date.now() } : p)),
        };
      });
      if (!get().pdfOpen) set({ pdfOpen: id, pdfSplit: null, view: 'pdf', materialsTab: 'arquivos' });
      else set({ pdfSplit: id, view: 'pdf', materialsTab: 'arquivos' });
    },
    openWebPdf(id, page) {
      const targetPage = page && page >= 1 ? Math.floor(page) : undefined;
      if (id) {
        mut((d) => ({
          ...d,
          pdfs: (d.pdfs || []).map((p) => (p.id === id ? { ...p, openedAt: Date.now() } : p)),
        }));
      }
      set((s) => ({
        webPdfId: id,
        webSummaryId: id ? null : s.webSummaryId,
        pdfJump: id && targetPage ? { id, page: targetPage, seq: ++pdfJumpSeq, target: 'web' as const } : s.pdfJump,
      }));
    },
    closePdfSplit() {
      set({ pdfSplit: null });
    },
    closePdfTab(id) {
      const curOpen = get().pdfOpen;
      const curSplit = get().pdfSplit;
      const list = [...(get().data.openPdfIds || [])];
      const idx = list.indexOf(id);
      const nextList = list.filter((x) => x !== id);
      mut((d) => ({ ...d, openPdfIds: nextList }));
      if (curOpen === id) {
        if (curSplit && curSplit !== id) {
          set({ pdfOpen: curSplit, pdfSplit: null });
        } else {
          const nextActive = nextList[idx] ?? nextList[idx - 1] ?? null;
          set({ pdfOpen: nextActive, pdfSplit: null });
          if (!nextActive && get().view === 'pdf') {
            if (get().returnTopic) get().returnToTopic();
            else get().openLibrary('arquivos');
          }
        }
      } else if (curSplit === id) {
        set({ pdfSplit: null });
      }
    },
    movePdfTab(fromId, toId, after = false) {
      if (fromId === toId) return;
      mut((d) => {
        const pdfs = d.pdfs || [];
        const list = [...(d.openPdfIds || [])].filter((id) => pdfs.some((p) => p.id === id));
        const curOpen = get().pdfOpen;
        const curSplit = get().pdfSplit;
        if (curOpen && !list.includes(curOpen) && pdfs.some((p) => p.id === curOpen)) list.push(curOpen);
        if (curSplit && !list.includes(curSplit) && pdfs.some((p) => p.id === curSplit)) list.push(curSplit);
        const from = list.indexOf(fromId);
        const to = list.indexOf(toId);
        if (from < 0 || to < 0) return d;
        let insertAt = to + (after ? 1 : 0);
        if (from < insertAt) insertAt--;
        if (insertAt === from) return d;
        const [item] = list.splice(from, 1);
        list.splice(insertAt, 0, item);
        return { ...d, openPdfIds: list };
      });
    },
    openPdfPath(path, name) {
      const [id] = get().addPdfs([{ path, name: name || path.split(/[\\/]/).pop()!.replace(/\.pdf$/i, '') }]);
      get().openPdf(id);
    },
    updatePdf(id, p) { mut((d) => ({ ...d, pdfs: (d.pdfs || []).map((x) => (x.id === id ? { ...x, ...p } : x)) })); },
    async relocatePdf(id, newPath) {
      const cleanNew = String(newPath || '').trim();
      if (!cleanNew) return false;
      const curData = get().data;
      const doc = (curData.pdfs || []).find((p) => p.id === id);
      if (!doc) return false;
      const oldPath = doc.path;
      if (oldPath === cleanNew) return true;
      const oldNotes = oldPath ? await bridge.pdfNotesGet(oldPath).catch(() => null) : null;
      if (Array.isArray(oldNotes) && oldNotes.length > 0) {
        const targetExisting = await bridge.pdfNotesGet(cleanNew).catch(() => null);
        if (!Array.isArray(targetExisting) || targetExisting.length === 0) {
          await bridge.pdfNotesSet(cleanNew, oldNotes).catch(() => false);
        }
      }
      mut((d) => ({
        ...d,
        pdfs: (d.pdfs || []).map((x) => (x.id === id ? { ...x, path: cleanNew } : x)),
      }));
      if (oldPath && oldPath.toLowerCase() !== cleanNew.toLowerCase()) {
        const afterData = get().data;
        const oldLower = oldPath.toLowerCase();
        const stillUsed =
          (afterData.pdfs || []).some((p) => p.path.toLowerCase() === oldLower) ||
          (afterData.trash || []).some((t) => t.kind === 'pdf' && t.doc.path.toLowerCase() === oldLower);
        if (!stillUsed) {
          bridge.pdfNotesSet(oldPath, []).catch(() => {});
        }
      }
      return true;
    },
    addPdfExcerpt(pdfId, ex) {
      const id = uid();
      const startPage = Math.max(1, Math.floor(ex.startPage));
      const endPage = ex.endPage && ex.endPage >= startPage ? Math.floor(ex.endPage) : undefined;
      const label = ex.label?.trim() || undefined;
      const item: PdfExcerpt = { id, subjectId: ex.subjectId, topicId: ex.topicId, startPage, endPage, label };
      mut((d) => ({
        ...d,
        pdfs: (d.pdfs || []).map((p) => {
          if (p.id !== pdfId) return p;
          const next = [...(p.excerpts || []), item].sort((a, b) => a.startPage - b.startPage);
          return { ...p, subjectId: p.subjectId || ex.subjectId, excerpts: next };
        }),
      }));
      return id;
    },
    updatePdfExcerpt(pdfId, excerptId, patch) {
      mut((d) => ({
        ...d,
        pdfs: (d.pdfs || []).map((p) => {
          if (p.id !== pdfId) return p;
          const next = (p.excerpts || []).map((ex) => {
            if (ex.id !== excerptId) return ex;
            const merged = { ...ex, ...patch };
            const startPage = Math.max(1, Math.floor(merged.startPage));
            const endPage = merged.endPage && merged.endPage >= startPage ? Math.floor(merged.endPage) : undefined;
            const label = merged.label?.trim() || undefined;
            return { ...merged, startPage, endPage, label };
          }).sort((a, b) => a.startPage - b.startPage);
          return { ...p, excerpts: next };
        }),
      }));
    },
    removePdfExcerpt(pdfId, excerptId) {
      mut((d) => ({
        ...d,
        pdfs: (d.pdfs || []).map((p) => {
          if (p.id !== pdfId) return p;
          const next = (p.excerpts || []).filter((ex) => ex.id !== excerptId);
          return { ...p, excerpts: next.length ? next : undefined };
        }),
      }));
    },
    removePdf(id) {
      const curPdfs = get().data.pdfs || [];
      const removed = curPdfs.find((x) => x.id === id);
      const list = [...(get().data.openPdfIds || [])];
      const idx = list.indexOf(id);
      const nextList = list.filter((x) => x !== id);
      mut((d) => ({
        ...d,
        pdfs: (d.pdfs || []).filter((x) => x.id !== id),
        openPdfIds: nextList,
        editalPdfId: d.editalPdfId === id ? undefined : d.editalPdfId,
        lastStudied: d.lastStudied?.itemId === id ? undefined : d.lastStudied,
        trash: removed
          ? [{ id: uid(), kind: 'pdf', deletedAt: Date.now(), doc: removed } as TrashItem, ...(d.trash || [])]
          : (d.trash || []),
      }));
      if (get().pdfOpen === id) {
        const curSplit = get().pdfSplit;
        if (curSplit && curSplit !== id) {
          set({ pdfOpen: curSplit, pdfSplit: null });
        } else {
          const nextActive = nextList[idx] ?? nextList[idx - 1] ?? null;
          set({ pdfOpen: nextActive, pdfSplit: null });
          if (!nextActive && get().view === 'pdf') {
            if (get().returnTopic) get().returnToTopic();
            else get().openLibrary('arquivos');
          }
        }
      } else if (get().pdfSplit === id) {
        set({ pdfSplit: null });
      }
      if (get().webPdfId === id) set({ webPdfId: null });
    },
    setEditalPdf(id) { mut((d) => ({ ...d, editalPdfId: id })); },

    /* redações */
    addEssay(e) {
      const id = uid();
      const now = Date.now();
      const essay: Essay = { ...e, id, createdAt: now, updatedAt: now };
      mut((d) => ({ ...d, essays: [essay, ...(d.essays || [])] }));
      return id;
    },
    updateEssay(id, patch) {
      mut((d) => ({
        ...d,
        essays: (d.essays || []).map((e) => (e.id === id ? { ...e, ...patch, updatedAt: Date.now() } : e)),
      }));
    },
    removeEssay(id) {
      const removed = (get().data.essays || []).find((e) => e.id === id);
      mut((d) => ({
        ...d,
        essays: (d.essays || []).filter((e) => e.id !== id),
        trash: removed
          ? [{ id: uid(), kind: 'essay', deletedAt: Date.now(), essay: removed } as TrashItem, ...(d.trash || [])]
          : (d.trash || []),
      }));
    },
    addEssayTheme(t) {
      const id = uid();
      const item: EssayThemeItem = { ...t, id, createdAt: Date.now() };
      mut((d) => ({ ...d, essayThemes: [item, ...(d.essayThemes || [])] }));
      return id;
    },
    removeEssayTheme(id) {
      mut((d) => ({ ...d, essayThemes: (d.essayThemes || []).filter((t) => t.id !== id) }));
    },

    /* questões */
    questionJump: null,
    questionsFilterIntent: null,
    jumpToQuestion(id) {
      questionJumpSeq += 1;
      const q = (get().data.questions || []).find((x) => x.id === id);
      if (q?.subjectId && q?.topicId) {
        const subj = get().data.subjects.find((s) => s.id === q.subjectId);
        if (subj?.topics.some((t) => t.id === q.topicId)) {
          set({
            view: 'edital',
            courseTab: 'materias',
            subjectId: q.subjectId,
            topicId: q.topicId,
            topicTab: 'questoes',
            questionJump: { id, seq: questionJumpSeq },
          });
          return;
        }
      }
      set({
        view: 'questoes',
        questionJump: { id, seq: questionJumpSeq },
      });
    },
    openDueQuestions() {
      questionJumpSeq += 1;
      set({
        view: 'questoes',
        topicId: null,
        questionsFilterIntent: { status: 'review-due', seq: questionJumpSeq },
      });
    },
    clearQuestionsFilterIntent() {
      set({ questionsFilterIntent: null });
    },
    addQuestions(items) {
      const now = Date.now();
      const created: StudyQuestion[] = items.map((it, idx) => ({
        ...it,
        id: uid() + idx,
        attempts: [],
        createdAt: now + idx,
      }));
      mut((d) => ({ ...d, questions: [...created, ...(d.questions || [])] }));
      return created.map((q) => q.id);
    },
    answerQuestion(id, selectedOptionId, eliminatedIds) {
      let isCorrect = false;
      const now = Date.now();
      mut((d) => ({
        ...d,
        questions: (d.questions || []).map((q) => {
          if (q.id !== id) return q;
          isCorrect = q.correctOptionId.trim().toUpperCase() === selectedOptionId.trim().toUpperCase();
          const reviewPatch = computeNextQuestionReview(q, isCorrect, now);
          return {
            ...q,
            ...reviewPatch,
            attempts: [
              ...(q.attempts || []),
              {
                answeredAt: now,
                selectedOptionId,
                eliminatedIds: eliminatedIds?.length ? eliminatedIds : undefined,
                correct: isCorrect,
              },
            ],
          };
        }),
      }));
      return isCorrect;
    },
    updateQuestion(id, patch) {
      mut((d) => ({
        ...d,
        questions: (d.questions || []).map((q) => (q.id === id ? { ...q, ...patch } : q)),
      }));
    },
    removeQuestion(id) {
      const removed = (get().data.questions || []).find((q) => q.id === id);
      mut((d) => ({
        ...d,
        questions: (d.questions || []).filter((q) => q.id !== id),
        trash: removed
          ? [{ id: uid(), kind: 'question', deletedAt: Date.now(), question: removed } as TrashItem, ...(d.trash || [])]
          : (d.trash || []),
      }));
    },
    resetQuestionAttempts(ids) {
      const idSet = ids ? new Set(ids) : null;
      mut((d) => ({
        ...d,
        questions: (d.questions || []).map((q) => (
          !idSet || idSet.has(q.id)
            ? { ...q, attempts: [], reviewStage: undefined, reviewDueDay: undefined, reviewGraduated: undefined }
            : q
        )),
      }));
    },
    addQuestionLog(input) {
      const id = uid();
      const total = Math.max(1, Math.round(input.total));
      const correct = Math.max(0, Math.min(total, Math.round(input.correct)));
      const entry: QuestionPracticeLog = {
        id,
        at: input.at ?? Date.now(),
        subjectId: input.subjectId || undefined,
        topicId: input.topicId || undefined,
        total,
        correct,
        sourceUrl: input.sourceUrl?.trim() || undefined,
        sourceTitle: input.sourceTitle?.trim() || undefined,
      };
      mut((d) => ({ ...d, questionLogs: [entry, ...(d.questionLogs || [])] }));
      return id;
    },
    removeQuestionLog(id) {
      mut((d) => ({ ...d, questionLogs: (d.questionLogs || []).filter((ql) => ql.id !== id) }));
    },

    /* resumos */
    summaryOpen: null,
    webSummaryId: null,
    summaryJump: null,
    summaryScrolls: {},
    summaryDraft: null,
    openSummary(id, highlightId) {
      if (!id) {
        set({ summaryOpen: null });
        return;
      }
      const target = (get().data.summaries || []).find((s) => s.id === id);
      if (!target) {
        get().openLibrary('resumos');
        return;
      }
      mut((d) => ({
        ...d,
        lastStudied: {
          subjectId: target.subjectId || '',
          topicId: target.topicIds[0],
          kind: 'summary' as const,
          itemId: target.id,
          title: target.title,
          at: Date.now(),
        },
      }));
      set((s) => ({
        summaryOpen: id,
        summaryDraft: null,
        summaryJump: highlightId ? { id, highlightId, seq: ++summaryJumpSeq, target: 'summary' as const } : s.summaryJump,
        view: 'pdf',
        materialsTab: 'resumos',
      }));
    },
    openWebSummary(id, highlightId) {
      if (!id) {
        set({ webSummaryId: null });
        return;
      }
      const exists = (get().data.summaries || []).some((s) => s.id === id);
      if (!exists) {
        set({ webSummaryId: null });
        return;
      }
      set((s) => ({
        webSummaryId: id,
        webPdfId: null,
        summaryJump: highlightId ? { id, highlightId, seq: ++summaryJumpSeq, target: 'web' as const } : s.summaryJump,
      }));
    },
    setSummaryScroll(id, top) {
      set((s) => {
        if (s.summaryScrolls[id] === top) return s;
        return { summaryScrolls: { ...s.summaryScrolls, [id]: Math.max(0, Math.round(top)) } };
      });
    },
    startNewSummary(draft) {
      set({
        summaryOpen: null,
        summaryDraft: draft ?? {},
        view: 'biblioteca',
        libraryTab: 'resumos',
        materialsTab: 'resumos',
      });
    },
    clearSummaryDraft() {
      set({ summaryDraft: null });
    },
    addSummary(s, fixedId) {
      const id = fixedId || uid();
      const now = Date.now();
      mut((d) => {
        const list = d.summaries || [];
        const subjKey = s.subjectId || undefined;
        let maxOrder = -1;
        for (const x of list) {
          if ((x.subjectId || undefined) === subjKey && typeof x.order === 'number' && x.order > maxOrder) {
            maxOrder = x.order;
          }
        }
        const item: Summary = {
          ...s,
          id,
          order: maxOrder >= 0 ? maxOrder + 1 : undefined,
          createdAt: now,
          updatedAt: now,
          readCount: 0,
        };
        return { ...d, summaries: [item, ...list] };
      });
      return id;
    },
    updateSummary(id, patch) {
      mut((d) => ({
        ...d,
        summaries: (d.summaries || []).map((s) =>
          s.id === id ? { ...s, ...patch, updatedAt: Date.now() } : s,
        ),
      }));
    },
    removeSummary(id) {
      const removed = (get().data.summaries || []).find((s) => s.id === id);
      const wasOpenFull = get().summaryOpen === id && get().view === 'pdf';
      mut((d) => ({
        ...d,
        summaries: (d.summaries || []).filter((s) => s.id !== id),
        lastStudied: d.lastStudied?.itemId === id ? undefined : d.lastStudied,
        trash: removed
          ? [{ id: uid(), kind: 'summary', deletedAt: Date.now(), summary: removed } as TrashItem, ...(d.trash || [])]
          : (d.trash || []),
      }));
      set((s) => {
        const nextScrolls = { ...s.summaryScrolls };
        delete nextScrolls[id];
        return {
          summaryOpen: s.summaryOpen === id ? null : s.summaryOpen,
          webSummaryId: s.webSummaryId === id ? null : s.webSummaryId,
          summaryScrolls: nextScrolls,
        };
      });
      if (wasOpenFull) {
        if (get().returnTopic) get().returnToTopic();
        else get().openLibrary('resumos');
      }
    },
    moveSummary(fromId, toId, after = false) {
      if (fromId === toId) return;
      mut((d) => {
        const summaries = d.summaries || [];
        const validSubjects = new Set(d.subjects.map((s) => s.id));
        const groupKey = (s: Summary) => (s.subjectId && validSubjects.has(s.subjectId) ? s.subjectId : '__none__');
        const fromItem = summaries.find((s) => s.id === fromId);
        const toItem = summaries.find((s) => s.id === toId);
        if (!fromItem || !toItem) return d;
        const gKey = groupKey(toItem);
        if (groupKey(fromItem) !== gKey) return d;

        const groupItems = summaries
          .filter((s) => groupKey(s) === gKey)
          .sort((a, b) => {
            const ao = typeof a.order === 'number' ? a.order : Number.MAX_SAFE_INTEGER;
            const bo = typeof b.order === 'number' ? b.order : Number.MAX_SAFE_INTEGER;
            if (ao !== bo) return ao - bo;
            return a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base', numeric: true });
          });

        const fromIdx = groupItems.findIndex((s) => s.id === fromId);
        const toIdx = groupItems.findIndex((s) => s.id === toId);
        if (fromIdx < 0 || toIdx < 0) return d;

        let insertAt = toIdx + (after ? 1 : 0);
        if (fromIdx < insertAt) insertAt--;
        if (insertAt === fromIdx) return d;

        const [moved] = groupItems.splice(fromIdx, 1);
        groupItems.splice(insertAt, 0, moved);

        const orderMap = new Map<string, number>();
        groupItems.forEach((s, idx) => orderMap.set(s.id, idx));

        return {
          ...d,
          summaries: summaries.map((s) => (orderMap.has(s.id) ? { ...s, order: orderMap.get(s.id) } : s)),
        };
      });
    },
    sortSummariesAlphabetically(subjectId) {
      mut((d) => {
        const summaries = d.summaries || [];
        const validSubjects = new Set(d.subjects.map((s) => s.id));
        const groupKey = (s: Summary) => (s.subjectId && validSubjects.has(s.subjectId) ? s.subjectId : '__none__');
        const targetKey = subjectId === undefined ? null : (subjectId && validSubjects.has(subjectId) ? subjectId : '__none__');

        const byGroup = new Map<string, Summary[]>();
        for (const s of summaries) {
          const k = groupKey(s);
          if (targetKey !== null && k !== targetKey) continue;
          const arr = byGroup.get(k) || [];
          arr.push(s);
          byGroup.set(k, arr);
        }

        const orderMap = new Map<string, number>();
        for (const [, list] of byGroup) {
          list
            .sort((a, b) => a.title.localeCompare(b.title, 'pt-BR', { sensitivity: 'base', numeric: true }))
            .forEach((s, idx) => orderMap.set(s.id, idx));
        }

        return {
          ...d,
          summaries: summaries.map((s) => (orderMap.has(s.id) ? { ...s, order: orderMap.get(s.id) } : s)),
        };
      });
    },

    /* lixeira */
    restoreTrashItem(trashId) {
      const curTrash = get().data.trash || [];
      const item = curTrash.find((t) => t.id === trashId);
      if (!item) return false;
      mut((d) => {
        const nextTrash = (d.trash || []).filter((t) => t.id !== trashId);
        if (item.kind === 'pdf') {
          const exists = (d.pdfs || []).some((p) => p.id === item.doc.id);
          return {
            ...d,
            trash: nextTrash,
            pdfs: exists ? (d.pdfs || []) : [item.doc, ...(d.pdfs || [])],
          };
        }
        if (item.kind === 'summary') {
          const exists = (d.summaries || []).some((s) => s.id === item.summary.id);
          return {
            ...d,
            trash: nextTrash,
            summaries: exists ? (d.summaries || []) : [item.summary, ...(d.summaries || [])],
          };
        }
        if (item.kind === 'flashcard') {
          const exists = (d.flashcards || []).some((c) => c.id === item.card.id);
          return {
            ...d,
            trash: nextTrash,
            flashcards: exists ? (d.flashcards || []) : [item.card, ...(d.flashcards || [])],
          };
        }
        if (item.kind === 'question') {
          const exists = (d.questions || []).some((q) => q.id === item.question.id);
          return {
            ...d,
            trash: nextTrash,
            questions: exists ? (d.questions || []) : [item.question, ...(d.questions || [])],
          };
        }
        const exists = (d.essays || []).some((e) => e.id === item.essay.id);
        return {
          ...d,
          trash: nextTrash,
          essays: exists ? (d.essays || []) : [item.essay, ...(d.essays || [])],
        };
      });
      return true;
    },
    purgeTrashItem(trashId) {
      const state = get().data;
      const curTrash = state.trash || [];
      const item = curTrash.find((t) => t.id === trashId);
      if (!item) return;
      mut((d) => ({ ...d, trash: (d.trash || []).filter((t) => t.id !== trashId) }));
      if (item.kind === 'pdf' && item.doc.path) {
        const lower = item.doc.path.toLowerCase();
        const usedActive = (state.pdfs || []).some((p) => p.path.toLowerCase() === lower);
        const usedOtherTrash = curTrash.some((t) => t.id !== trashId && t.kind === 'pdf' && t.doc.path.toLowerCase() === lower);
        if (!usedActive && !usedOtherTrash) {
          bridge.pdfNotesSet(item.doc.path, []).catch(() => {});
        }
      } else if (item.kind === 'summary') {
        bridge.summaryDeleteAssets(item.summary.id).catch(() => {});
      }
    },
    emptyTrash() {
      const state = get().data;
      const curTrash = state.trash || [];
      if (!curTrash.length) return;
      const activePaths = new Set((state.pdfs || []).map((p) => p.path.toLowerCase()));
      mut((d) => ({ ...d, trash: [] }));
      for (const item of curTrash) {
        if (item.kind === 'pdf' && item.doc.path && !activePaths.has(item.doc.path.toLowerCase())) {
          bridge.pdfNotesSet(item.doc.path, []).catch(() => {});
        } else if (item.kind === 'summary') {
          bridge.summaryDeleteAssets(item.summary.id).catch(() => {});
        }
      }
    },

    searchFlashcards(rawQuery) {
      const query = (rawQuery || '').replace(/\s+/g, ' ').trim();
      set({
        flashcardSearch: { query, seq: ++flashcardSearchSeq },
      });
    },
    clearFlashcardSearch() {
      set({ flashcardSearch: null });
    },
    openFlashcardsExplore(rawQuery) {
      const query = (rawQuery || '').replace(/\s+/g, ' ').trim();
      set({
        view: 'flashcards',
        flashcardExploreQuery: { query, seq: ++flashcardExploreSeq },
      });
    },
    clearFlashcardExploreQuery() {
      set({ flashcardExploreQuery: null });
    },

    addFlashcard(input) {
      return get().addFlashcardsBatch([input]);
    },
    addFlashcardsBatch(items) {
      return get().importFlashcardsBatch(items, { duplicateMode: 'update', importScheduling: false }).ids;
    },
    importFlashcardsBatch(items, opts) {
      if (!items.length) return { created: 0, updated: 0, skipped: 0, ids: [] };
      const duplicateMode = opts?.duplicateMode ?? 'update';
      const importScheduling = Boolean(opts?.importScheduling);
      const baseNow = Date.now();
      let offset = 0;
      let createdCount = 0;
      let updatedCount = 0;
      let skippedCount = 0;
      const resultIds: string[] = [];

      mut((d) => {
        const existing = [...(d.flashcards || [])];
        const byGuid = new Map<string, number[]>();
        for (let i = 0; i < existing.length; i++) {
          const g = existing[i].guid?.trim();
          if (!g) continue;
          const arr = byGuid.get(g) || [];
          arr.push(i);
          byGuid.set(g, arr);
        }

        const created: Flashcard[] = [];
        let anyMutated = false;

        for (const item of items) {
          const guid = item.guid?.trim() || undefined;
          const header = item.header ? item.header.trim() : undefined;
          const front = externalizeHtmlImages(sanitizeFlashcardHtml(item.front || '').trim());
          const back = externalizeHtmlImages(sanitizeFlashcardHtml(item.back || '').trim());
          const extra = item.extra ? externalizeHtmlImages(sanitizeFlashcardHtml(item.extra).trim()) : undefined;
          const cleanTags = dedupeTags(item.tags || []);
          const occ = item.kind === 'occlusion' ? externalizeOcclusionImage(sanitizeFlashcardOcclusion(item.occlusion)) : undefined;

          if (guid && byGuid.has(guid)) {
            const matchIndices = byGuid.get(guid)!;
            if (duplicateMode === 'skip') {
              skippedCount += 1;
              continue;
            }
            // Atualizar texto mantendo todo o progresso FSRS
            const now = baseNow + offset++;
            const firstMatch = existing[matchIndices[0]];
            if (item.kind === 'cloze') {
              if (!hasFlashcardContent(front)) continue;
              const indices = extractClozeIndices(front);
              const wantedIndices = indices.length ? indices : [1];
              const noteId = firstMatch.noteId || uid();
              const seenCloze = new Set<number>();
              for (const idxPos of matchIndices) {
                const c = existing[idxPos];
                const cIdx = c.clozeIndex || 1;
                seenCloze.add(cIdx);
                existing[idxPos] = {
                  ...c,
                  noteId,
                  header: header || undefined,
                  front,
                  back: '',
                  extra: extra || undefined,
                  subjectId: item.subjectId ?? c.subjectId,
                  topicId: item.topicId ?? c.topicId,
                  tags: cleanTags.length ? cleanTags : c.tags,
                  updatedAt: now,
                };
                resultIds.push(c.id);
              }
              for (const wIdx of wantedIndices) {
                if (seenCloze.has(wIdx)) continue;
                const initFields = createInitialFlashcardFields(now + offset++);
                const sched = importScheduling ? item.schedulingByCloze?.[wIdx] : undefined;
                const extraCard: Flashcard = {
                  id: uid(),
                  guid,
                  noteId,
                  clozeIndex: wIdx,
                  kind: 'cloze',
                  header: header || undefined,
                  front,
                  back: '',
                  extra: extra || undefined,
                  subjectId: item.subjectId ?? firstMatch.subjectId,
                  topicId: item.topicId ?? firstMatch.topicId,
                  tags: cleanTags.length ? cleanTags : firstMatch.tags,
                  source: item.source ?? firstMatch.source,
                  ...applyImportedScheduling(initFields, sched, now),
                };
                created.push(extraCard);
                resultIds.push(extraCard.id);
              }
              updatedCount += 1;
              anyMutated = true;
              continue;
            }

            if (item.kind === 'occlusion') {
              const groups = extractOcclusionGroups(occ);
              if (!occ || groups.length === 0) continue;
              for (const idxPos of matchIndices) {
                const c = existing[idxPos];
                existing[idxPos] = {
                  ...c,
                  header: header || undefined,
                  front,
                  back: '',
                  extra: extra || undefined,
                  occlusion: occ,
                  subjectId: item.subjectId ?? c.subjectId,
                  topicId: item.topicId ?? c.topicId,
                  tags: cleanTags.length ? cleanTags : c.tags,
                  updatedAt: now,
                };
                resultIds.push(c.id);
              }
              updatedCount += 1;
              anyMutated = true;
              continue;
            }

            if (!hasFlashcardContent(front) || !hasFlashcardContent(back)) continue;
            for (const idxPos of matchIndices) {
              const c = existing[idxPos];
              existing[idxPos] = {
                ...c,
                header: header || undefined,
                front,
                back,
                extra: extra || undefined,
                subjectId: item.subjectId ?? c.subjectId,
                topicId: item.topicId ?? c.topicId,
                tags: cleanTags.length ? cleanTags : c.tags,
                updatedAt: now,
              };
              resultIds.push(c.id);
            }
            updatedCount += 1;
            anyMutated = true;
            continue;
          }

          if (item.kind === 'occlusion') {
            const groups = extractOcclusionGroups(occ);
            if (!occ || groups.length === 0) continue;
            const noteId = uid();
            for (const grp of groups) {
              const now = baseNow + offset++;
              const initFields = createInitialFlashcardFields(now);
              const sched = importScheduling ? (item.schedulingByCloze?.[grp] ?? item.scheduling) : undefined;
              const card: Flashcard = {
                id: uid(),
                ...(guid ? { guid } : {}),
                noteId,
                clozeIndex: grp,
                kind: 'occlusion',
                header: header || undefined,
                front,
                back: '',
                extra: extra || undefined,
                occlusion: occ,
                subjectId: item.subjectId || undefined,
                topicId: item.topicId || undefined,
                tags: cleanTags.length ? cleanTags : undefined,
                source: item.source,
                ...applyImportedScheduling(initFields, sched, now),
              };
              created.push(card);
              resultIds.push(card.id);
            }
            createdCount += 1;
            anyMutated = true;
            continue;
          }

          if (!hasFlashcardContent(front)) continue;
          const clozeIndices = item.kind === 'cloze' ? extractClozeIndices(front) : [];

          if (item.kind === 'cloze') {
            const indices = clozeIndices.length ? clozeIndices : [1];
            const noteId = uid();
            for (const idx of indices) {
              const now = baseNow + offset++;
              const initFields = createInitialFlashcardFields(now);
              const sched = importScheduling ? (item.schedulingByCloze?.[idx] ?? item.scheduling) : undefined;
              const card: Flashcard = {
                id: uid(),
                ...(guid ? { guid } : {}),
                noteId,
                clozeIndex: idx,
                kind: 'cloze',
                header: header || undefined,
                front,
                back: '',
                extra: extra || undefined,
                subjectId: item.subjectId || undefined,
                topicId: item.topicId || undefined,
                tags: cleanTags.length ? cleanTags : undefined,
                source: item.source,
                ...applyImportedScheduling(initFields, sched, now),
              };
              created.push(card);
              resultIds.push(card.id);
            }
            createdCount += 1;
            anyMutated = true;
          } else {
            if (!hasFlashcardContent(back)) continue;
            const now = baseNow + offset++;
            const initFields = createInitialFlashcardFields(now);
            const sched = importScheduling ? item.scheduling : undefined;
            const card: Flashcard = {
              id: uid(),
              ...(guid ? { guid } : {}),
              kind: 'basic',
              header: header || undefined,
              front,
              back,
              extra: extra || undefined,
              subjectId: item.subjectId || undefined,
              topicId: item.topicId || undefined,
              tags: cleanTags.length ? cleanTags : undefined,
              source: item.source,
              ...applyImportedScheduling(initFields, sched, now),
            };
            created.push(card);
            resultIds.push(card.id);
            createdCount += 1;
            anyMutated = true;
          }
        }

        if (!anyMutated) return d;
        return { ...d, flashcards: [...created, ...existing] };
      });

      return { created: createdCount, updated: updatedCount, skipped: skippedCount, ids: resultIds };
    },
    updateFlashcard(id, patch) {
      const now = Date.now();
      mut((d) => {
        const list = d.flashcards || [];
        const target = list.find((c) => c.id === id);
        if (!target) return d;
        const nextKind = patch.kind ?? target.kind;
        const nextHeader = patch.header !== undefined ? (patch.header.trim() || undefined) : target.header;
        const nextFront = patch.front !== undefined ? externalizeHtmlImages(sanitizeFlashcardHtml(patch.front).trim()) : target.front;
        const nextBack = patch.back !== undefined ? externalizeHtmlImages(sanitizeFlashcardHtml(patch.back).trim()) : target.back;
        const nextExtra = patch.extra !== undefined ? (externalizeHtmlImages(sanitizeFlashcardHtml(patch.extra).trim()) || undefined) : target.extra;
        const nextTags = patch.tags !== undefined ? dedupeTags(patch.tags) : target.tags;
        const nextOcclusion = nextKind === 'occlusion'
          ? (patch.occlusion !== undefined ? externalizeOcclusionImage(sanitizeFlashcardOcclusion(patch.occlusion)) : target.occlusion)
          : undefined;
        const isMultiKind = nextKind === 'cloze' || nextKind === 'occlusion';
        const shouldSyncNote =
          ((target.kind === 'cloze' && nextKind === 'cloze') || (target.kind === 'occlusion' && nextKind === 'occlusion')) &&
          (patch.header !== undefined || patch.front !== undefined || patch.extra !== undefined || patch.occlusion !== undefined || patch.subjectId !== undefined || patch.topicId !== undefined || patch.tags !== undefined);
        const siblingIds = shouldSyncNote
          ? new Set(list.filter((c) => c.id !== id && (target.kind === 'occlusion' ? isSameOcclusionNote(c, target) : isSameClozeNote(c, target))).map((c) => c.id))
          : new Set<string>();
        const noteCardIds = new Set<string>([id, ...siblingIds]);
        const indices = nextKind === 'cloze' && (patch.front !== undefined || patch.kind === 'cloze')
          ? extractClozeIndices(nextFront)
          : nextKind === 'occlusion' && (patch.occlusion !== undefined || patch.kind === 'occlusion')
            ? extractOcclusionGroups(nextOcclusion)
            : [];
        const resolvedNoteId = isMultiKind
          ? (target.noteId || (siblingIds.size > 0 || indices.length > 1 ? uid() : undefined))
          : undefined;

        let updated = list.map((c) => {
          if (c.id === id) {
            return {
              ...c,
              ...patch,
              kind: nextKind,
              noteId: resolvedNoteId,
              clozeIndex: isMultiKind ? (c.clozeIndex ?? indices[0] ?? 1) : undefined,
              header: nextHeader,
              front: nextFront,
              back: isMultiKind ? '' : nextBack,
              extra: nextExtra,
              occlusion: nextOcclusion,
              tags: nextTags && nextTags.length ? nextTags : undefined,
              updatedAt: now,
            };
          }
          if (siblingIds.has(c.id)) {
            return {
              ...c,
              noteId: resolvedNoteId,
              header: nextHeader,
              front: nextFront,
              extra: nextExtra,
              occlusion: nextKind === 'occlusion' ? nextOcclusion : c.occlusion,
              subjectId: patch.subjectId !== undefined ? patch.subjectId : c.subjectId,
              topicId: patch.topicId !== undefined ? patch.topicId : c.topicId,
              tags: nextTags && nextTags.length ? nextTags : undefined,
              updatedAt: now,
            };
          }
          return c;
        });

        // Sincroniza omissões Cloze ou grupos de Oclusão: remove cards retirados e cria os novos
        if (isMultiKind && indices.length > 0) {
          const validIndices = new Set(indices);
          const hasAnyKept = updated.some((c) => noteCardIds.has(c.id) && validIndices.has(c.clozeIndex || 1));

          if (hasAnyKept) {
            updated = updated.filter((c) => !noteCardIds.has(c.id) || validIndices.has(c.clozeIndex || 1));
          } else {
            // Se todos os índices/grupos foram trocados (ex.: 1 -> 2), preserva o card principal com o novo índice
            updated = updated
              .filter((c) => !noteCardIds.has(c.id) || c.id === id)
              .map((c) => (c.id === id ? { ...c, clozeIndex: indices[0] } : c));
          }

          const existingIndices = new Set(
            updated.filter((c) => noteCardIds.has(c.id)).map((c) => c.clozeIndex || 1),
          );
          const extras: Flashcard[] = [];
          for (const idx of indices) {
            if (!existingIndices.has(idx)) {
              extras.push({
                id: uid(),
                ...(target.guid ? { guid: target.guid } : {}),
                noteId: resolvedNoteId,
                clozeIndex: idx,
                kind: nextKind,
                header: nextHeader,
                front: nextFront,
                back: '',
                extra: nextExtra,
                occlusion: nextKind === 'occlusion' ? nextOcclusion : undefined,
                subjectId: patch.subjectId !== undefined ? patch.subjectId : target.subjectId,
                topicId: patch.topicId !== undefined ? patch.topicId : target.topicId,
                tags: nextTags && nextTags.length ? nextTags : undefined,
                source: target.source,
                ...createInitialFlashcardFields(now),
              });
            }
          }
          if (extras.length) updated = [...extras, ...updated];
        }

        return { ...d, flashcards: updated };
      });
    },
    removeFlashcard(id) {
      const removed = (get().data.flashcards || []).find((c) => c.id === id);
      mut((d) => ({
        ...d,
        flashcards: (d.flashcards || []).filter((c) => c.id !== id),
        trash: removed
          ? [{ id: uid(), kind: 'flashcard', deletedAt: Date.now(), card: removed } as TrashItem, ...(d.trash || [])]
          : (d.trash || []),
      }));
    },
    removeClozeCard(id) {
      const now = Date.now();
      const removed = (get().data.flashcards || []).find((c) => c.id === id);
      mut((d) => ({
        ...d,
        flashcards: removeClozeCardFromList(d.flashcards || [], id, now),
        trash: removed
          ? [{ id: uid(), kind: 'flashcard', deletedAt: now, card: removed } as TrashItem, ...(d.trash || [])]
          : (d.trash || []),
      }));
    },
    removeFlashcardsBatch(ids) {
      if (!ids.length) return;
      const drop = new Set(ids);
      const now = Date.now();
      mut((d) => {
        const list = d.flashcards || [];
        const removedItems: TrashItem[] = list
          .filter((c) => drop.has(c.id))
          .map((card, i) => ({ id: uid() + i, kind: 'flashcard', deletedAt: now, card }));
        return {
          ...d,
          flashcards: list.filter((c) => !drop.has(c.id)),
          trash: removedItems.length ? [...removedItems, ...(d.trash || [])] : (d.trash || []),
        };
      });
    },
    reviewFlashcard(id, rating, durationMs) {
      const state = get();
      const cards = state.data.flashcards || [];
      const card = cards.find((c) => c.id === id);
      if (!card) return null;

      const now = Date.now();
      const fcSettings = resolveDeckFlashcardSettings(
        resolveFlashcardSettings(state.data.settings.flashcards),
        card.subjectId || '_none',
      );
      const outcome = scheduleCard(card, rating, now, fcSettings, state.data.settings.examDate);
      const logId = uid();
      const log: FlashcardReviewLog = {
        id: logId,
        cardId: card.id,
        subjectId: card.subjectId,
        rating,
        prevState: card.state,
        nextState: outcome.state,
        scheduledDays: outcome.scheduledDays,
        reviewedAt: now,
        durationMs: durationMs && durationMs > 0 ? Math.min(durationMs, 300000) : undefined,
      };

      const buryDate = tomorrowKey(now, fcSettings.dayRolloverHour);
      const buriedSiblingIds: string[] = [];

      mut((d) => {
        const nextCards = (d.flashcards || []).map((c) => {
          if (c.id === id) {
            return {
              ...c,
              state: outcome.state,
              dueAt: outcome.dueAt,
              stability: outcome.stability,
              difficulty: outcome.difficulty,
              elapsedDays: outcome.elapsedDays,
              scheduledDays: outcome.scheduledDays,
              reps: outcome.reps,
              lapses: outcome.lapses,
              step: outcome.step,
              lastReviewAt: outcome.lastReviewAt,
              buriedUntil: undefined,
              updatedAt: now,
            };
          }
          if (
            fcSettings.burySiblings &&
            c.id !== id &&
            ((card.noteId && c.noteId === card.noteId) || isSameMultiCardNote(c, card)) &&
            !c.suspended &&
            c.buriedUntil !== buryDate
          ) {
            buriedSiblingIds.push(c.id);
            return { ...c, buriedUntil: buryDate };
          }
          return c;
        });
        const nextLogs = [...(d.flashcardLogs || []), log];
        return { ...d, flashcards: nextCards, flashcardLogs: nextLogs };
      });
      bridge.fcLogsAppend(log).catch(() => {});

      return { card: { ...card }, logId, buriedSiblingIds };
    },
    restoreFlashcardSnapshot(snap) {
      mut((d) => ({
        ...d,
        flashcards: (d.flashcards || []).map((c) => {
          if (c.id === snap.card.id) return { ...snap.card };
          if (snap.buriedSiblingIds.includes(c.id)) return { ...c, buriedUntil: undefined };
          return c;
        }),
        flashcardLogs: (d.flashcardLogs || []).filter((l) => l.id !== snap.logId),
      }));
      bridge.fcLogsDelete(snap.logId).catch(() => {});
    },
    toggleSuspendFlashcard(id) {
      mut((d) => ({
        ...d,
        flashcards: (d.flashcards || []).map((c) =>
          c.id === id ? { ...c, suspended: !c.suspended, updatedAt: Date.now() } : c,
        ),
      }));
    },
    setFlashcardsSuspendedBatch(ids, suspended) {
      if (!ids.length) return;
      const setIds = new Set(ids);
      const now = Date.now();
      mut((d) => ({
        ...d,
        flashcards: (d.flashcards || []).map((c) =>
          setIds.has(c.id) ? { ...c, suspended, updatedAt: now } : c,
        ),
      }));
    },
    resetFlashcardProgress(id) {
      get().resetFlashcardsBatch([id]);
    },
    resetFlashcardsBatch(ids) {
      if (!ids.length) return;
      const setIds = new Set(ids);
      const now = Date.now();
      mut((d) => ({
        ...d,
        flashcards: (d.flashcards || []).map((c) =>
          setIds.has(c.id)
            ? {
                ...c,
                ...createInitialFlashcardFields(now),
                createdAt: c.createdAt,
                lastReviewAt: undefined,
                buriedUntil: undefined,
              }
            : c,
        ),
      }));
    },
    moveFlashcardsDeck(ids, subjectId) {
      if (!ids.length) return;
      const setIds = new Set(ids);
      const now = Date.now();
      mut((d) => ({
        ...d,
        flashcards: (d.flashcards || []).map((c) =>
          setIds.has(c.id)
            ? { ...c, subjectId: subjectId || undefined, topicId: undefined, updatedAt: now }
            : c,
        ),
      }));
    },
    renameFlashcardTag(oldPath, newPath, scopeIds) {
      const scopeSet = scopeIds ? new Set(scopeIds) : null;
      const now = Date.now();
      let updatedCount = 0;
      mut((d) => {
        const list = d.flashcards || [];
        let anyChanged = false;
        const nextList = list.map((c) => {
          if (scopeSet && !scopeSet.has(c.id)) return c;
          const res = renameTagPathInList(c.tags, oldPath, newPath);
          if (!res.changed) return c;
          anyChanged = true;
          updatedCount += 1;
          return { ...c, tags: res.nextTags, updatedAt: now };
        });
        return anyChanged ? { ...d, flashcards: nextList } : d;
      });
      return updatedCount;
    },
    removeFlashcardTag(targetPath, scopeIds) {
      const scopeSet = scopeIds ? new Set(scopeIds) : null;
      const now = Date.now();
      let updatedCount = 0;
      mut((d) => {
        const list = d.flashcards || [];
        let anyChanged = false;
        const nextList = list.map((c) => {
          if (scopeSet && !scopeSet.has(c.id)) return c;
          const res = removeTagPathFromList(c.tags, targetPath);
          if (!res.changed) return c;
          anyChanged = true;
          updatedCount += 1;
          return { ...c, tags: res.nextTags, updatedAt: now };
        });
        return anyChanged ? { ...d, flashcards: nextList } : d;
      });
      return updatedCount;
    },
    updateFlashcardsTagsBatch(ids, opts) {
      if (!ids.length) return 0;
      const setIds = new Set(ids);
      const now = Date.now();
      let updatedCount = 0;
      mut((d) => {
        const list = d.flashcards || [];
        let anyChanged = false;
        const nextList = list.map((c) => {
          if (!setIds.has(c.id)) return c;
          const res = applyBatchTagEdits(c.tags, opts);
          if (!res.changed) return c;
          anyChanged = true;
          updatedCount += 1;
          return { ...c, tags: res.nextTags, updatedAt: now };
        });
        return anyChanged ? { ...d, flashcards: nextList } : d;
      });
      return updatedCount;
    },
    updateFlashcardSettings(patch) {
      mut((d) => ({
        ...d,
        settings: {
          ...d.settings,
          flashcards: resolveFlashcardSettings({
            ...resolveFlashcardSettings(d.settings.flashcards),
            ...patch,
          }),
        },
      }));
    },
    updateFlashcardDeckOverride(deckId, override) {
      mut((d) => {
        const cur = resolveFlashcardSettings(d.settings.flashcards);
        const nextOverrides: Record<string, FlashcardDeckOverride> = { ...(cur.deckOverrides || {}) };
        if (!override || Object.keys(override).length === 0) {
          delete nextOverrides[deckId];
        } else {
          nextOverrides[deckId] = override;
        }
        return {
          ...d,
          settings: {
            ...d.settings,
            flashcards: resolveFlashcardSettings({
              ...cur,
              deckOverrides: nextOverrides,
            }),
          },
        };
      });
    },
    moveFlashcardDeckHierarchy(orderedIds, draggedId, targetId, position) {
      mut((d) => {
        const cur = resolveFlashcardSettings(d.settings.flashcards);
        const nextLayout = moveDeckInLayout(orderedIds, cur.deckLayout, draggedId, targetId, position);
        return {
          ...d,
          settings: {
            ...d.settings,
            flashcards: resolveFlashcardSettings({
              ...cur,
              deckLayout: nextLayout,
            }),
          },
        };
      });
    },
    toggleFlashcardDeckCollapsed(deckId) {
      if (!deckId) return;
      mut((d) => {
        const cur = resolveFlashcardSettings(d.settings.flashcards);
        const layout = { ...(cur.deckLayout || {}) };
        const prev = layout[deckId] || { order: 0 };
        layout[deckId] = {
          ...prev,
          collapsed: !prev.collapsed,
        };
        return {
          ...d,
          settings: {
            ...d.settings,
            flashcards: resolveFlashcardSettings({
              ...cur,
              deckLayout: layout,
            }),
          },
        };
      });
    },

    updateSettings(p) {
      const prevTheme = get().data.settings.theme || 'dark';
      const nextTheme = p.theme;
      const applyStateUpdate = () => {
        mut((d) => ({
          ...d,
          settings: {
            ...d.settings,
            ...p,
            flashcards: p.flashcards
              ? resolveFlashcardSettings({ ...resolveFlashcardSettings(d.settings.flashcards), ...p.flashcards })
              : resolveFlashcardSettings(d.settings.flashcards),
          },
        }));
      };

      if (nextTheme && nextTheme !== prevTheme && typeof document !== 'undefined') {
        const root = document.documentElement;
        const applyDom = () => {
          root.dataset.theme = nextTheme;
          bridge.setTheme?.(nextTheme);
          applyStateUpdate();
        };
        const docAny = document as unknown as { startViewTransition?: (cb: () => void) => { finished?: Promise<unknown> } };
        const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        if (!reduced && typeof docAny.startViewTransition === 'function') {
          root.classList.add('theme-vt');
          try {
            const vt = docAny.startViewTransition(() => {
              applyDom();
            });
            vt?.finished?.finally(() => {
              root.classList.remove('theme-vt');
            });
            return;
          } catch {
            root.classList.remove('theme-vt');
          }
        }
        root.classList.add('theme-transition');
        void root.offsetHeight;
        applyDom();
        setTimeout(() => root.classList.remove('theme-transition'), 420);
        return;
      }

      applyStateUpdate();
    },

    updateKeybinding(id, combo) {
      const def = KEYBINDING_DEF_MAP.get(id);
      if (!def) return;
      const normalized = combo ? normalizeBinding(combo) : null;
      const defaultNorm = def.defaultKeys ? normalizeBinding(def.defaultKeys) : null;
      mut((d) => {
        const prev = { ...(d.settings.keybindings || {}) };
        if (normalized === null) {
          if (defaultNorm === null) delete prev[id];
          else prev[id] = null;
        } else if (normalized === defaultNorm) {
          delete prev[id];
        } else {
          prev[id] = normalized;
        }
        const nextMap = Object.keys(prev).length > 0 ? prev : undefined;
        return { ...d, settings: { ...d.settings, keybindings: nextMap } };
      });
    },

    resetKeybinding(id) {
      mut((d) => {
        if (!d.settings.keybindings || !Object.prototype.hasOwnProperty.call(d.settings.keybindings, id)) return d;
        const prev = { ...d.settings.keybindings };
        delete prev[id];
        const nextMap = Object.keys(prev).length > 0 ? prev : undefined;
        return { ...d, settings: { ...d.settings, keybindings: nextMap } };
      });
    },

    resetAllKeybindings() {
      mut((d) => {
        if (!d.settings.keybindings) return d;
        const nextSettings = { ...d.settings };
        delete nextSettings.keybindings;
        return { ...d, settings: nextSettings };
      });
    },

    /* cronômetro automático */
    start() {
      const { timer, data } = get();
      if (timer.running) return;
      const now = Date.now();
      const validSubj =
        timer.subjectId && (timer.subjectId === ANKI_SUBJECT_ID || data.subjects.some((s) => s.id === timer.subjectId))
          ? timer.subjectId
          : undefined;
      const nextTimer: Timer = {
        ...timer,
        subjectId: validSubj,
        running: true,
        runStartedAt: now,
        lastTickAt: now,
        startedAt: timer.startedAt ?? now,
      };
      const nextData: Data = { ...data, timer: toSavedTimer(nextTimer, now) };
      set({ now, data: nextData, timer: nextTimer });
      persist(nextData);
    },
    pause() {
      const { timer, data } = get();
      if (!timer.running) return;
      const now = Date.now();
      const paused = pauseTimerAt(data.sessions, timer, now);
      if (!paused.changed) return;
      const nextData: Data = { ...data, sessions: paused.sessions, timer: toSavedTimer(paused.timer, now) };
      set({ now, data: nextData, timer: paused.timer });
      persistNow(nextData);
    },
    pauseAt(at, reason) {
      const { timer, data } = get();
      if (!timer.running) return;
      const safeAt = Number.isFinite(at) ? at : Date.now();
      const paused = pauseTimerAt(data.sessions, timer, safeAt);
      if (!paused.changed) return;
      const now = Date.now();
      const nextData: Data = { ...data, sessions: paused.sessions, timer: toSavedTimer(paused.timer, safeAt) };
      set({ now, data: nextData, timer: paused.timer });
      persistNow(nextData);
      if (reason === 'suspend') {
        get().notify('Cronômetro pausado ao suspender o computador.');
      } else if (reason === 'lock-screen') {
        get().notify('Cronômetro pausado ao bloquear a tela.');
      }
    },
    deductIdleTime(deductMs) {
      const { timer, data } = get();
      const now = Date.now();
      const res = deductTimerIdle(data.sessions, timer, deductMs, now);
      if (res.deductedMs <= 0) return;
      const nextData: Data = { ...data, sessions: res.sessions, timer: toSavedTimer(res.timer, now) };
      set({ now, data: nextData, timer: res.timer });
      persistNow(nextData);
    },
    addBackgroundTime(ms, resume = true) {
      const { timer, data } = get();
      const addMs = Math.max(0, Math.round(ms));
      const now = Date.now();
      const baseAccrued = timerSegmentElapsed(timer, now) + addMs;
      const startedAt = timer.startedAt ?? Math.max(1, now - baseAccrued);
      const synced = upsertFocusSession(data.sessions, {
        startedAt,
        accrued: baseAccrued,
        subjectId: timer.subjectId,
        sessionId: timer.sessionId,
        sessionIds: timer.sessionIds,
      });
      const nextBuckets = { ...(timer.buckets || {}) };
      nextBuckets[timerBucketKey(timer.subjectId)] = {
        accrued: baseAccrued,
        startedAt,
        sessionId: synced.sessionId,
      };
      const nextTimer: Timer = {
        ...timer,
        running: resume,
        startedAt,
        runStartedAt: resume ? now : null,
        lastTickAt: resume ? now : null,
        accrued: baseAccrued,
        sessionId: synced.sessionId,
        sessionIds: synced.sessionIds,
        buckets: nextBuckets,
      };
      const nextData: Data = { ...data, sessions: synced.sessions, timer: toSavedTimer(nextTimer, now) };
      set({ now, data: nextData, timer: nextTimer });
      persistNow(nextData);
    },
    reset() {
      const { timer, data } = get();
      const now = Date.now();
      const discardIds = new Set<string>(timer.sessionIds || []);
      if (timer.sessionId) discardIds.add(timer.sessionId);
      if (timer.buckets) {
        for (const b of Object.values(timer.buckets)) {
          if (b?.sessionId) discardIds.add(b.sessionId);
        }
      }
      const nextSessions = discardIds.size > 0
        ? data.sessions.filter((s) => !discardIds.has(s.id))
        : data.sessions;
      const nextTimer = freshTimer(timer.subjectId);
      const nextData: Data = { ...data, sessions: nextSessions, timer: toSavedTimer(nextTimer, now) };
      set({ now, data: nextData, timer: nextTimer });
      persistNow(nextData);
    },
    commitAndReset() {
      const { timer, data } = get();
      const now = Date.now();
      const committed = commitTimerCycle(data.sessions, timer, now);
      const nextData: Data = { ...data, sessions: committed.sessions, timer: toSavedTimer(committed.timer, now) };
      set({ now, data: nextData, timer: committed.timer });
      persistNow(nextData);
      if (committed.totalCountedMinutes > 0) {
        get().notify(`${fmtMinutes(committed.totalCountedMinutes)} computados e cronômetro zerado.`);
      } else {
        get().notify('Cronômetro zerado.');
      }
    },
    setTimerSubject(id) {
      const { timer, data } = get();
      const safeId = id && (id === ANKI_SUBJECT_ID || data.subjects.some((s) => s.id === id)) ? id : undefined;
      if (timer.subjectId === safeId) return;
      const now = Date.now();
      const switched = switchTimerSubject(data.sessions, timer, safeId, now);
      if (!switched.changed) return;
      const nextData: Data = { ...data, sessions: switched.sessions, timer: toSavedTimer(switched.timer, now) };
      set({ now, data: nextData, timer: switched.timer });
      if (switched.persistedNow) persistNow(nextData);
      else persist(nextData);
    },
    reportStudySubject(id) {
      if (!id) return; // mantém a última matéria quando não há matéria vinculada
      const { data, timer } = get();
      if (timer.subjectId === id) return;
      if (!data.subjects.some((s) => s.id === id)) return;
      get().setTimerSubject(id);
    },
    flushTimer() {
      const { timer, data } = get();
      const now = Date.now();
      if (timer.running) {
        const paused = pauseTimerAt(data.sessions, timer, now);
        if (!paused.changed) return;
        set({ data: { ...data, sessions: paused.sessions, timer: toSavedTimer(paused.timer, now) }, timer: paused.timer });
        return;
      }
      if (timer.startedAt || timer.accrued > 0) {
        const synced = upsertFocusSession(data.sessions, timer);
        const nextBuckets = { ...(timer.buckets || {}) };
        if (timer.accrued > 0 || synced.sessionId) {
          nextBuckets[timerBucketKey(timer.subjectId)] = {
            accrued: timer.accrued,
            startedAt: timer.startedAt ?? now,
            sessionId: synced.sessionId,
          };
        }
        const finalTimer: Timer = {
          ...timer,
          sessionId: synced.sessionId,
          sessionIds: synced.sessionIds,
          buckets: nextBuckets,
        };
        set({ data: { ...data, sessions: synced.sessions, timer: toSavedTimer(finalTimer, now) }, timer: finalTimer });
      }
    },
    tick() {
      const { timer, data } = get();
      if (!timer.running) return;
      const now = Date.now();
      const res = processTimerTick(data.sessions, timer, now);
      if (res.persistMode === 'none') {
        set({ now, timer: res.timer });
        return;
      }
      const nextData: Data = { ...data, sessions: res.sessions, timer: toSavedTimer(res.timer, now) };
      set({ now, data: nextData, timer: res.timer });
      if (res.persistMode === 'now') persistNow(nextData);
      else persist(nextData);
    },

    /* som e playlists */
    playStation(st) {
      audio.playRadio(st.urls, get().sound.radioVolume);
      const lastAudio: LastAudio = { kind: 'station', stationId: st.id };
      writeSoundPrefs({ lastAudio });
      set((s) => ({
        sound: { ...s.sound, stationId: st.id, status: 'loading', playlistId: null, trackId: null, trackPlaying: false },
      }));
      mut((d) => ({ ...d, lastAudio }));
    },
    toggleStationPlay() {
      const { sound, data } = get();
      if (!sound.stationId) return;
      if (sound.status === 'playing' || sound.status === 'loading') {
        audio.pauseRadio();
        set((s) => ({ sound: { ...s.sound, status: 'paused' } }));
      } else {
        const st = audio.getVisibleStations(data.stations, data.hiddenStations).find((s) => s.id === sound.stationId);
        if (st) get().playStation(st);
      }
    },
    stopStation() { audio.stopRadio(); set((s) => ({ sound: { ...s.sound, stationId: null, status: 'idle' } })); },
    setRadioVolume(v) {
      audio.setRadioVolume(v);
      set((s) => ({ sound: { ...s.sound, radioVolume: v } }));
      writeSoundPrefs({ radioVolume: v });
    },
    setAmbient(id, v) {
      audio.setAmbient(id, v);
      set((s) => ({ sound: { ...s.sound, ambient: { ...s.sound.ambient, [id]: v } } }));
    },
    addStation(s) { mut((d) => ({ ...d, stations: [...d.stations, { ...s, id: uid(), custom: true }] })); },
    removeStation(id) {
      if (get().sound.stationId === id) get().stopStation();
      const isBuiltIn = audio.STATIONS.some((s) => s.id === id);
      const curLast = get().data.lastAudio;
      const clearLast = curLast?.kind === 'station' && curLast.stationId === id;
      if (clearLast) writeSoundPrefs({ lastAudio: null });
      mut((d) => ({
        ...d,
        stations: d.stations.filter((s) => s.id !== id),
        hiddenStations: isBuiltIn
          ? [...new Set([...(d.hiddenStations || []), id])]
          : (d.hiddenStations || []),
        lastAudio: clearLast ? undefined : d.lastAudio,
      }));
    },
    restoreDefaultStations() {
      mut((d) => ({ ...d, hiddenStations: [] }));
    },

    addPlaylist(name) {
      const id = uid();
      const clean = name.trim() || 'Nova playlist';
      mut((d) => ({ ...d, playlists: [...(d.playlists || []), { id, name: clean, tracks: [] }] }));
      return id;
    },
    renamePlaylist(id, name) {
      const clean = name.trim();
      if (!clean) return;
      mut((d) => ({ ...d, playlists: (d.playlists || []).map((p) => (p.id === id ? { ...p, name: clean } : p)) }));
    },
    removePlaylist(id) {
      if (get().sound.playlistId === id) get().stopTrack();
      const curLast = get().data.lastAudio;
      const clearLast = curLast?.kind === 'track' && curLast.playlistId === id;
      if (clearLast) writeSoundPrefs({ lastAudio: null });
      mut((d) => ({
        ...d,
        playlists: (d.playlists || []).filter((p) => p.id !== id),
        lastAudio: clearLast ? undefined : d.lastAudio,
      }));
    },
    addPlaylistTracks(playlistId, tracks) {
      if (!tracks.length) return;
      const items: PlaylistTrack[] = tracks.map((t) => ({ ...t, id: uid() }));
      mut((d) => ({
        ...d,
        playlists: (d.playlists || []).map((p) => (p.id === playlistId ? { ...p, tracks: [...p.tracks, ...items] } : p)),
      }));
    },
    removePlaylistTrack(playlistId, trackId) {
      const s = get().sound;
      if (s.playlistId === playlistId && s.trackId === trackId) get().stopTrack();
      const curLast = get().data.lastAudio;
      const clearLast = curLast?.kind === 'track' && curLast.playlistId === playlistId && curLast.trackId === trackId;
      if (clearLast) writeSoundPrefs({ lastAudio: null });
      mut((d) => ({
        ...d,
        playlists: (d.playlists || []).map((p) => (p.id === playlistId ? { ...p, tracks: p.tracks.filter((t) => t.id !== trackId) } : p)),
        lastAudio: clearLast ? undefined : d.lastAudio,
      }));
    },
    movePlaylistTrack(playlistId, from, to) {
      mut((d) => ({
        ...d,
        playlists: (d.playlists || []).map((p) => {
          if (p.id !== playlistId) return p;
          if (from < 0 || to < 0 || from >= p.tracks.length || to >= p.tracks.length) return p;
          const arr = [...p.tracks];
          const [it] = arr.splice(from, 1);
          arr.splice(to, 0, it);
          return { ...p, tracks: arr };
        }),
      }));
    },
    playTrack(playlistId, trackId) {
      audio.stopRadio();
      const lastAudio: LastAudio = { kind: 'track', playlistId, trackId };
      writeSoundPrefs({ lastAudio });
      set((s) => ({
        sound: {
          ...s.sound,
          stationId: null,
          status: 'idle',
          playlistId,
          trackId,
          trackPlaying: true,
        },
      }));
      mut((d) => ({ ...d, lastAudio }));
    },
    toggleTrackPlay() {
      set((s) => {
        if (!s.sound.trackId) return s;
        return { sound: { ...s.sound, trackPlaying: !s.sound.trackPlaying } };
      });
    },
    stopTrack() {
      set((s) => ({ sound: { ...s.sound, playlistId: null, trackId: null, trackPlaying: false, showVideo: false } }));
    },
    nextTrack(auto) {
      const { sound, data } = get();
      const pl = (data.playlists || []).find((p) => p.id === sound.playlistId);
      if (!pl || !pl.tracks.length) return;
      const idx = pl.tracks.findIndex((t) => t.id === sound.trackId);
      if (auto && sound.trackRepeat === 'one' && idx >= 0) {
        set((s) => ({ sound: { ...s.sound, trackPlaying: true } }));
        return;
      }
      let nextIdx = 0;
      if (sound.trackShuffle && pl.tracks.length > 1) {
        do { nextIdx = Math.floor(Math.random() * pl.tracks.length); } while (nextIdx === idx);
      } else {
        nextIdx = idx >= 0 ? (idx + 1) % pl.tracks.length : 0;
      }
      get().playTrack(pl.id, pl.tracks[nextIdx].id);
    },
    prevTrack() {
      const { sound, data } = get();
      const pl = (data.playlists || []).find((p) => p.id === sound.playlistId);
      if (!pl || !pl.tracks.length) return;
      const idx = pl.tracks.findIndex((t) => t.id === sound.trackId);
      const prevIdx = idx > 0 ? idx - 1 : pl.tracks.length - 1;
      get().playTrack(pl.id, pl.tracks[prevIdx].id);
    },
    toggleShuffle() { set((s) => ({ sound: { ...s.sound, trackShuffle: !s.sound.trackShuffle } })); },
    toggleRepeat() { set((s) => ({ sound: { ...s.sound, trackRepeat: s.sound.trackRepeat === 'all' ? 'one' : 'all' } })); },
    setShowVideo(v) { set((s) => ({ sound: { ...s.sound, showVideo: v } })); },
  };
});
