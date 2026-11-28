import { initializeApp, getApps } from 'firebase/app';
import { getAuth, signInWithPopup, GoogleAuthProvider, onAuthStateChanged, type User } from 'firebase/auth';
import { create } from 'zustand';
import firebaseConfig from '../../firebase-applet-config.json';
import { useStore } from './store';
import type { Task } from './types';
import { uid } from './util';

export const SCOPES = ['https://www.googleapis.com/auth/tasks'];

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);

const provider = new GoogleAuthProvider();
for (const scope of SCOPES) provider.addScope(scope);

let isSigningIn = false;
let cachedAccessToken: string | null = null;
let authInitialized = false;

export interface GoogleTaskList {
  id: string;
  title: string;
}

interface GoogleRawTask {
  id: string;
  title?: string;
  notes?: string;
  status?: 'needsAction' | 'completed';
  due?: string;
  completed?: string;
  updated?: string;
  deleted?: boolean;
  hidden?: boolean;
}

interface GoogleTasksState {
  user: User | null;
  connected: boolean;
  needsAuth: boolean;
  loading: boolean;
  syncing: boolean;
  lists: GoogleTaskList[];
  lastSyncAt: number | null;
  error: string | null;
  signIn(): Promise<boolean>;
  signOut(): Promise<void>;
  fetchLists(): Promise<GoogleTaskList[]>;
  syncNow(quiet?: boolean): Promise<boolean>;
  pushCreate(task: Task): Promise<void>;
  pushUpdate(task: Task): Promise<void>;
  pushDelete(googleId: string): Promise<void>;
}

export const initAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void
) => {
  return onAuthStateChanged(auth, async (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        useGoogleTasks.setState({ user, connected: false, needsAuth: true });
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      useGoogleTasks.setState({ user: null, connected: false, needsAuth: true, lists: [] });
      onAuthFailure?.();
    }
  });
};

export const ensureGoogleAuthInit = () => {
  if (authInitialized) return;
  authInitialized = true;
  initAuth(
    (user) => useGoogleTasks.setState({ user, connected: true, needsAuth: false }),
    () => {}
  );
};

