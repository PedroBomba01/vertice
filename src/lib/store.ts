import { create } from 'zustand';
import type { Data, PdfDoc, Settings, Shortcut, Station, Subject, Task, TimerMode, Topic, View } from './types';
import { bridge } from './bridge';
import { emptyData, defaultSettings, demoData } from './demo';
import { newTopic, nextInk, todayKey, uid } from './util';
import * as audio from './audio';
import { useWeb, normalizeUrl } from './web';
import type { AmbientId } from './audio';

interface Timer {
  mode: TimerMode;
  running: boolean;
  endsAt: number | null;
  remaining: number; // ms
  completed: number; // focos concluídos no ciclo
  subjectId?: string;
  startedAt: number | null;
  accrued: number; // ms de foco já contados nesta sessão
}

interface Sound {
  stationId: string | null;
  status: 'idle' | 'loading' | 'playing' | 'error';
  radioVolume: number;
  ambient: Partial<Record<AmbientId, number>>;
}

interface State {
  loaded: boolean;
  data: Data;
  view: View;
  subjectId: string | null;
  timer: Timer;
  sound: Sound;
  toast: { id: number; text: string } | null;
  now: number;

  init(): Promise<void>;
  go(v: View): void;
  settingsTab: 'geral' | 'atalhos';
  setSettingsTab(t: 'geral' | 'atalhos'): void;
  notify(text: string): void;
  loadDemo(): void;
  startEmpty(): void;
  replaceData(d: Data): void;

  // edital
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
  addTask(t: Partial<Task> & { title: string }): Task;
  updateTask(id: string, patch: Partial<Task>): void;
  removeTask(id: string): void;
  clearDone(): void;
  setTasks(tasks: Task[]): void;
  setGoogleTaskListId(id?: string): void;
  toggleHiddenGoogleTaskList(id: string): void;

  // atalhos
  addShortcut(s: Omit<Shortcut, 'id'>): void;
  updateShortcut(id: string, patch: Partial<Shortcut>): void;
  removeShortcut(id: string): void;
  moveShortcut(from: number, to: number): void;
  openShortcut(s: Shortcut, forceExternal?: boolean): Promise<void>;
  undoLog(id: string): void;
  logQuestions(e: { subjectId: string; topicId?: string; right: number; total: number; source?: string }): void;

  // pdfs
  pdfOpen: string | null;
  pdfSplit: string | null;
  addPdfs(list: { path: string; name: string }[]): string[];
  openPdf(id: string | null): void;
  openPdfSplit(id: string | null): void;
  closePdfSplit(): void;
  closePdfTab(id: string): void;
  openPdfPath(path: string, name?: string): void;
  updatePdf(id: string, p: Partial<PdfDoc>): void;
  removePdf(id: string): void;
  setEditalPdf(id?: string): void;

  // ajustes
  updateSettings(p: Partial<Settings>): void;


  // timer
  setMode(m: TimerMode): void;
  start(): void;
  pause(): void;
  reset(): void;
  skip(): void;
  setTimerSubject(id?: string): void;
  tick(): void;

  // som
  playStation(st: Station): void;
  stopStation(): void;
  setRadioVolume(v: number): void;
  setAmbient(id: AmbientId, v: number): void;
  addStation(s: Omit<Station, 'id' | 'custom'>): void;
  removeStation(id: string): void;
}

const durationOf = (s: Settings, m: TimerMode) => (m === 'focus' ? s.focus : m === 'short' ? s.short : s.long) * 60000;

let saveTimer: any = null;
function persist(data: Data) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => bridge.save(data), 350);
}
// Ao fechar: registra o foco em andamento e grava tudo de forma síncrona
window.addEventListener('beforeunload', () => {
  clearTimeout(saveTimer);
  const st = useStore.getState();
  if (st.timer.mode === 'focus' && st.timer.startedAt) st.reset();
  clearTimeout(saveTimer);
  bridge.saveSync(useStore.getState().data);
});

const loadSound = (): Sound => {
  try {
    const s = JSON.parse(localStorage.getItem('vertice-sound') || '{}');
    return { stationId: null, status: 'idle', radioVolume: s.radioVolume ?? 0.6, ambient: {} };
  } catch { return { stationId: null, status: 'idle', radioVolume: 0.6, ambient: {} }; }
};

