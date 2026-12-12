import { create } from 'zustand';
import type { Data, Essay, EssayThemeItem, Flashcard, FlashcardDeckOverride, FlashcardKind, FlashcardRating, FlashcardReviewLog, FlashcardSettings, FlashcardSource, LastStudied, PdfDoc, PdfExcerpt, PlaylistTrack, Session, Settings, Shortcut, Station, StudyQuestion, Subject, Summary, Task, TimerMode, Topic, TrashItem, VideoLesson, View } from './types';
import { bridge } from './bridge';
import { emptyData, defaultSettings, demoData, createDemoSummaries } from './demo';
import { fmtMinutes, newTopic, nextInk, uid } from './util';
import * as audio from './audio';
import { useWeb, normalizeUrl } from './web';
import type { AmbientId } from './audio';
import { ANKI_SUBJECT_ID, durationOf, restoreTimer, sessionTimestampForDay, toSavedTimer, upsertFocusSession, type Timer } from './timer';
import { createInitialFlashcardFields, extractClozeIndices, hasFlashcardContent, isSameClozeNote, moveDeckInLayout, removeClozeCardFromList, resolveDeckFlashcardSettings, resolveFlashcardSettings, sanitizeFlashcardHtml, scheduleCard, tomorrowKey, type DeckDropPosition } from './fsrs';

export { ANKI_SUBJECT_ID };
export type LibraryTab = 'arquivos' | 'resumos' | 'questoes' | 'flashcards' | 'marcacoes' | 'lixeira';
export type TopicTab = 'aulas' | 'pdfs' | 'resumos' | 'questoes' | 'flashcards' | 'notas';

export interface FlashcardInput {
  kind: FlashcardKind;
  header?: string;
  front: string;
  back: string;
  extra?: string;
  subjectId?: string;
  topicId?: string;
  tags?: string[];
  source?: FlashcardSource;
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

interface State {
  loaded: boolean;
  data: Data;
  view: View;
  subjectId: string | null;
  topicId: string | null;
  topicTab: TopicTab;
  activeVideoId: string | null;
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
  openTopic(subjectId: string, topicId: string, opts?: { tab?: TopicTab; videoId?: string }): void;
  closeTopic(): void;
  setTopicTab(tab: TopicTab): void;
  setActiveVideo(id: string | null): void;
  setReturnTopic(ctx: { subjectId: string; topicId: string } | null): void;
  returnToTopic(): void;
  recordLastStudied(item: Omit<LastStudied, 'at'>): void;
  commandOpen: boolean;
  toggleCommand(open?: boolean): void;
  settingsTab: 'geral' | 'flashcards' | 'atalhos';
  setSettingsTab(t: 'geral' | 'flashcards' | 'atalhos'): void;
  materialsTab: 'arquivos' | 'resumos' | 'lixeira';
  setMaterialsTab(t: 'arquivos' | 'resumos' | 'lixeira'): void;
  notify(text: string): void;
  loadDemo(): void;
  startEmpty(): void;
  replaceData(d: Data): void;

  // sessões de estudo (registro manual e edição)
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

  // videoaulas
  addVideos(items: Omit<VideoLesson, 'id' | 'addedAt' | 'watched'>[]): string[];
  updateVideo(id: string, patch: Partial<VideoLesson>): void;
  removeVideo(id: string): void;
  moveVideo(id: string, dir: -1 | 1): void;

  // tarefas
  tasksOpen: boolean;
  toggleTasks(open?: boolean): void;
  addTask(t: Partial<Task> & { title: string }): Task;
  updateTask(id: string, patch: Partial<Task>): void;
  removeTask(id: string): void;
  clearDone(): void;

  // atalhos
  addShortcut(s: Omit<Shortcut, 'id'>): void;
  updateShortcut(id: string, patch: Partial<Shortcut>): void;
  removeShortcut(id: string): void;
  moveShortcut(from: number, to: number): void;
  openShortcut(s: Shortcut, forceExternal?: boolean): Promise<void>;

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
  jumpToQuestion(id: string): void;
  addQuestions(items: Omit<StudyQuestion, 'id' | 'createdAt' | 'attempts'>[]): string[];
  answerQuestion(id: string, selectedOptionId: string, eliminatedIds?: string[]): boolean;
  updateQuestion(id: string, patch: Partial<StudyQuestion>): void;
  removeQuestion(id: string): void;
  resetQuestionAttempts(ids?: string[]): void;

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
  addFlashcard(input: FlashcardInput): string[];
  addFlashcardsBatch(items: FlashcardInput[]): string[];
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