export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    isSigningIn = true;
    const result = await signInWithPopup(auth, provider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Não foi possível obter o token de acesso do Google.');
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const getAccessToken = async (): Promise<string | null> => cachedAccessToken;

export const logout = async () => {
  await auth.signOut();
  cachedAccessToken = null;
};

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = await getAccessToken();
  if (!token) {
    useGoogleTasks.setState({ connected: false, needsAuth: true });
    throw new Error('Conecte sua conta Google para sincronizar.');
  }
  const res = await fetch(`https://tasks.googleapis.com/tasks/v1${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  if (res.status === 401 || res.status === 403) {
    cachedAccessToken = null;
    useGoogleTasks.setState({ connected: false, needsAuth: true });
    throw new Error('Sessão do Google expirada. Conecte novamente.');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Erro no Google Tasks (${res.status})${text ? `: ${text.slice(0, 120)}` : ''}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

function toGoogleBody(task: Task) {
  const st = useStore.getState();
  const subj = task.subjectId ? st.data.subjects.find((s) => s.id === task.subjectId) : undefined;
  const metaParts: string[] = [];
  if (subj) metaParts.push(`Matéria: ${subj.name}`);
  if (task.priority === 2) metaParts.push('Prioridade: Urgente');
  else if (task.priority === 1) metaParts.push('Prioridade: Alta');
  const body: Record<string, any> = {
    title: task.title,
    status: task.done ? 'completed' : 'needsAction',
    notes: metaParts.join(' • '),
  };
  if (task.due) body.due = `${task.due}T00:00:00.000Z`;
  else body.due = null;
  if (task.done) body.completed = new Date(task.doneAt || Date.now()).toISOString();
  else body.completed = null;
  return body;
}

function parseMetaFromNotes(notes?: string): { subjectId?: string; priority?: 0 | 1 | 2 } {
  if (!notes) return {};
  const st = useStore.getState();
  let subjectId: string | undefined;
  let priority: 0 | 1 | 2 | undefined;
  const subjMatch = notes.match(/Matéria:\s*([^•\n]+)/i);
  if (subjMatch) {
    const name = subjMatch[1].trim().toLowerCase();
    const found = st.data.subjects.find((s) => s.name.trim().toLowerCase() === name);
    if (found) subjectId = found.id;
  }
  if (/Prioridade:\s*Urgente/i.test(notes)) priority = 2;
  else if (/Prioridade:\s*Alta/i.test(notes)) priority = 1;
  return { subjectId, priority };
}

function activeListId(): string {
  return useStore.getState().data.googleTaskListId || '@default';
}

export const useGoogleTasks = create<GoogleTasksState>((set, get) => ({
  user: null,
  connected: false,
  needsAuth: true,
  loading: false,
  syncing: false,
  lists: [],
  lastSyncAt: null,
  error: null,

  async signIn() {
    set({ loading: true, error: null });
    try {
      const r = await googleSignIn();
      if (!r) {
        set({ loading: false });
        return false;
      }
      set({ user: r.user, connected: true, needsAuth: false, loading: false });
      await get().fetchLists();
      await get().syncNow(true);
      return true;
    } catch (e: any) {
      const msg = e?.code === 'auth/popup-closed-by-user' ? null : String(e?.message || e);
      set({ loading: false, error: msg });
      if (msg) useStore.getState().notify(msg);
      return false;
    }
  },

  async signOut() {
    await logout();
    set({ user: null, connected: false, needsAuth: true, lists: [], lastSyncAt: null, error: null });
    useStore.getState().notify('Conta do Google Tasks desconectada.');
  },

  async fetchLists() {
    try {
      const res = await apiFetch<{ items?: GoogleTaskList[] }>('/users/@me/lists?maxResults=100');
      const lists = (res.items || []).map((l) => ({ id: l.id, title: l.title }));
      set({ lists });
      const st = useStore.getState();
      const hidden = st.data.hiddenGoogleTaskListIds || [];
      const visible = lists.filter((l) => !hidden.includes(l.id));
      const pool = visible.length ? visible : lists;
      const curId = st.data.googleTaskListId;
      if (pool.length && (!curId || !pool.some((l) => l.id === curId))) {
        st.setGoogleTaskListId(pool[0].id);
      }
      return lists;
    } catch (e: any) {
      set({ error: String(e?.message || e) });
      return [];
    }
  },

  async syncNow(quiet) {
    if (!cachedAccessToken) {
      set({ connected: false, needsAuth: true });
      return false;
    }
    set({ syncing: true, error: null });
    try {
      if (!get().lists.length) await get().fetchLists();
      const listId = encodeURIComponent(activeListId());
      const res = await apiFetch<{ items?: GoogleRawTask[] }>(
        `/lists/${listId}/tasks?showCompleted=true&showHidden=true&maxResults=100`
      );
      const remoteItems = (res.items || []).filter((i) => !i.deleted && (i.title?.trim() || i.id));
      const st = useStore.getState();
      const localTasks = [...st.data.tasks];
      const byGoogleId = new Map<string, Task>();
      for (const t of localTasks) {
        if (t.googleId) byGoogleId.set(t.googleId, t);
      }

      const seenGoogleIds = new Set<string>();
      const nextTasks: Task[] = [];

      // 1. Process remote tasks
      for (const r of remoteItems) {
        if (!r.id) continue;
        seenGoogleIds.add(r.id);
        const rTitle = (r.title || '').trim();
        if (!rTitle) continue;
        const rDone = r.status === 'completed';
        const rDue = r.due ? r.due.slice(0, 10) : undefined;
        const rUpdated = r.updated ? new Date(r.updated).getTime() : Date.now();
        const rDoneAt = r.completed ? new Date(r.completed).getTime() : rDone ? rUpdated : undefined;
        const meta = parseMetaFromNotes(r.notes);

        const existing =
          byGoogleId.get(r.id) ||
          localTasks.find((t) => !t.googleId && t.title.trim().toLowerCase() === rTitle.toLowerCase());

        if (existing) {
          byGoogleId.set(r.id, existing);
          nextTasks.push({
            ...existing,
            title: rTitle,
            done: rDone,
            due: rDue,
            doneAt: rDone ? existing.doneAt || rDoneAt || Date.now() : undefined,
            subjectId: existing.subjectId ?? meta.subjectId,
            priority: existing.priority || meta.priority || 0,
            googleId: r.id,
            googleUpdatedAt: rUpdated,
          });
        } else {
          nextTasks.push({
            id: uid(),
            title: rTitle,
            done: rDone,
            due: rDue,
            subjectId: meta.subjectId,
            priority: meta.priority || 0,
            createdAt: rUpdated,
            doneAt: rDoneAt,
            googleId: r.id,
            googleUpdatedAt: rUpdated,
          });
        }
      }

      // 2. Upload local tasks that have no googleId yet
      for (const local of localTasks) {
        if (local.googleId) {
          // If it already had a googleId and still exists remotely, it's already in nextTasks.
          // If it was deleted on Google Tasks, omit it so deletions sync too.
          continue;
        }
        if (nextTasks.some((n) => n.id === local.id)) continue;
        try {
          const created = await apiFetch<GoogleRawTask>(`/lists/${listId}/tasks`, {
            method: 'POST',
            body: JSON.stringify(toGoogleBody(local)),
          });
          nextTasks.push({
            ...local,
            googleId: created.id,
            googleUpdatedAt: created.updated ? new Date(created.updated).getTime() : Date.now(),
          });
        } catch {
          nextTasks.push(local);
        }
      }

      useStore.getState().setTasks(nextTasks);
      set({ syncing: false, lastSyncAt: Date.now() });
      if (!quiet) useStore.getState().notify('Tarefas sincronizadas com o Google Tasks.');
      return true;
    } catch (e: any) {
      const msg = String(e?.message || e);
      set({ syncing: false, error: msg });
      if (!quiet) useStore.getState().notify(msg);
      return false;
    }
  },

  async pushCreate(task) {
    if (!cachedAccessToken) return;
    try {
      const listId = encodeURIComponent(activeListId());
      const created = await apiFetch<GoogleRawTask>(`/lists/${listId}/tasks`, {
        method: 'POST',
        body: JSON.stringify(toGoogleBody(task)),
      });
      if (created?.id) {
        useStore.getState().updateTask(task.id, {
          googleId: created.id,
          googleUpdatedAt: created.updated ? new Date(created.updated).getTime() : Date.now(),
        });
      }
    } catch (e: any) {
      useStore.getState().notify(String(e?.message || e));
    }
  },

  async pushUpdate(task) {
    if (!cachedAccessToken) return;
    try {
      const listId = encodeURIComponent(activeListId());
      if (!task.googleId) {
        await get().pushCreate(task);
        return;
      }
      const updated = await apiFetch<GoogleRawTask>(
        `/lists/${listId}/tasks/${encodeURIComponent(task.googleId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(toGoogleBody(task)),
        }
      );
      if (updated?.updated) {
        useStore.getState().updateTask(task.id, {
          googleUpdatedAt: new Date(updated.updated).getTime(),
        });
      }
    } catch (e: any) {
      useStore.getState().notify(String(e?.message || e));
    }
  },

  async pushDelete(googleId) {
    if (!cachedAccessToken || !googleId) return;
    try {
      const listId = encodeURIComponent(activeListId());
      await apiFetch<void>(`/lists/${listId}/tasks/${encodeURIComponent(googleId)}`, {
        method: 'DELETE',
      });
    } catch (e: any) {
      useStore.getState().notify(String(e?.message || e));
    }
  },
}));