export const useStore = create<State>((set, get) => {
  const mut = (fn: (d: Data) => Data) => {
    const data = fn(get().data);
    set({ data });
    persist(data);
  };
  const mapSubject = (id: string, fn: (s: Subject) => Subject) =>
    mut((d) => ({ ...d, subjects: d.subjects.map((s) => (s.id === id ? fn(s) : s)) }));

  // Converte o tempo de foco decorrido em sessão registrada
  const commitFocus = () => {
    const { timer } = get();
    if (timer.mode !== 'focus' || !timer.startedAt) return;
    const activeRun = timer.running && timer.endsAt ? Math.max(0, timer.remaining - Math.max(0, timer.endsAt - Date.now())) : 0;
    const elapsed = timer.accrued + activeRun;
    const minutes = Math.round(elapsed / 60000);
    if (minutes >= 1) {
      mut((d) => ({ ...d, sessions: [...d.sessions, { id: uid(), subjectId: timer.subjectId, start: timer.startedAt!, minutes }] }));
    }
  };

  audio.onRadioStatus((status) => set((s) => ({ sound: { ...s.sound, status } })));

  return {
    loaded: false,
    data: emptyData(),
    view: 'inicio',
    subjectId: null,
    timer: { mode: 'focus', running: false, endsAt: null, remaining: 25 * 60000, completed: 0, startedAt: null, accrued: 0 },
    sound: loadSound(),
    toast: null,
    now: Date.now(),

    async init() {
      let data: Data | null = await bridge.load();
      const wantsDemo = new URLSearchParams(location.search).has('demo') || import.meta.env.VITE_PREVIEW === '1';
      if (wantsDemo && (!data || !data.subjects?.length)) {
        data = demoData();
        if (import.meta.env.VITE_PREVIEW === '1') data.pdfs = [{ id: 'demo-pdf', path: 'demo:apostila', name: 'Apostila de exemplo', pages: 4, lastPage: 1, addedAt: Date.now(), openedAt: 0 }];
      }
      if (data) {
        data = { ...emptyData(), ...data, settings: { ...defaultSettings, ...(data.settings || {}) } };
        set({ data, loaded: true, subjectId: data.subjects[0]?.id ?? null });
        set((s) => ({ timer: { ...s.timer, remaining: durationOf(data!.settings, 'focus') } }));
      } else set({ loaded: true, data: emptyData() });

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

    go(view) { if (view === 'atalhos') set({ view: 'ajustes', settingsTab: 'atalhos' }); else if (view === 'ajustes') set({ view, settingsTab: 'geral' }); else set({ view }); },
    settingsTab: 'geral',
    setSettingsTab(settingsTab) { set({ settingsTab }); },
    notify(text) {
      const id = Date.now();
      set({ toast: { id, text } });
      setTimeout(() => { if (get().toast?.id === id) set({ toast: null }); }, 3200);
    },
    loadDemo() { const d = { ...demoData(), welcomed: true }; set({ data: d, subjectId: d.subjects[0]?.id ?? null }); persist(d); },
    startEmpty() { mut((d) => ({ ...d, welcomed: true })); },
    replaceData(d) {
      const data = { ...emptyData(), ...d, settings: { ...defaultSettings, ...(d.settings || {}) } };
      set({ data, subjectId: data.subjects[0]?.id ?? null }); persist(data);
    },

    /* edital */
    selectSubject(id) { set({ subjectId: id }); },
    addSubject(name) {
      const id = uid();
      mut((d) => ({ ...d, subjects: [...d.subjects, { id, name, ink: nextInk(d.subjects.map((s) => s.ink)), weight: 1, topics: [] }] }));
      set({ subjectId: id });
      return id;
    },
    updateSubject(id, patch) { mapSubject(id, (s) => ({ ...s, ...patch })); },
    removeSubject(id) {
      mut((d) => ({
        ...d,
        subjects: d.subjects.filter((s) => s.id !== id),
        tasks: d.tasks.map((t) => (t.subjectId === id ? { ...t, subjectId: undefined } : t)),
        pdfs: (d.pdfs || []).map((p) => (p.subjectId === id ? { ...p, subjectId: undefined, topicId: undefined } : p)),
      }));
      set((s) => ({
        subjectId: s.subjectId === id ? (s.data.subjects[0]?.id ?? null) : s.subjectId,
        timer: s.timer.subjectId === id ? { ...s.timer, subjectId: undefined } : s.timer,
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
          if (n.qRight > n.qTotal) n.qTotal = n.qRight;
          return n;
        }),
      }));
    },
    removeTopic(subjectId, topicId) {
      mut((d) => ({
        ...d,
        subjects: d.subjects.map((s) => (s.id === subjectId ? { ...s, topics: s.topics.filter((t) => t.id !== topicId) } : s)),
        pdfs: (d.pdfs || []).map((p) => (p.topicId === topicId ? { ...p, topicId: undefined } : p)),
      }));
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
    setTasks(tasks) { mut((d) => ({ ...d, tasks })); },
    setGoogleTaskListId(googleTaskListId) { mut((d) => ({ ...d, googleTaskListId })); },
    toggleHiddenGoogleTaskList(id) {
      mut((d) => {
        const cur = new Set(d.hiddenGoogleTaskListIds || []);
        if (cur.has(id)) cur.delete(id);
        else cur.add(id);
        return { ...d, hiddenGoogleTaskListIds: [...cur] };
      });
    },

    /* atalhos */
    addShortcut(s) { mut((d) => ({ ...d, shortcuts: [...d.shortcuts, { id: uid(), ...s }] })); },
    updateShortcut(id, patch) { mut((d) => ({ ...d, shortcuts: d.shortcuts.map((s) => (s.id === id ? { ...s, ...patch } : s)) })); },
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
    openPdf(id) {
      if (id) {
        mut((d) => {
          const openPdfIds = [...(d.openPdfIds || [])];
          if (!openPdfIds.includes(id)) openPdfIds.push(id);
          return {
            ...d,
            openPdfIds,
            pdfs: (d.pdfs || []).map((p) => (p.id === id ? { ...p, openedAt: Date.now() } : p)),
          };
        });
      }
      set((s) => ({
        pdfOpen: id,
        pdfSplit: id === null ? null : s.pdfSplit === id ? s.pdfOpen : s.pdfSplit,
        view: 'pdf',
      }));
    },
    openPdfSplit(id) {
      if (!id) {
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
      if (!get().pdfOpen) set({ pdfOpen: id, pdfSplit: null, view: 'pdf' });
      else set({ pdfSplit: id, view: 'pdf' });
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
        }
      } else if (curSplit === id) {
        set({ pdfSplit: null });
      }
    },
    openPdfPath(path, name) {
      const [id] = get().addPdfs([{ path, name: name || path.split(/[\\/]/).pop()!.replace(/\.pdf$/i, '') }]);
      get().openPdf(id);
    },
    updatePdf(id, p) { mut((d) => ({ ...d, pdfs: (d.pdfs || []).map((x) => (x.id === id ? { ...x, ...p } : x)) })); },
    removePdf(id) {
      const list = [...(get().data.openPdfIds || [])];
      const idx = list.indexOf(id);
      const nextList = list.filter((x) => x !== id);
      mut((d) => ({
        ...d,
        pdfs: (d.pdfs || []).filter((x) => x.id !== id),
        openPdfIds: nextList,
        editalPdfId: d.editalPdfId === id ? undefined : d.editalPdfId,
      }));
      if (get().pdfOpen === id) {
        const curSplit = get().pdfSplit;
        if (curSplit && curSplit !== id) set({ pdfOpen: curSplit, pdfSplit: null });
        else set({ pdfOpen: nextList[idx] ?? nextList[idx - 1] ?? null, pdfSplit: null });
      } else if (get().pdfSplit === id) {
        set({ pdfSplit: null });
      }
    },
    setEditalPdf(id) { mut((d) => ({ ...d, editalPdfId: id })); },

    undoLog(id) {
      const l = (get().data.questionLogs || []).find((x) => x.id === id);
      if (!l) return;
      mut((d) => ({
        ...d,
        questionLogs: (d.questionLogs || []).filter((x) => x.id !== id),
        subjects: d.subjects.map((s) => {
          if (s.id !== l.subjectId) return s;
          const topic = l.topicId ? s.topics.find((t) => t.id === l.topicId) : undefined;
          if (topic) return { ...s, topics: s.topics.map((t) => (t.id === l.topicId ? { ...t, qRight: Math.max(0, t.qRight - l.right), qTotal: Math.max(0, t.qTotal - l.total) } : t)) };
          return { ...s, qExtraRight: Math.max(0, (s.qExtraRight || 0) - l.right), qExtraTotal: Math.max(0, (s.qExtraTotal || 0) - l.total) };
        }),
      }));
    },
    logQuestions({ subjectId, topicId, right, total, source }) {
      right = Math.max(0, Math.round(right)); total = Math.max(right, Math.round(total));
      if (!total) return;
      mut((d) => ({
        ...d,
        questionLogs: [...(d.questionLogs || []), { id: uid(), at: Date.now(), subjectId, topicId, right, total, source }],
        subjects: d.subjects.map((s) => {
          if (s.id !== subjectId) return s;
          if (topicId) return { ...s, topics: s.topics.map((t) => (t.id === topicId ? { ...t, qRight: t.qRight + right, qTotal: t.qTotal + total } : t)) };
          return { ...s, qExtraRight: (s.qExtraRight || 0) + right, qExtraTotal: (s.qExtraTotal || 0) + total };
        }),
      }));
    },

    updateSettings(p) {
      mut((d) => ({ ...d, settings: { ...d.settings, ...p } }));
      const { timer, data } = get();
      if (!timer.running && !timer.startedAt) set({ timer: { ...timer, remaining: durationOf(data.settings, timer.mode) } });
    },

    /* timer */
    setMode(mode) {
      commitFocus();
      set((s) => ({ timer: { ...s.timer, mode, running: false, endsAt: null, startedAt: null, accrued: 0, remaining: durationOf(s.data.settings, mode) } }));
    },
    start() {
      const { timer } = get();
      if (timer.running) return;
      const now = Date.now();
      set({ timer: { ...timer, running: true, endsAt: now + timer.remaining, startedAt: timer.startedAt ?? now } });
    },
    pause() {
      const { timer } = get();
      if (!timer.running || !timer.endsAt) return;
      const now = Date.now();
      const rem = Math.max(0, timer.endsAt - now);
      const added = Math.max(0, timer.remaining - rem);
      set({ timer: { ...timer, running: false, endsAt: null, remaining: rem, accrued: timer.accrued + added } });
    },
    reset() {
      commitFocus();
      set((s) => ({ timer: { ...s.timer, running: false, endsAt: null, startedAt: null, accrued: 0, remaining: durationOf(s.data.settings, s.timer.mode) } }));
    },
    skip() {
      const { timer, data } = get();
      commitFocus();
      const completed = timer.mode === 'focus' ? timer.completed + 1 : timer.completed;
      const next: TimerMode = timer.mode === 'focus' ? (completed % data.settings.longEvery === 0 ? 'long' : 'short') : 'focus';
      set({ timer: { ...timer, mode: next, completed: timer.mode === 'long' ? 0 : completed, running: false, endsAt: null, startedAt: null, accrued: 0, remaining: durationOf(data.settings, next) } });
    },
    setTimerSubject(id) { set((s) => ({ timer: { ...s.timer, subjectId: id } })); },
    tick() {
      const { timer, data } = get();
      if (!timer.running || !timer.endsAt) return;
      const now = Date.now();
      const remaining = timer.endsAt - now;
      if (remaining > 0) {
        const added = Math.max(0, timer.remaining - remaining);
        set({ now, timer: { ...timer, remaining, accrued: timer.accrued + added } });
        return;
      }

      // terminou
      const s = data.settings;
      const finalAdded = Math.max(0, timer.remaining);
      set({ timer: { ...timer, remaining: 0, endsAt: null, running: false, accrued: timer.accrued + finalAdded } });
      commitFocus();
      const wasFocus = timer.mode === 'focus';
      const completed = wasFocus ? timer.completed + 1 : timer.mode === 'long' ? 0 : timer.completed;
      const next: TimerMode = wasFocus ? (completed % s.longEvery === 0 ? 'long' : 'short') : 'focus';
      if (s.chime) audio.chime();
      if (s.notifications) bridge.notify(wasFocus ? 'Foco concluído' : 'Pausa encerrada', wasFocus ? `Hora da ${next === 'long' ? 'pausa longa' : 'pausa'}: ${next === 'long' ? s.long : s.short} min.` : `Próximo foco: ${s.focus} min.`);
      const remainingNext = durationOf(s, next);
      set({
        now,
        timer: {
          ...timer, mode: next, completed, accrued: 0,
          running: s.autoStart, endsAt: s.autoStart ? now + remainingNext : null,
          startedAt: s.autoStart ? now : null, remaining: remainingNext,
        },
      });
    },

    /* som */
    playStation(st) {
      audio.playRadio(st.urls, get().sound.radioVolume);
      set((s) => ({ sound: { ...s.sound, stationId: st.id, status: 'loading' } }));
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
  };
});

// Mantém o tempo de foco contado mesmo se o usuário trocar de modo no meio
export const focusElapsedMs = (t: Timer) => {
  if (t.mode !== 'focus' || !t.startedAt) return 0;
  return t.accrued;
};
export { durationOf };