  // timer
  setMode(m: TimerMode): void;
  start(): void;
  pause(): void;
  reset(): void;
  commitAndReset(): void;
  skip(): void;
  setTimerSubject(id?: string): void;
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

let saveTimer: any = null;
let lastSaveErrorAt = 0;
let lastSavedPayload = '';
function notifySaveError() {
  const now = Date.now();
  if (now - lastSaveErrorAt < 60000) return;
  lastSaveErrorAt = now;
  useStore.getState().notify('Não consegui salvar seus dados. Verifique o espaço em disco.');
}
function runSave(data: Data, force = false) {
  let serialized = '';
  try {
    serialized = JSON.stringify(data);
  } catch {
    serialized = '';
  }
  if (!force && serialized && serialized === lastSavedPayload) return;
  if (serialized) lastSavedPayload = serialized;
  Promise.resolve(bridge.save(data))
    .then((res) => {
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
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => runSave(data), 450);
}
function persistNow(data: Data) {
  clearTimeout(saveTimer);
  runSave(data, true);
}

function mergeWithEmpty(d: Partial<Data>): Data {
  const base = emptyData();
  return {
    ...base,
    ...d,
    subjects: Array.isArray(d.subjects) ? d.subjects : base.subjects,
    tasks: Array.isArray(d.tasks) ? d.tasks : base.tasks,
    shortcuts: Array.isArray(d.shortcuts) ? d.shortcuts : base.shortcuts,
    sessions: Array.isArray(d.sessions) ? d.sessions : base.sessions,
    stations: Array.isArray(d.stations) ? d.stations : base.stations,
    pdfs: Array.isArray(d.pdfs) ? d.pdfs : base.pdfs,
    openPdfIds: Array.isArray(d.openPdfIds) ? d.openPdfIds : base.openPdfIds,
    videos: Array.isArray(d.videos) ? d.videos : base.videos,
    lastStudied: d.lastStudied && typeof d.lastStudied === 'object' ? d.lastStudied : undefined,
    playlists: Array.isArray(d.playlists) ? d.playlists : base.playlists,
    essays: Array.isArray(d.essays) ? d.essays : base.essays,
    essayThemes: Array.isArray(d.essayThemes) ? d.essayThemes : base.essayThemes,
    questions: Array.isArray(d.questions) ? d.questions : base.questions,
    summaries: Array.isArray(d.summaries) ? d.summaries : base.summaries,
    flashcards: Array.isArray(d.flashcards) ? d.flashcards : base.flashcards,
    flashcardLogs: Array.isArray(d.flashcardLogs) ? d.flashcardLogs : base.flashcardLogs,
    trash: Array.isArray(d.trash) ? d.trash : base.trash,
    settings: {
      ...defaultSettings,
      ...(d.settings && typeof d.settings === 'object' ? d.settings : {}),
      flashcards: resolveFlashcardSettings(d.settings?.flashcards),
    },
  };
}
// Ao fechar: preserva o estado atual do pomodoro (sem zerar), garante o tempo já contado no histórico e grava de forma síncrona
let lastUnloadFlush = 0;
function flushBeforeUnload() {
  clearTimeout(saveTimer);
  const st = useStore.getState();
  if (!st.loaded) return;
  const now = Date.now();
  if (now - lastUnloadFlush < 1000) return;
  lastUnloadFlush = now;
  st.flushTimer();
  clearTimeout(saveTimer);
  bridge.saveSync(useStore.getState().data);
}
window.addEventListener('beforeunload', flushBeforeUnload);
window.addEventListener('pagehide', flushBeforeUnload);

const loadSound = (): Sound => {
  try {
    const s = JSON.parse(localStorage.getItem('vertice-sound') || '{}');
    return {
      stationId: null, status: 'idle', radioVolume: s.radioVolume ?? 0.6, ambient: {},
      playlistId: null, trackId: null, trackPlaying: false, trackShuffle: false, trackRepeat: 'all', showVideo: false,
    };
  } catch {
    return {
      stationId: null, status: 'idle', radioVolume: 0.6, ambient: {},
      playlistId: null, trackId: null, trackPlaying: false, trackShuffle: false, trackRepeat: 'all', showVideo: false,
    };
  }
};

export const useStore = create<State>((set, get) => {
  const mut = (fn: (d: Data) => Data) => {
    const data = fn(get().data);
    set({ data });
    persist(data);
  };
  const mapSubject = (id: string, fn: (s: Subject) => Subject) =>
    mut((d) => ({ ...d, subjects: d.subjects.map((s) => (s.id === id ? fn(s) : s)) }));

  audio.onRadioStatus((status) => set((s) => ({ sound: { ...s.sound, status } })));

  return {
    loaded: false,
    data: emptyData(),
    view: 'inicio',
    subjectId: null,
    topicId: null,
    topicTab: 'aulas',
    activeVideoId: null,
    courseTab: 'materias',
    libraryTab: 'arquivos',
    returnTopic: null,
    timer: { mode: 'focus', running: false, endsAt: null, remaining: 25 * 60000, completed: 0, startedAt: null, accrued: 0, sessionId: null },
    sound: loadSound(),
    toast: null,
    now: Date.now(),

    async init() {
      let data: Data | null = await bridge.load();
      const wantsDemo = new URLSearchParams(location.search).has('demo') || import.meta.env.VITE_PREVIEW === '1';
      if (wantsDemo && (!data || !data.subjects?.length)) {
        data = demoData();
      }
      if (data) {
        const hadSummariesField = Array.isArray(data.summaries);
        data = {
          ...emptyData(),
          ...data,
          settings: {
            ...defaultSettings,
            ...(data.settings || {}),
            flashcards: resolveFlashcardSettings(data.settings?.flashcards),
          },
        };
        let seededDemoSummaries = false;
        if (wantsDemo && !hadSummariesField && data.subjects.length > 0) {
          data = { ...data, summaries: createDemoSummaries(data.subjects) };
          seededDemoSummaries = true;
        }
        const restored = restoreTimer(data);
        const nextData = restored.dirty
          ? { ...data, sessions: restored.sessions, timer: toSavedTimer(restored.timer, Date.now()) }
          : data;
        set({ data: nextData, loaded: true, subjectId: nextData.subjects[0]?.id ?? null, timer: restored.timer });
        if (restored.dirty || seededDemoSummaries) persist(nextData);
      } else {
        const empty = emptyData();
        set({
          loaded: true,
          data: empty,
          timer: { mode: 'focus', running: false, endsAt: null, remaining: durationOf(empty.settings, 'focus'), completed: 0, startedAt: null, accrued: 0, sessionId: null },
        });
      }

      // Encontra programas instalados (Anki etc.) e oferece como atalho
      if (bridge.native) {
        const found = await bridge.detectApps();
        const d = get().data;
        if (!d.seeded && found.length) {
          const shortcuts = [...d.shortcuts];
          for (const f of found) {
            if (!shortcuts.some((s) => s.target.toLowerCase() === f.path.toLowerCase()))
              shortcuts.push({ id: uid(), name: f.name, kind: 'app', target: f.path, icon: f.icon, pinned: true });
          }
          mut((x) => ({ ...x, shortcuts, seeded: true }));
        } else if (d.shortcuts.some((s) => s.kind === 'app' && !s.icon)) {
          // atualiza ícones de programas
          const shortcuts = await Promise.all(d.shortcuts.map(async (s) => s.kind !== 'site' && !s.icon && bridge.iconFor ? { ...s, icon: await bridge.iconFor(s.target) } : s));
          mut((x) => ({ ...x, shortcuts }));
        }
      }
    },

    go(view) {
      if (view === 'tarefas') { set((s) => ({ tasksOpen: !s.tasksOpen })); return; }
      if (view === 'ajustes') set({ view, settingsTab: 'geral' });
      else if (view === 'edital') set({ view: 'edital', courseTab: 'materias' });
      else set({ view });
    },
    openShortcuts() { set({ view: 'ajustes', settingsTab: 'atalhos' }); },
    openSummaries() { set({ view: 'edital', courseTab: 'biblioteca', libraryTab: 'resumos', materialsTab: 'resumos', summaryOpen: null, returnTopic: null }); },
    openLibrary(tab = 'arquivos') {
      const matTab = tab === 'resumos' ? 'resumos' : tab === 'lixeira' ? 'lixeira' : 'arquivos';
      set({
        view: 'edital',
        courseTab: 'biblioteca',
        libraryTab: tab,
        materialsTab: matTab,
        pdfOpen: null,
        summaryOpen: null,
        returnTopic: null,
      });
    },
    setCourseTab(courseTab) { set({ courseTab }); },
    setLibraryTab(libraryTab) {
      const matTab = libraryTab === 'resumos' ? 'resumos' : libraryTab === 'lixeira' ? 'lixeira' : 'arquivos';
      set({ libraryTab, materialsTab: matTab });
    },
    openTopic(subjectId, topicId, opts) {
      const st = get();
      const subj = st.data.subjects.find((s) => s.id === subjectId);
      const topic = subj?.topics.find((t) => t.id === topicId);
      const tab = opts?.tab || (opts?.videoId ? 'aulas' : 'aulas');
      set({
        view: 'edital',
        courseTab: 'materias',
        subjectId,
        topicId,
        topicTab: tab,
        activeVideoId: opts?.videoId ?? null,
        returnTopic: null,
      });
      if (subj && topic) {
        get().recordLastStudied({
          subjectId,
          topicId,
          kind: opts?.videoId ? 'video' : 'topic',
          itemId: opts?.videoId,
          title: topic.title,
        });
      }
    },
    closeTopic() { set({ topicId: null, activeVideoId: null }); },
    setTopicTab(topicTab) { set({ topicTab }); },
    setActiveVideo(activeVideoId) {
      set({ activeVideoId });
      if (activeVideoId) {
        const v = (get().data.videos || []).find((x) => x.id === activeVideoId);
        if (v) {
          get().recordLastStudied({
            subjectId: v.subjectId,
            topicId: v.topicId,
            kind: 'video',
            itemId: v.id,
            title: v.title,
          });
        }
      }
    },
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
        set({ view: 'edital', courseTab: 'biblioteca', pdfOpen: null, summaryOpen: null });
      }
    },
    recordLastStudied(item) {
      const next: LastStudied = { ...item, at: Date.now() };
      mut((d) => ({ ...d, lastStudied: next }));
    },
    commandOpen: false,
    toggleCommand(open) { set((s) => ({ commandOpen: open ?? !s.commandOpen })); },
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
        activeVideoId: null,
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
        timer: { mode: 'focus', running: false, endsAt: null, remaining: durationOf(d.settings, 'focus'), completed: 0, startedAt: null, accrued: 0, sessionId: null },
      });
      persist(d);
    },
    startEmpty() { mut((d) => ({ ...d, welcomed: true })); },
    replaceData(d) {
      const data = { ...mergeWithEmpty(d), timer: undefined };
      const localVideoPaths = (data.videos || []).filter((v) => v.kind === 'local').map((v) => v.source);
      if (localVideoPaths.length) bridge.videoRegister(localVideoPaths);
      set({
        data,
        subjectId: data.subjects[0]?.id ?? null,
        topicId: null,
        activeVideoId: null,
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
        timer: { mode: 'focus', running: false, endsAt: null, remaining: durationOf(data.settings, 'focus'), completed: 0, startedAt: null, accrued: 0, sessionId: null },
      });
      persistNow(data);
    },

    /* edital / matérias */
    selectSubject(id) { set({ subjectId: id, topicId: null, activeVideoId: null }); },
    addSubject(name) {
      const id = uid();
      mut((d) => ({ ...d, subjects: [...d.subjects, { id, name, ink: nextInk(d.subjects.map((s) => s.ink)), weight: 1, topics: [] }] }));
      set({ subjectId: id, topicId: null, activeVideoId: null });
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
            return tr;
          }),
          videos: (d.videos || []).filter((v) => v.subjectId !== id),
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
        activeVideoId: s.subjectId === id ? null : s.activeVideoId,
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
        videos: (d.videos || []).map((v) => (v.topicId === topicId ? { ...v, topicId: undefined } : v)),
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
          return tr;
        }),
      }));
      set((s) => (s.topicId === topicId ? { topicId: null, activeVideoId: null } : {}));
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

    /* videoaulas */
    addVideos(items) {
      if (!items.length) return [];
      const now = Date.now();
      const created: VideoLesson[] = [];
      const localPaths: string[] = [];
      mut((d) => {
        const list = [...(d.videos || [])];
        for (let i = 0; i < items.length; i++) {
          const it = items[i];
          const dup = list.find(
            (v) =>
              v.subjectId === it.subjectId &&
              (v.topicId || '') === (it.topicId || '') &&
              v.kind === it.kind &&
              v.source.toLowerCase() === it.source.toLowerCase(),
          );
          if (dup) continue;
          const sameGroup = list.filter((v) => v.subjectId === it.subjectId && (v.topicId || '') === (it.topicId || ''));
          const maxOrder = sameGroup.reduce((acc, v, idx) => Math.max(acc, typeof v.order === 'number' ? v.order : idx), -1);
          const v: VideoLesson = {
            ...it,
            id: uid() + i,
            watched: false,
            order: maxOrder + 1,
            addedAt: now + i,
          };
          list.push(v);
          created.push(v);
          if (v.kind === 'local') localPaths.push(v.source);
        }
        return { ...d, videos: list };
      });
      if (localPaths.length) bridge.videoRegister(localPaths);
      return created.map((v) => v.id);
    },
    updateVideo(id, patch) {
      mut((d) => ({
        ...d,
        videos: (d.videos || []).map((v) => {
          if (v.id !== id) return v;
          const next: VideoLesson = { ...v, ...patch };
          if (patch.watched === true && !v.watched) next.watchedAt = Date.now();
          else if (patch.watched === false) next.watchedAt = undefined;
          return next;
        }),
      }));
    },
    removeVideo(id) {
      mut((d) => ({
        ...d,
        videos: (d.videos || []).filter((v) => v.id !== id),
        lastStudied: d.lastStudied?.itemId === id ? undefined : d.lastStudied,
      }));
      set((s) => (s.activeVideoId === id ? { activeVideoId: null } : {}));
    },
    moveVideo(id, dir) {
      mut((d) => {
        const all = [...(d.videos || [])];
        const target = all.find((v) => v.id === id);
        if (!target) return d;
        const group = all
          .filter((v) => v.subjectId === target.subjectId && (v.topicId || '') === (target.topicId || ''))
          .sort((a, b) => (a.order ?? a.addedAt) - (b.order ?? b.addedAt));
        const idx = group.findIndex((v) => v.id === id);
        const swap = idx + dir;
        if (idx < 0 || swap < 0 || swap >= group.length) return d;
        [group[idx], group[swap]] = [group[swap], group[idx]];
        const orderById = new Map(group.map((v, i) => [v.id, i]));
        return {
          ...d,
          videos: all.map((v) => (orderById.has(v.id) ? { ...v, order: orderById.get(v.id)! } : v)),
        };
      });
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

    /* atalhos */
    addShortcut(s) {
      const data = { ...get().data, shortcuts: [...get().data.shortcuts, { id: uid(), ...s }] };
      set({ data });
      persistNow(data);
    },
    updateShortcut(id, patch) {
      const data = { ...get().data, shortcuts: get().data.shortcuts.map((s) => (s.id === id ? { ...s, ...patch } : s)) };
      set({ data });
      persistNow(data);
    },
    removeShortcut(id) { mut((d) => ({ ...d, shortcuts: d.shortcuts.filter((s) => s.id !== id) })); },
    moveShortcut(from, to) {
      mut((d) => { const arr = [...d.shortcuts]; const [it] = arr.splice(from, 1); arr.splice(to, 0, it); return { ...d, shortcuts: arr }; });
    },
    async openShortcut(s, forceExternal) {
      if (s.kind === 'site' && !s.external && !forceExternal) {
        const w = useWeb.getState();
        const host = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
        const existing = w.tabs.find((t) => host(t.current) === host(normalizeUrl(s.target)));
        if (existing) w.activate(existing.id);
        else w.open(s.target, { title: s.name, favicon: s.icon || undefined });
        set({ view: 'web' });
        return;
      }
      if (s.kind === 'file' && /\.pdf$/i.test(s.target) && !s.external && !forceExternal) {
        get().openPdfPath(s.target, s.name);
        return;
      }
      const r = await bridge.open(s.kind, s.target);
      if (!r.ok) get().notify(r.error || `Não foi possível abrir ${s.name}. Confira o caminho em Editar.`);
    },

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
        view: 'edital',
        courseTab: 'biblioteca',
        libraryTab: 'questoes',
        questionJump: { id, seq: questionJumpSeq },
      });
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
      mut((d) => ({
        ...d,
        questions: (d.questions || []).map((q) => {
          if (q.id !== id) return q;
          isCorrect = q.correctOptionId.trim().toUpperCase() === selectedOptionId.trim().toUpperCase();
          return {
            ...q,
            attempts: [
              ...(q.attempts || []),
              {
                answeredAt: Date.now(),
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
      mut((d) => ({ ...d, questions: (d.questions || []).filter((q) => q.id !== id) }));
    },
    resetQuestionAttempts(ids) {
      const idSet = ids ? new Set(ids) : null;
      mut((d) => ({
        ...d,
        questions: (d.questions || []).map((q) => (!idSet || idSet.has(q.id) ? { ...q, attempts: [] } : q)),
      }));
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
        view: 'edital',
        courseTab: 'biblioteca',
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

    addFlashcard(input) {
      return get().addFlashcardsBatch([input]);
    },
    addFlashcardsBatch(items) {
      if (!items.length) return [];
      const created: Flashcard[] = [];
      const baseNow = Date.now();
      let offset = 0;

      for (const item of items) {
        const header = item.header ? item.header.trim() : undefined;
        const front = sanitizeFlashcardHtml(item.front || '').trim();
        const back = sanitizeFlashcardHtml(item.back || '').trim();
        const extra = item.extra ? sanitizeFlashcardHtml(item.extra).trim() : undefined;
        if (!hasFlashcardContent(front)) continue;
        const cleanTags = (item.tags || []).map((t) => t.trim()).filter(Boolean);
        const clozeIndices = item.kind === 'cloze' ? extractClozeIndices(front) : [];

        if (item.kind === 'cloze') {
          const indices = clozeIndices.length ? clozeIndices : [1];
          const noteId = uid();
          for (const idx of indices) {
            const now = baseNow + offset++;
            created.push({
              id: uid(),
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
              ...createInitialFlashcardFields(now),
            });
          }
        } else {
          if (!hasFlashcardContent(back)) continue;
          const now = baseNow + offset++;
          created.push({
            id: uid(),
            kind: 'basic',
            header: header || undefined,
            front,
            back,
            extra: extra || undefined,
            subjectId: item.subjectId || undefined,
            topicId: item.topicId || undefined,
            tags: cleanTags.length ? cleanTags : undefined,
            source: item.source,
            ...createInitialFlashcardFields(now),
          });
        }
      }

      if (!created.length) return [];
      mut((d) => ({ ...d, flashcards: [...created, ...(d.flashcards || [])] }));
      return created.map((c) => c.id);
    },
    updateFlashcard(id, patch) {
      const now = Date.now();
      mut((d) => {
        const list = d.flashcards || [];
        const target = list.find((c) => c.id === id);
        if (!target) return d;
        const nextHeader = patch.header !== undefined ? (patch.header.trim() || undefined) : target.header;
        const nextFront = patch.front !== undefined ? sanitizeFlashcardHtml(patch.front).trim() : target.front;
        const nextBack = patch.back !== undefined ? sanitizeFlashcardHtml(patch.back).trim() : target.back;
        const nextExtra = patch.extra !== undefined ? (sanitizeFlashcardHtml(patch.extra).trim() || undefined) : target.extra;
        const nextTags = patch.tags !== undefined ? (patch.tags.map((t) => t.trim()).filter(Boolean) || undefined) : target.tags;
        const shouldSyncNote = target.kind === 'cloze' && (patch.header !== undefined || patch.front !== undefined || patch.extra !== undefined || patch.subjectId !== undefined || patch.topicId !== undefined || patch.tags !== undefined);
        const siblingIds = shouldSyncNote
          ? new Set(list.filter((c) => c.id !== id && isSameClozeNote(c, target)).map((c) => c.id))
          : new Set<string>();
        const noteCardIds = new Set<string>([id, ...siblingIds]);
        const indices = target.kind === 'cloze' && patch.front !== undefined ? extractClozeIndices(nextFront) : [];
        const resolvedNoteId = target.kind === 'cloze'
          ? (target.noteId || (siblingIds.size > 0 || indices.length > 1 ? uid() : undefined))
          : target.noteId;

        let updated = list.map((c) => {
          if (c.id === id) {
            return {
              ...c,
              ...patch,
              noteId: resolvedNoteId,
              header: nextHeader,
              front: nextFront,
              back: (patch.kind ?? c.kind) === 'cloze' ? '' : nextBack,
              extra: nextExtra,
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
              subjectId: patch.subjectId !== undefined ? patch.subjectId : c.subjectId,
              topicId: patch.topicId !== undefined ? patch.topicId : c.topicId,
              tags: nextTags && nextTags.length ? nextTags : undefined,
              updatedAt: now,
            };
          }
          return c;
        });

        // Sincroniza omissões Cloze: remove cards de índices retirados (ex.: c4) e cria os novos
        if (target.kind === 'cloze' && patch.front !== undefined && indices.length > 0) {
          const validIndices = new Set(indices);
          const hasAnyKept = updated.some((c) => noteCardIds.has(c.id) && validIndices.has(c.clozeIndex || 1));

          if (hasAnyKept) {
            updated = updated.filter((c) => !noteCardIds.has(c.id) || validIndices.has(c.clozeIndex || 1));
          } else {
            // Se todos os índices foram renomeados (ex.: c1 -> c2), preserva o card principal com o novo índice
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
                noteId: resolvedNoteId,
                clozeIndex: idx,
                kind: 'cloze',
                header: nextHeader,
                front: nextFront,
                back: '',
                extra: nextExtra,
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
      mut((d) => ({
        ...d,
        flashcards: (d.flashcards || []).filter((c) => c.id !== id),
      }));
    },
    removeClozeCard(id) {
      const now = Date.now();
      mut((d) => ({
        ...d,
        flashcards: removeClozeCardFromList(d.flashcards || [], id, now),
      }));
    },
    removeFlashcardsBatch(ids) {
      if (!ids.length) return;
      const drop = new Set(ids);
      mut((d) => ({
        ...d,
        flashcards: (d.flashcards || []).filter((c) => !drop.has(c.id)),
      }));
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
      const outcome = scheduleCard(card, rating, now, fcSettings);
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

      const buryDate = tomorrowKey(now);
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
          if (fcSettings.burySiblings && card.noteId && c.noteId === card.noteId && !c.suspended && c.buriedUntil !== buryDate) {
            buriedSiblingIds.push(c.id);
            return { ...c, buriedUntil: buryDate };
          }
          return c;
        });
        const nextLogs = [...(d.flashcardLogs || []).slice(-4999), log];
        return { ...d, flashcards: nextCards, flashcardLogs: nextLogs };
      });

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
        const { timer, data } = get();
        const hasCycleStarted = timer.running || timer.startedAt !== null || timer.accrued > 0 || (timer.sessionIds?.length ?? 0) > 0;
        if (!hasCycleStarted) {
          const nextTimer: Timer = { ...timer, remaining: durationOf(data.settings, timer.mode, timer.subjectId) };
          const nextData: Data = { ...data, timer: toSavedTimer(nextTimer, Date.now()) };
          set({ data: nextData, timer: nextTimer });
          persist(nextData);
        }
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

    /* timer */
    setMode(mode) {
      const { timer, data } = get();
      const now = Date.now();
      const activeRun = timer.running && timer.endsAt ? Math.max(0, timer.remaining - Math.max(0, timer.endsAt - now)) : 0;
      const synced = upsertFocusSession(data.sessions, { ...timer, accrued: timer.accrued + activeRun });
      const nextTimer: Timer = {
        ...timer,
        mode,
        running: false,
        endsAt: null,
        startedAt: null,
        accrued: 0,
        sessionId: null,
        sessionIds: [],
        remaining: durationOf(data.settings, mode, timer.subjectId),
      };
      const nextData: Data = { ...data, sessions: synced.sessions, timer: toSavedTimer(nextTimer, now) };
      set({ data: nextData, timer: nextTimer });
      persistNow(nextData);
    },
    start() {
      const { timer, data } = get();
      if (timer.running) return;
      const now = Date.now();
      const nextTimer: Timer = {
        ...timer,
        running: true,
        endsAt: now + timer.remaining,
        startedAt: timer.startedAt ?? now,
      };
      const nextData: Data = { ...data, timer: toSavedTimer(nextTimer, now) };
      set({ data: nextData, timer: nextTimer });
      persist(nextData);
    },
    pause() {
      const { timer, data } = get();
      if (!timer.running || !timer.endsAt) return;
      const now = Date.now();
      const rem = Math.max(0, timer.endsAt - now);
      const added = Math.max(0, timer.remaining - rem);
      const pausedTimer: Timer = {
        ...timer,
        running: false,
        endsAt: null,
        remaining: rem,
        accrued: timer.accrued + added,
      };
      const synced = upsertFocusSession(data.sessions, pausedTimer);
      const finalTimer: Timer = { ...pausedTimer, sessionId: synced.sessionId, sessionIds: synced.sessionIds };
      const nextData: Data = { ...data, sessions: synced.sessions, timer: toSavedTimer(finalTimer, now) };
      set({ data: nextData, timer: finalTimer });
      persistNow(nextData);
    },
    reset() {
      const { timer, data } = get();
      const now = Date.now();
      // Reiniciar sem computar: descarta todos os trechos da sessão parcial em andamento (se houver)
      const discardIds = new Set<string>(timer.sessionIds || []);
      if (timer.sessionId) discardIds.add(timer.sessionId);
      const nextSessions = discardIds.size > 0
        ? data.sessions.filter((s) => !discardIds.has(s.id))
        : data.sessions;
      const nextTimer: Timer = {
        ...timer,
        running: false,
        endsAt: null,
        startedAt: null,
        accrued: 0,
        sessionId: null,
        sessionIds: [],
        remaining: durationOf(data.settings, timer.mode, timer.subjectId),
      };
      const nextData: Data = { ...data, sessions: nextSessions, timer: toSavedTimer(nextTimer, now) };
      set({ data: nextData, timer: nextTimer });
      persistNow(nextData);
    },
    commitAndReset() {
      const { timer, data } = get();
      const now = Date.now();
      const activeRun = timer.running && timer.endsAt ? Math.max(0, timer.remaining - Math.max(0, timer.endsAt - now)) : 0;
      const elapsed = timer.accrued + activeRun;
      let nextSessions = data.sessions;
      const trackedIds = new Set<string>(timer.sessionIds || []);
      if (timer.sessionId) trackedIds.add(timer.sessionId);
      const hadPriorSegments = trackedIds.size > (timer.sessionId ? 1 : 0);

      if (timer.mode === 'focus') {
        if (elapsed >= 30000 || (!hadPriorSegments && elapsed >= 5000)) {
          const segMinutes = Math.max(1, Math.round(elapsed / 60000));
          const startAt = timer.startedAt ?? (now - elapsed);
          if (timer.sessionId) {
            const idx = data.sessions.findIndex((s) => s.id === timer.sessionId);
            if (idx >= 0) {
              nextSessions = [...data.sessions];
              nextSessions[idx] = { ...nextSessions[idx], minutes: segMinutes, subjectId: timer.subjectId };
            } else {
              nextSessions = [...data.sessions, { id: timer.sessionId, subjectId: timer.subjectId, start: startAt, minutes: segMinutes }];
            }
            trackedIds.add(timer.sessionId);
          } else {
            const id = uid();
            nextSessions = [...data.sessions, { id, subjectId: timer.subjectId, start: startAt, minutes: segMinutes }];
            trackedIds.add(id);
          }
        }
      }

      const totalCountedMinutes = nextSessions
        .filter((s) => trackedIds.has(s.id))
        .reduce((sum, s) => sum + s.minutes, 0);

      const nextTimer: Timer = {
        ...timer,
        running: false,
        endsAt: null,
        startedAt: null,
        accrued: 0,
        sessionId: null,
        sessionIds: [],
        remaining: durationOf(data.settings, timer.mode, timer.subjectId),
      };
      const nextData: Data = { ...data, sessions: nextSessions, timer: toSavedTimer(nextTimer, now) };
      set({ data: nextData, timer: nextTimer });
      persistNow(nextData);
      if (totalCountedMinutes > 0) {
        get().notify(`${fmtMinutes(totalCountedMinutes)} computados e cronômetro reiniciado.`);
      } else {
        get().notify('Cronômetro reiniciado.');
      }
    },
    skip() {
      const { timer, data } = get();
      const now = Date.now();
      const activeRun = timer.running && timer.endsAt ? Math.max(0, timer.remaining - Math.max(0, timer.endsAt - now)) : 0;
      const synced = upsertFocusSession(data.sessions, { ...timer, accrued: timer.accrued + activeRun });
      const completed = timer.mode === 'focus' ? timer.completed + 1 : timer.completed;
      const next: TimerMode = timer.mode === 'focus' ? (completed % data.settings.longEvery === 0 ? 'long' : 'short') : 'focus';
      const nextTimer: Timer = {
        ...timer,
        mode: next,
        completed: timer.mode === 'long' ? 0 : completed,
        running: false,
        endsAt: null,
        startedAt: null,
        accrued: 0,
        sessionId: null,
        sessionIds: [],
        remaining: durationOf(data.settings, next, timer.subjectId),
      };
      const nextData: Data = { ...data, sessions: synced.sessions, timer: toSavedTimer(nextTimer, now) };
      set({ data: nextData, timer: nextTimer });
      persistNow(nextData);
    },
    setTimerSubject(id) {
      const { timer, data } = get();
      if (timer.subjectId === id) return;
      const now = Date.now();
      const activeRun = timer.running && timer.endsAt ? Math.max(0, timer.remaining - Math.max(0, timer.endsAt - now)) : 0;
      const curRemaining = timer.running && timer.endsAt ? Math.max(0, timer.endsAt - now) : timer.remaining;
      const segElapsed = timer.accrued + activeRun;
      const hasCycleStarted = timer.running || timer.startedAt !== null || segElapsed > 0 || (timer.sessionIds?.length ?? 0) > 0;

      if (timer.mode === 'focus' && hasCycleStarted) {
        // Fecha e preserva o trecho da matéria anterior se já tiver tempo para registrar (>= 30s -> arredonda para minutos)
        if (segElapsed >= 30000 || timer.sessionId) {
          const synced = upsertFocusSession(data.sessions, {
            ...timer,
            startedAt: timer.startedAt ?? (now - segElapsed),
            accrued: segElapsed,
          });
          const nextTimer: Timer = {
            ...timer,
            subjectId: id,
            remaining: curRemaining,
            endsAt: timer.running ? now + curRemaining : null,
            startedAt: now,
            accrued: 0,
            sessionId: null,
            sessionIds: synced.sessionIds,
          };
          const nextData: Data = { ...data, sessions: synced.sessions, timer: toSavedTimer(nextTimer, now) };
          set({ data: nextData, timer: nextTimer });
          persistNow(nextData);
          return;
        }
        // Menos de 30s na matéria anterior: apenas troca a matéria mantendo os segundos já corridos
        const nextTimer: Timer = {
          ...timer,
          subjectId: id,
          remaining: curRemaining,
          endsAt: timer.running ? now + curRemaining : null,
          accrued: segElapsed,
        };
        const nextData: Data = { ...data, timer: toSavedTimer(nextTimer, now) };
        set({ data: nextData, timer: nextTimer });
        persist(nextData);
        return;
      }

      const canAdjustDuration = timer.mode === 'focus' && !hasCycleStarted;
      const nextTimer: Timer = {
        ...timer,
        subjectId: id,
        remaining: canAdjustDuration ? durationOf(data.settings, 'focus', id) : timer.remaining,
      };
      const nextData: Data = { ...data, timer: toSavedTimer(nextTimer, now) };
      set({ data: nextData, timer: nextTimer });
      persist(nextData);
    },
    flushTimer() {
      const { timer, data } = get();
      const now = Date.now();
      if (timer.running && timer.endsAt) {
        const rem = Math.max(0, timer.endsAt - now);
        const added = Math.max(0, timer.remaining - rem);
        const pausedTimer: Timer = {
          ...timer,
          running: false,
          endsAt: null,
          remaining: rem,
          accrued: timer.accrued + added,
        };
        const synced = upsertFocusSession(data.sessions, pausedTimer);
        const finalTimer: Timer = { ...pausedTimer, sessionId: synced.sessionId, sessionIds: synced.sessionIds };
        set({ data: { ...data, sessions: synced.sessions, timer: toSavedTimer(finalTimer, now) }, timer: finalTimer });
        return;
      }
      if (timer.startedAt) {
        const synced = upsertFocusSession(data.sessions, timer);
        const finalTimer: Timer = { ...timer, sessionId: synced.sessionId, sessionIds: synced.sessionIds };
        set({ data: { ...data, sessions: synced.sessions, timer: toSavedTimer(finalTimer, now) }, timer: finalTimer });
      }
    },
    tick() {
      const { timer, data } = get();
      if (!timer.running || !timer.endsAt) return;
      const now = Date.now();
      const remaining = timer.endsAt - now;
      if (remaining > 0) {
        const added = Math.max(0, timer.remaining - remaining);
        const nextAccrued = timer.accrued + added;
        const nextTimer: Timer = { ...timer, remaining, accrued: nextAccrued };
        const focusMinuteChanged = timer.mode === 'focus' && Math.round(nextAccrued / 60000) !== Math.round(timer.accrued / 60000);
        const breakMinuteChanged = timer.mode !== 'focus' && Math.floor(remaining / 60000) !== Math.floor(timer.remaining / 60000);
        if (focusMinuteChanged || breakMinuteChanged) {
          const synced = upsertFocusSession(data.sessions, nextTimer);
          const finalTimer: Timer = { ...nextTimer, sessionId: synced.sessionId, sessionIds: synced.sessionIds };
          const nextData: Data = { ...data, sessions: synced.sessions, timer: toSavedTimer(finalTimer, now) };
          set({ now, data: nextData, timer: finalTimer });
          persist(nextData);
        } else {
          set({ now, timer: nextTimer });
        }
        return;
      }

      // terminou
      const s = data.settings;
      const finalAdded = Math.max(0, timer.remaining);
      const finishedTimer: Timer = {
        ...timer,
        remaining: 0,
        endsAt: null,
        running: false,
        accrued: timer.accrued + finalAdded,
      };
      const synced = upsertFocusSession(data.sessions, finishedTimer);
      const wasFocus = timer.mode === 'focus';
      const completed = wasFocus ? timer.completed + 1 : timer.mode === 'long' ? 0 : timer.completed;
      const next: TimerMode = wasFocus ? (completed % s.longEvery === 0 ? 'long' : 'short') : 'focus';
      if (s.chime) audio.chime();
      const nextFocusMins = timer.subjectId === ANKI_SUBJECT_ID ? (s.ankiFocus ?? 10) : s.focus;
      if (s.notifications) bridge.notify(wasFocus ? 'Foco concluído' : 'Pausa encerrada', wasFocus ? `Hora da ${next === 'long' ? 'pausa longa' : 'pausa'}: ${next === 'long' ? s.long : s.short} min.` : `Próximo foco: ${nextFocusMins} min.`);
      const remainingNext = durationOf(s, next, timer.subjectId);
      const nextTimer: Timer = {
        ...timer,
        mode: next,
        completed,
        accrued: 0,
        sessionId: null,
        sessionIds: [],
        running: s.autoStart,
        endsAt: s.autoStart ? now + remainingNext : null,
        startedAt: s.autoStart ? now : null,
        remaining: remainingNext,
      };
      const nextData: Data = { ...data, sessions: synced.sessions, timer: toSavedTimer(nextTimer, now) };
      set({ now, data: nextData, timer: nextTimer });
      persistNow(nextData);
    },

    /* som e playlists */
    playStation(st) {
      audio.playRadio(st.urls, get().sound.radioVolume);
      set((s) => ({
        sound: { ...s.sound, stationId: st.id, status: 'loading', playlistId: null, trackId: null, trackPlaying: false },
      }));
    },
    toggleStationPlay() {
      const { sound, data } = get();
      if (!sound.stationId) return;
      if (sound.status === 'playing' || sound.status === 'loading') {
        audio.pauseRadio();
        set((s) => ({ sound: { ...s.sound, status: 'paused' } }));
      } else {
        const st = [...audio.STATIONS, ...data.stations].find((s) => s.id === sound.stationId);
        if (st) get().playStation(st);
      }
    },
    stopStation() { audio.stopRadio(); set((s) => ({ sound: { ...s.sound, stationId: null, status: 'idle' } })); },
    setRadioVolume(v) {
      audio.setRadioVolume(v);
      set((s) => ({ sound: { ...s.sound, radioVolume: v } }));
      try { localStorage.setItem('vertice-sound', JSON.stringify({ radioVolume: v })); } catch {}
    },
    setAmbient(id, v) {
      audio.setAmbient(id, v);
      set((s) => ({ sound: { ...s.sound, ambient: { ...s.sound.ambient, [id]: v } } }));
    },
    addStation(s) { mut((d) => ({ ...d, stations: [...d.stations, { ...s, id: uid(), custom: true }] })); },
    removeStation(id) {
      if (get().sound.stationId === id) get().stopStation();
      mut((d) => ({ ...d, stations: d.stations.filter((s) => s.id !== id) }));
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
      mut((d) => ({ ...d, playlists: (d.playlists || []).filter((p) => p.id !== id) }));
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
      mut((d) => ({
        ...d,
        playlists: (d.playlists || []).map((p) => (p.id === playlistId ? { ...p, tracks: p.tracks.filter((t) => t.id !== trackId) } : p)),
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
        // Recomeça a mesma faixa: força um ciclo rápido de trackPlaying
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

export { durationOf };
