import { Component, Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { BookOpen, BookOpenCheck, CheckSquare, Layers, Library as LibraryIcon, ListChecks, Moon, MoreHorizontal, Music, PanelLeftClose, PanelLeftOpen, Pause, PenTool, Play, Search, Settings2, SkipBack, SkipForward, Sun, Home, Globe, Newspaper, Volume1, Volume2, VolumeX } from 'lucide-react';
import { useNews, unseenCount } from './lib/news';
import { useWeb } from './lib/web';
import { ANKI_SUBJECT_ID, timerTotalElapsed, useStore } from './lib/store';
import { IDLE_PROMPT_SECONDS } from './lib/timer';
import {
  collectPdfEntriesForBackup,
  executeBackupRestore,
  formatBackupDateBr,
  isWeeklyBackupDue,
} from './lib/backup';
import { defaultSettings, emptyData } from './lib/demo';
import { bridge } from './lib/bridge';
import { getVisibleStations } from './lib/audio';
import { fmtMinutes, fmtStopwatch, inkHex } from './lib/util';
import { buildReviewQueue } from './lib/fsrs';
import { countDueQuestions } from './lib/questionReview';
import {
  resolveEssaySubjectId,
  resolvePdfStudyContext,
  resolveSummaryStudyContext,
  resolveValidSubjectId,
} from './lib/studyDetect';
import type { View } from './lib/types';
import { openAiWidget, startSnipToAi } from './lib/aiWidget';
import { openFlashcardModal } from './lib/flashcardDraft';
import { startScreenSnip } from './lib/snip';
import {
  getBindingLabel,
  getWebForwardKeybindings,
  matchesKeybinding,
  type KeyEventLike,
} from './lib/keybindings';
import { Logo, Modal, Range, Select } from './components/ui';
import PlaylistHost from './components/PlaylistHost';
import BrowserAiWidget from './components/BrowserAiWidget';
import CommandPalette from './components/CommandPalette';
import { FlashcardDraftHost } from './components/FlashcardModal';
import { FlashcardSearchDrawerHost } from './components/FlashcardSearchDrawer';
import { NativeContextMenuHost } from './components/NativeContextMenuHost';
import { SessionModal } from './components/SessionModal';
import { SnipOverlayHost } from './components/SnipOverlay';
import { setFcSidebarCollapsed } from './lib/fcDrawerLayout';
import { detectSidebarAutoMode, resolveEffectiveSidebarCollapsed } from './lib/sidebarAuto';
import { hasOpenBlockingOverlay, isTextInputTarget, shouldBlockFocusSpace } from './lib/uiGuards';
import { ask, useConfirm } from './lib/confirm';
import { useUpdate } from './lib/update';
import { useIsMobile } from './lib/useIsMobile';
import { closeFlashcardModal, useFlashcardDraft } from './lib/flashcardDraft';
import { PwaOfflinePill, PwaUpdateBanner } from './components/PwaBanners';
import Dashboard from './views/Dashboard';
import Tasks from './views/Tasks';
import More from './views/More';

const Pdfs = lazy(() => import('./views/Pdfs'));
const Highlights = lazy(() => import('./views/Highlights'));
const Questions = lazy(() => import('./views/Questions'));
const Library = lazy(() => import('./views/Library'));
const Essays = lazy(() => import('./views/Essays'));
const News = lazy(() => import('./views/News'));
const Flashcards = lazy(() => import('./views/Flashcards'));
const Browser = lazy(() => import('./views/Browser'));
const Edital = lazy(() => import('./views/Edital'));
const Focus = lazy(() => import('./views/Focus'));
const SettingsView = lazy(() => import('./views/Settings'));
const Welcome = lazy(() => import('./views/Welcome'));

const NAV_STUDY: { id: View; label: string; icon: any; kbId: string }[] = [
  { id: 'inicio', label: 'Início', icon: Home, kbId: 'nav:inicio' },
  { id: 'edital', label: 'Matérias', icon: BookOpenCheck, kbId: 'nav:edital' },
  { id: 'flashcards', label: 'Flashcards', icon: Layers, kbId: 'nav:flashcards' },
  { id: 'questoes', label: 'Questões', icon: ListChecks, kbId: 'nav:lib-questoes' },
  { id: 'biblioteca', label: 'Biblioteca', icon: LibraryIcon, kbId: 'nav:lib-pdfs' },
];

const NAV_TOOLS: { id: View; label: string; icon: any; kbId: string }[] = [
  { id: 'redacoes', label: 'Redações', icon: PenTool, kbId: 'nav:redacoes' },
  { id: 'web', label: 'Navegador', icon: Globe, kbId: 'nav:web' },
  { id: 'noticias', label: 'Notícias', icon: Newspaper, kbId: 'nav:noticias' },
];

export default function App() {
  const loaded = useStore((s) => s.loaded);
  const dataRecovery = useStore((s) => s.dataRecovery);
  const view = useStore((s) => s.view);
  const subjectId = useStore((s) => s.subjectId);
  const topicId = useStore((s) => s.topicId);
  const courseTab = useStore((s) => s.courseTab);
  const libraryTab = useStore((s) => s.libraryTab);
  const topicTab = useStore((s) => s.topicTab);
  const materialsTab = useStore((s) => s.materialsTab);
  const pdfOpen = useStore((s) => s.pdfOpen);
  const summaryOpen = useStore((s) => s.summaryOpen);
  const webPdfId = useStore((s) => s.webPdfId);
  const webSummaryId = useStore((s) => s.webSummaryId);
  const flashcardReviewActive = useStore((s) => s.flashcardReviewActive);
  const theme = useStore((s) => s.data.settings.theme) || 'dark';
  const timer = useStore((s) => s.timer);
  const now = useStore((s) => s.now);
  const settings = useStore((s) => s.data.settings);
  const subjects = useStore((s) => s.data.subjects);
  const pdfs = useStore((s) => s.data.pdfs) || [];
  const summaries = useStore((s) => s.data.summaries) || [];
  const questions = useStore((s) => s.data.questions) || [];
  const activeWebTab = useWeb((s) => s.tabs.find((t) => t.id === s.active && !t.closing) ?? null);
  const isNew = useStore((s) => !s.dataRecovery && !s.data.welcomed && s.data.subjects.length === 0 && s.data.tasks.length === 0);
  const sidebarCollapsed = useStore((s) => s.sidebarCollapsed);
  const sidebarAutoOverride = useStore((s) => s.sidebarAutoOverride);
  const manualSessionOpen = useStore((s) => s.manualSessionOpen);
  const lastTimerSyncRef = useRef('');
  const lastMuteVolRef = useRef(0.6);
  const [idlePrompt, setIdlePrompt] = useState<{ idleStartedAt: number; returnedAt: number | null } | null>(null);
  const idlePromptRef = useRef<{ idleStartedAt: number; returnedAt: number | null } | null>(null);
  const lastIdleResolvedAtRef = useRef(0);
  const [bgTimerPrompt, setBgTimerPrompt] = useState<{ awayMs: number } | null>(null);
  const hiddenTimerAtRef = useRef<number | null>(null);
  const [recoveryModalDismissed, setRecoveryModalDismissed] = useState(false);
  const autoBackupRunningRef = useRef(false);
  const isMobile = useIsMobile();

  useEffect(() => {
    idlePromptRef.current = idlePrompt;
  }, [idlePrompt]);

  useEffect(() => {
    setRecoveryModalDismissed(false);
  }, [dataRecovery?.status]);

  const autoSidebarMode = useMemo(
    () =>
      detectSidebarAutoMode({
        view,
        materialsTab,
        pdfOpen,
        summaryOpen,
        pdfs,
        summaries,
        courseTab,
        libraryTab,
        subjectId,
        topicId,
        topicTab,
        questions,
        flashcardReviewActive,
        webPdfId,
        webSummaryId,
        activeWebTab,
      }),
    [
      view,
      materialsTab,
      pdfOpen,
      summaryOpen,
      pdfs,
      summaries,
      courseTab,
      libraryTab,
      subjectId,
      topicId,
      topicTab,
      questions,
      flashcardReviewActive,
      webPdfId,
      webSummaryId,
      activeWebTab,
    ],
  );

  const effectiveSidebarCollapsed = resolveEffectiveSidebarCollapsed({
    sidebarCollapsed,
    sidebarAutoMode: autoSidebarMode,
    sidebarAutoOverride,
  });

  useLayoutEffect(() => {
    useStore.getState().setSidebarAutoMode(autoSidebarMode);
  }, [autoSidebarMode]);

  useEffect(() => {
    const root = document.documentElement;
    if (root.dataset.theme !== theme) {
      root.dataset.theme = theme;
    }
    bridge.setTheme?.(theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'light' ? '#f7f5f1' : '#000000');
    }
  }, [theme]);

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('mobile-web', isMobile);
    return () => {
      root.classList.remove('mobile-web');
    };
  }, [isMobile]);

  // No modo web: detecta tela apagada ou app em segundo plano com o cronômetro ligado
  useEffect(() => {
    if (bridge.native || typeof document === 'undefined') return;
    const onVisibility = () => {
      const st = useStore.getState();
      if (document.hidden) {
        if (st.timer.running) {
          const at = Date.now();
          hiddenTimerAtRef.current = at;
          st.pauseAt(at);
        } else {
          hiddenTimerAtRef.current = null;
        }
        return;
      }
      const hiddenAt = hiddenTimerAtRef.current;
      hiddenTimerAtRef.current = null;
      if (hiddenAt == null) return;
      const awayMs = Math.max(0, Date.now() - hiddenAt);
      if (awayMs < 60_000) {
        st.addBackgroundTime(awayMs, true);
      } else {
        setBgTimerPrompt({ awayMs });
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  // No modo web mobile: botão voltar do aparelho volta uma tela e fecha janelas sem sair do app
  useEffect(() => {
    if (!isMobile || typeof window === 'undefined') return;
    const ensureGuard = () => {
      try {
        if (!window.history.state?.__verticeGuard) {
          window.history.pushState({ __verticeGuard: true, ts: Date.now() }, '');
        }
      } catch {}
    };
    ensureGuard();

    const onPopState = () => {
      const st = useStore.getState();
      let handled = false;

      // 1. Fecha diálogos/modais abertos (confirm, busca, sessão manual, editor de flashcard, tarefas, overlays)
      if (useConfirm.getState().ask) {
        const cur = useConfirm.getState().ask;
        useConfirm.setState({ ask: null });
        cur?.resolve(false);
        handled = true;
      } else if (useFlashcardDraft.getState().draft) {
        closeFlashcardModal();
        handled = true;
      } else if (st.commandOpen) {
        st.toggleCommand(false);
        handled = true;
      } else if (st.manualSessionOpen) {
        st.setManualSessionOpen(false);
        handled = true;
      } else if (st.tasksOpen) {
        st.toggleTasks(false);
        handled = true;
      } else {
        const openOverlayClose = document.querySelector<HTMLElement>(
          '.overlay:not(.closing) [aria-label="Fechar"], .overlay:not(.closing) .m-sheet-close',
        );
        if (openOverlayClose) {
          openOverlayClose.click();
          handled = true;
        }
      }

      // 2. Navegação interna de telas
      if (!handled) {
        if (st.flashcardReviewActive) {
          window.dispatchEvent(new CustomEvent('vertice:mobile-back'));
          handled = true;
        } else if (st.summaryOpen && (st.view === 'pdf' || st.view === 'biblioteca')) {
          if (st.returnTopic) st.returnToTopic();
          else st.openSummary(null);
          handled = true;
        } else if (st.view === 'edital' && st.topicId) {
          st.closeTopic();
          handled = true;
        } else if (st.view === 'edital' && st.mobileSubjectOpen) {
          st.setMobileSubjectOpen(false);
          handled = true;
        } else if (
          st.view === 'biblioteca'
          || st.view === 'foco'
          || st.view === 'redacoes'
          || st.view === 'ajustes'
          || st.view === 'pdf'
          || st.view === 'marcacoes'
        ) {
          st.go('mais');
          handled = true;
        } else if (st.view !== 'inicio') {
          st.go('inicio');
          handled = true;
        }
      }

      if (handled) {
        try {
          window.history.pushState({ __verticeGuard: true, ts: Date.now() }, '');
        } catch {}
      }
    };

    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [isMobile]);

  useLayoutEffect(() => {
    document.documentElement.classList.toggle('side-collapsed', effectiveSidebarCollapsed);
    setFcSidebarCollapsed(effectiveSidebarCollapsed);
    return () => {
      document.documentElement.classList.remove('side-collapsed');
      setFcSidebarCollapsed(false);
    };
  }, [effectiveSidebarCollapsed]);

  useEffect(() => {
    useStore.getState().init();
    const offDownload = bridge.onDownload((d) => {
      const s = useStore.getState();
      if (!d.ok) { s.notify(`O download de ${d.name} não terminou.`); return; }
      if (d.pdf) { s.openPdfPath(d.path, d.name.replace(/\.pdf$/i, '')); s.notify(`${d.name} salvo em Downloads e aberto no leitor.`); }
      else s.notify(`${d.name} salvo em Downloads.`);
    });
    // mantém a lista de notícias em dia para mostrar quantas são novas
    const news = () => useNews.getState().fetchRegion(useNews.getState().region, false, true);
    const first = setTimeout(news, 4000);
    const nid = setInterval(news, 30 * 60000);
    return () => { offDownload?.(); clearTimeout(first); clearInterval(nid); };
  }, []);
  useEffect(() => {
    const id = setInterval(() => useStore.getState().tick(), 250);
    const offAction = bridge.onTimerAction?.((action) => {
      if (action === 'pause') useStore.getState().pause();
    });
    const offPower = bridge.onPowerPause?.(({ reason, at }) => {
      useStore.getState().pauseAt(at, reason);
      if (idlePromptRef.current && idlePromptRef.current.returnedAt === null) {
        setIdlePrompt((cur) => (cur && cur.returnedAt === null ? { ...cur, returnedAt: at } : cur));
      }
    });
    return () => {
      clearInterval(id);
      offAction?.();
      offPower?.();
    };
  }, []);

  // Verifica inatividade do computador (15 min) enquanto o cronômetro está rodando
  useEffect(() => {
    if (!loaded || !bridge.getSystemIdleTime) return;
    let cancelled = false;
    const checkIdle = async () => {
      const st = useStore.getState();
      const curPrompt = idlePromptRef.current;
      const nowMs = Date.now();
      let idleSec = 0;
      try {
        idleSec = Number(await bridge.getSystemIdleTime!()) || 0;
      } catch {
        return;
      }
      if (cancelled) return;

      if (curPrompt) {
        if (!st.timer.running && timerTotalElapsed(st.timer, nowMs) === 0) {
          setIdlePrompt(null);
          return;
        }
        if (curPrompt.returnedAt === null && idleSec < 5) {
          setIdlePrompt((cur) => (cur && cur.returnedAt === null ? { ...cur, returnedAt: nowMs } : cur));
        }
        return;
      }

      if (!st.timer.running) return;
      if (idleSec < IDLE_PROMPT_SECONDS) return;

      const minStart = st.timer.runStartedAt ?? st.timer.startedAt ?? nowMs;
      const idleStartedAt = Math.max(minStart, nowMs - idleSec * 1000);
      const effectiveIdleMs = nowMs - idleStartedAt;
      if (effectiveIdleMs < IDLE_PROMPT_SECONDS * 1000) return;
      if (idleStartedAt <= lastIdleResolvedAtRef.current) return;

      setIdlePrompt({ idleStartedAt, returnedAt: null });
    };

    const id = setInterval(() => { void checkIdle(); }, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [loaded]);

  // Backup automático semanal (apenas no app instalado e sem bloqueio de recuperação)
  useEffect(() => {
    if (!loaded || dataRecovery || !bridge.native) return;
    if (!settings.autoBackupEnabled || !settings.autoBackupDir) return;

    const runIfDue = async () => {
      if (autoBackupRunningRef.current) return;
      const st = useStore.getState();
      if (!st.loaded || st.writeLocked || st.dataRecovery) return;
      if (!isWeeklyBackupDue(st.data.settings, Date.now())) return;
      autoBackupRunningRef.current = true;
      try {
        const res = await bridge.writeAutoBackup({
          dir: st.data.settings.autoBackupDir!,
          json: JSON.stringify(st.data, null, 2),
          pdfs: collectPdfEntriesForBackup(st.data),
          maxKeep: 8,
        });
        if (res.ok) {
          useStore.getState().updateSettings({ autoBackupLastAt: Date.now() });
          if (res.skipped && res.skipped.length > 0) {
            useStore.getState().notify(`Backup semanal salvo, mas ${res.skipped.length} item(ns) ficaram de fora.`);
          }
        } else {
          useStore.getState().notify(`Não foi possível fazer o backup semanal: ${res.error || 'erro desconhecido.'}`);
        }
      } catch (err: any) {
        useStore.getState().notify(`Não foi possível fazer o backup semanal: ${String(err?.message || err || 'erro desconhecido.')}`);
      } finally {
        autoBackupRunningRef.current = false;
      }
    };

    const initial = setTimeout(() => { void runIfDue(); }, 6000);
    const interval = setInterval(() => { void runIfDue(); }, 6 * 60 * 60 * 1000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [loaded, dataRecovery, settings.autoBackupEnabled, settings.autoBackupDir, settings.autoBackupLastAt]);

  // Reconhecimento automático da matéria em estudo (mantém a última matéria em telas neutras)
  useEffect(() => {
    if (!loaded) return;
    let detected: string | undefined;

    if (view === 'edital') {
      if (topicId && subjectId) {
        detected = resolveValidSubjectId(subjectId, subjects);
      }
    } else if (view === 'pdf') {
      if (materialsTab === 'resumos' && summaryOpen) {
        const sum = summaries.find((s) => s.id === summaryOpen);
        detected = resolveSummaryStudyContext(sum, subjects).subjectId;
      } else if (materialsTab === 'arquivos' && pdfOpen) {
        const doc = pdfs.find((p) => p.id === pdfOpen);
        detected = resolvePdfStudyContext(doc, subjects).subjectId;
      }
    } else if (view === 'redacoes') {
      detected = resolveEssaySubjectId(subjects);
    }

    if (detected) {
      useStore.getState().reportStudySubject(detected);
    }
  }, [loaded, view, subjectId, topicId, materialsTab, pdfOpen, summaryOpen, pdfs, summaries, subjects]);

  useEffect(() => {
    const elapsed = timerTotalElapsed(timer, now);
    const clock = fmtStopwatch(elapsed);
    const subjectName = timer.subjectId === ANKI_SUBJECT_ID
      ? 'Anki'
      : subjects.find((s) => s.id === timer.subjectId)?.name;
    const label = subjectName || 'Cronômetro';
    const enabled = settings.floatingTimer !== false;
    const key = `${timer.running}|${enabled}|${clock}|${label}|${theme}`;
    if (key === lastTimerSyncRef.current) return;
    lastTimerSyncRef.current = key;
    bridge.timerSync?.({
      running: timer.running,
      enabled,
      clock,
      progress: 0,
      mode: 'focus',
      label,
      theme,
      lastMinute: false,
    });
  }, [timer, now, settings.floatingTimer, subjects, theme]);

  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); };
    const drop = async (e: DragEvent) => {
      const files = [...(e.dataTransfer?.files || [])];
      if (!files.length) return;
      e.preventDefault();
      const list: { path: string; name: string }[] = [];
      for (const f of files) { const p = await bridge.pdfFromDrop(f); if (p) list.push({ path: p, name: f.name.replace(/\.pdf$/i, '') }); }
      if (!list.length) { useStore.getState().notify('Só arquivos PDF podem ser abertos aqui.'); return; }
      const s = useStore.getState();
      const ids = s.addPdfs(list);
      if (ids.length === 1) s.openPdf(ids[0]); else { s.openLibrary('arquivos'); s.notify(`${ids.length} PDFs adicionados.`); }
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', drop); };
  }, []);

  useEffect(() => {
    bridge.syncWebKeybindings?.(getWebForwardKeybindings(settings.keybindings));
  }, [settings.keybindings]);

  useEffect(() => {
    const dispatchShortcut = (
      e: KeyEventLike,
      target: HTMLElement | null,
      isDomEvent: boolean,
      prevent?: () => void,
    ) => {
      if (document.querySelector('.kb-row.recording, .kb-capture-pad.recording')) return;
      if (document.querySelector('.overlay:not(.closing):not(.cmd-overlay), .snip-overlay')) return;

      const st = useStore.getState();
      const kb = st.data.settings.keybindings;
      const hasMod = Boolean(e.ctrlKey ?? e.ctrl ?? e.metaKey ?? e.meta ?? e.altKey ?? e.alt);
      const isFn = /^F([1-9]|1[0-2])$/i.test(e.key || '');
      const typing = target ? isTextInputTarget(target) : false;
      const plainBlocked = isDomEvent && !hasMod && !isFn && typing;

      if (!plainBlocked && matchesKeybinding('global:search', e, kb)) {
        prevent?.();
        st.toggleCommand();
        return;
      }

      if (hasOpenBlockingOverlay()) return;

      if (!plainBlocked && matchesKeybinding('global:sidebar', e, kb)) {
        const hasCustomSidebar = Boolean(kb && Object.prototype.hasOwnProperty.call(kb, 'global:sidebar'));
        const isImplicitCtrlB = !hasCustomSidebar && (e.key || '').toLowerCase() === 'b';
        if (!(isImplicitCtrlB && typing)) {
          prevent?.();
          st.toggleSidebar();
          return;
        }
      }

      if (plainBlocked) return;

      if (matchesKeybinding('nav:inicio', e, kb)) { prevent?.(); st.go('inicio'); return; }
      if (matchesKeybinding('nav:edital', e, kb)) {
        prevent?.();
        if (st.view === 'edital' && st.topicId) {
          st.closeTopic();
        } else {
          st.setCourseTab('materias');
          st.go('edital');
        }
        return;
      }
      if (matchesKeybinding('nav:flashcards', e, kb)) { prevent?.(); st.go('flashcards'); return; }
      if (matchesKeybinding('nav:redacoes', e, kb)) { prevent?.(); st.go('redacoes'); return; }
      if (matchesKeybinding('nav:web', e, kb)) { prevent?.(); st.go('web'); return; }
      if (matchesKeybinding('nav:tarefas', e, kb)) { prevent?.(); st.go('tarefas'); return; }
      if (matchesKeybinding('nav:noticias', e, kb)) { prevent?.(); st.go('noticias'); return; }
      if (matchesKeybinding('nav:ajustes', e, kb)) { prevent?.(); st.go('ajustes'); return; }
      if (matchesKeybinding('nav:foco', e, kb)) { prevent?.(); st.go('foco'); return; }
      if (matchesKeybinding('nav:lib-pdfs', e, kb)) { prevent?.(); st.openLibrary('arquivos'); return; }
      if (matchesKeybinding('nav:lib-resumos', e, kb)) { prevent?.(); st.openLibrary('resumos'); return; }
      if (matchesKeybinding('nav:lib-questoes', e, kb)) { prevent?.(); st.openLibrary('questoes'); return; }
      if (matchesKeybinding('nav:lib-marcacoes', e, kb)) { prevent?.(); st.openLibrary('marcacoes'); return; }
      if (matchesKeybinding('nav:lib-lixeira', e, kb)) { prevent?.(); st.openLibrary('lixeira'); return; }
      if (matchesKeybinding('nav:ajustes-atalhos', e, kb)) { prevent?.(); st.openShortcuts(); return; }

      if (st.view === 'foco' && matchesKeybinding('foco:toggle', e, kb)) {
        const allowPlayBtn = Boolean(target?.closest?.('[data-focus-play]'));
        if (isDomEvent && !hasMod && !isFn && shouldBlockFocusSpace(target, allowPlayBtn)) return;
        prevent?.();
        target?.blur?.();
        st.timer.running ? st.pause() : st.start();
        return;
      }

      if (matchesKeybinding('timer:toggle-global', e, kb)) {
        prevent?.();
        st.timer.running ? st.pause() : st.start();
        return;
      }
      if (matchesKeybinding('timer:commit-global', e, kb)) {
        const elapsedNow = timerTotalElapsed(st.timer, st.now);
        const hasProgress = st.timer.running || st.timer.startedAt !== null || elapsedNow > 0 || (st.timer.sessionIds?.length ?? 0) > 0;
        if (hasProgress) {
          prevent?.();
          st.commitAndReset();
        }
        return;
      }
      if (matchesKeybinding('action:manual-session', e, kb)) { prevent?.(); st.setManualSessionOpen(true); return; }
      if (matchesKeybinding('action:new-flashcard', e, kb)) { prevent?.(); openFlashcardModal(); return; }
      if (matchesKeybinding('action:search-flashcards', e, kb)) { prevent?.(); st.searchFlashcards(''); return; }
      if (matchesKeybinding('action:ask-ai', e, kb)) { prevent?.(); openAiWidget({ text: '' }); return; }
      if (matchesKeybinding('action:snip-ai', e, kb)) { prevent?.(); startSnipToAi(); return; }
      if (matchesKeybinding('action:snip', e, kb)) { prevent?.(); startScreenSnip({ hint: 'Arraste para recortar o print do flashcard' }); return; }
      if (matchesKeybinding('action:toggle-theme', e, kb)) {
        prevent?.();
        st.updateSettings({ theme: (st.data.settings.theme || 'dark') === 'light' ? 'dark' : 'light' });
        return;
      }

      if (matchesKeybinding('audio:toggle', e, kb)) {
        prevent?.();
        const lastAudio = st.data.lastAudio;
        if (st.sound.stationId) {
          st.toggleStationPlay();
        } else if (st.sound.trackId) {
          st.toggleTrackPlay();
        } else if (lastAudio?.kind === 'station') {
          const found = getVisibleStations(st.data.stations, st.data.hiddenStations).find((x) => x.id === lastAudio.stationId);
          if (found) st.playStation(found);
        } else if (lastAudio?.kind === 'track') {
          const pl = (st.data.playlists || []).find((p) => p.id === lastAudio.playlistId);
          const tr = pl?.tracks.find((t) => t.id === lastAudio.trackId);
          if (pl && tr) st.playTrack(pl.id, tr.id);
        } else {
          const first = getVisibleStations(st.data.stations, st.data.hiddenStations)[0];
          if (first) st.playStation(first);
        }
        return;
      }
      if (matchesKeybinding('audio:mute', e, kb)) {
        prevent?.();
        if (st.sound.radioVolume > 0) {
          lastMuteVolRef.current = st.sound.radioVolume;
          st.setRadioVolume(0);
        } else {
          st.setRadioVolume(lastMuteVolRef.current || 0.6);
        }
        return;
      }
      if (matchesKeybinding('audio:prev', e, kb)) { prevent?.(); st.prevTrack(); return; }
      if (matchesKeybinding('audio:next', e, kb)) { prevent?.(); st.nextTrack(); return; }
    };

    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      dispatchShortcut(e, e.target as HTMLElement | null, true, () => e.preventDefault());
    };
    window.addEventListener('keydown', onKey);
    const offWebKey = bridge.onWebKey?.((payload) => {
      dispatchShortcut(payload, null, false);
    });
    return () => {
      window.removeEventListener('keydown', onKey);
      offWebKey?.();
    };
  }, []);

  if (!loaded) return <div className="app" />;

  const handleImportBackupFromRecovery = async () => {
    const prepared = await bridge.importBackup();
    if (!prepared) return;
    const outcome = await executeBackupRestore(prepared, {
      confirm: () =>
        ask('Restaurar este backup?', {
          text: 'O backup escolhido vai substituir os dados atuais e o arquivo anterior será preservado.',
          action: 'Restaurar backup',
        }),
      applyExtras: async (p) => {
        await bridge.resolveDataRecovery?.('unlock');
        return bridge.applyBackupExtras(p);
      },
      replaceData: async (raw) => {
        const merged = {
          ...emptyData(),
          ...raw,
          settings: { ...defaultSettings, ...((raw as any).settings || {}) },
        };
        await useStore.getState().restoreBackupData(merged, {
          hasBackupLogs: typeof prepared.flashcardLogsRaw === 'string',
        });
      },
      reloadStorage: () => {
        useWeb.getState().reloadFromStorage();
        useNews.getState().reloadFromStorage();
      },
    });
    if (outcome.status === 'invalid') {
      useStore.getState().notify('Esse arquivo não é um backup do Vértice.');
    } else if (outcome.status === 'restored') {
      if (outcome.skipped.length > 0) {
        useStore.getState().notify(`Backup restaurado, mas ${outcome.skipped.length} item(ns) ficaram de fora.`);
      } else {
        useStore.getState().notify('Backup restaurado.');
      }
    }
  };

  if (dataRecovery?.status === 'error') {
    return (
      <div className={`app${bridge.native ? '' : ' web'}`}>
        <div className="drag" />
        <div className="main-wrap">
          <main className="main">
            <div className="page">
              <div className="empty" style={{ paddingTop: 120, maxWidth: 540, margin: '0 auto' }}>
                <h3>Não consegui ler seus dados</h3>
                <p>
                  O arquivo <code>vertice-data.json</code> não pôde ser lido após 3 tentativas e nenhuma cópia automática pôde ser carregada. O arquivo original não foi alterado.
                </p>
                {dataRecovery.error && (
                  <p className="faint" style={{ fontSize: 12 }}>{dataRecovery.error}</p>
                )}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center', marginTop: 12 }}>
                  <button className="btn primary" onClick={() => void useStore.getState().retryDataLoad()}>
                    Tentar de novo
                  </button>
                  <button className="btn" onClick={() => void handleImportBackupFromRecovery()}>
                    Importar backup
                  </button>
                  {bridge.native && (
                    <button className="btn" onClick={() => void bridge.openDataFolder()}>
                      Abrir pasta dos dados
                    </button>
                  )}
                  <button
                    className="btn danger"
                    onClick={async () => {
                      if (
                        await ask('Começar do zero?', {
                          text: 'O arquivo atual será mantido com uma cópia de segurança na pasta de dados e o app abrirá vazio.',
                          action: 'Começar do zero',
                          danger: true,
                        })
                      ) {
                        await useStore.getState().startFreshAfterError();
                      }
                    }}
                  >
                    Começar do zero
                  </button>
                </div>
              </div>
            </div>
          </main>
        </div>
        <ToastHost />
        <ConfirmHost />
      </div>
    );
  }

  if (isNew) {
    return (
      <div className={bridge.native ? '' : 'web'}>
        <div className="drag" />
        <Suspense fallback={null}>
          <Welcome />
        </Suspense>
        <ToastHost />
        <ConfirmHost />
      </div>
    );
  }

  const sidebarHint = getBindingLabel('global:sidebar', settings.keybindings);
  const idleEndAt = idlePrompt ? (idlePrompt.returnedAt ?? now) : 0;
  const idleDurationMs = idlePrompt ? Math.max(0, idleEndAt - idlePrompt.idleStartedAt) : 0;
  const idleDurationMinutes = Math.max(1, Math.round(idleDurationMs / 60000));
  const recoveredDateBr = dataRecovery?.status === 'recovered' ? formatBackupDateBr(dataRecovery.backupDate) : '';

  const handleKeepIdle = () => {
    lastIdleResolvedAtRef.current = Date.now();
    setIdlePrompt(null);
  };
  const handleDeductIdle = () => {
    const cur = idlePromptRef.current;
    if (cur) {
      const endAt = cur.returnedAt ?? Date.now();
      const ms = Math.max(0, endAt - cur.idleStartedAt);
      useStore.getState().deductIdleTime(ms);
      useStore.getState().notify(`${fmtMinutes(Math.max(1, Math.round(ms / 60000)))} descontados do cronômetro.`);
    }
    lastIdleResolvedAtRef.current = Date.now();
    setIdlePrompt(null);
  };

  const mobileSummaryReading = isMobile && Boolean(summaryOpen) && (view === 'pdf' || view === 'biblioteca');
  const hideMobileNav = flashcardReviewActive || mobileSummaryReading;
  const showMobileTimerStrip = isMobile && timer.running && view !== 'foco' && !hideMobileNav;
  const bgMinutes = bgTimerPrompt ? Math.max(1, Math.round(bgTimerPrompt.awayMs / 60000)) : 0;

  return (
    <div
      className={`app${bridge.native ? '' : ' web'}${isMobile ? ' mobile-web' : ''}${effectiveSidebarCollapsed ? ' side-collapsed' : ''}${hideMobileNav ? ' mobile-nav-hidden' : ''}${showMobileTimerStrip ? ' mobile-has-timer' : ''}`}
    >
      <div className="drag" />
      <div className="side-shell" aria-hidden={effectiveSidebarCollapsed || isMobile || undefined}>
        <Sidebar />
      </div>
      <div className="main-wrap">
        <PwaOfflinePill />
        <PwaUpdateBanner />
        {dataRecovery?.status === 'recovered' && recoveryModalDismissed && (
          <div
            role="status"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '8px 16px',
              borderBottom: '1px solid var(--line)',
              background: 'var(--bg-1)',
              fontSize: 12.5,
              flexWrap: 'wrap',
            }}
          >
            <span>
              {dataRecovery.reason === 'missing'
                ? <>Cópia de <b>{recoveredDateBr}</b> aberta (somente leitura — o arquivo principal não foi encontrado).</>
                : <>Cópia de <b>{recoveredDateBr}</b> aberta (somente leitura — o arquivo original não foi alterado).</>}
            </span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {dataRecovery.reason === 'missing' ? (
                <button
                  className="btn ghost"
                  onClick={async () => {
                    if (
                      await ask('Começar do zero?', {
                        text: 'As cópias em backups continuarão na pasta de dados e o app abrirá vazio.',
                        action: 'Começar do zero',
                        danger: true,
                      })
                    ) {
                      await useStore.getState().startFreshAfterError();
                    }
                  }}
                >
                  Começar do zero
                </button>
              ) : (
                <button className="btn ghost" onClick={() => void useStore.getState().retryDataLoad()}>
                  Tentar ler original
                </button>
              )}
              {bridge.native && (
                <button className="btn ghost" onClick={() => void bridge.openDataFolder()}>
                  Abrir pasta
                </button>
              )}
              <button className="btn primary" onClick={() => void useStore.getState().acceptRecoveredData()}>
                Usar esta cópia
              </button>
            </div>
          </div>
        )}
        <Guard key={view}>
        <Suspense fallback={<div className="page" />}>
          {view === 'pdf' && <Pdfs />}
          {view === 'noticias' && <News />}
          {view !== 'web' && view !== 'pdf' && view !== 'noticias' && (
            <main className="main" key={view}>
              {view === 'inicio' && <Dashboard />}
              {view === 'edital' && <Edital />}
              {view === 'flashcards' && <Flashcards />}
              {view === 'biblioteca' && <Library />}
              {view === 'marcacoes' && <Highlights />}
              {view === 'questoes' && <Questions />}
              {view === 'redacoes' && <Essays />}
              {view === 'foco' && <Focus />}
              {view === 'ajustes' && <SettingsView />}
              {view === 'mais' && <More />}
            </main>
          )}
        </Suspense>
        </Guard>
        <Suspense fallback={null}>
          <Browser visible={view === 'web'} />
        </Suspense>
      </div>
      <Tasks />
      <button
        type="button"
        className={`side-reopen${effectiveSidebarCollapsed ? ' show' : ''}`}
        onClick={() => useStore.getState().toggleSidebar(false)}
        aria-label="Abrir barra lateral"
        title={sidebarHint ? `Abrir barra lateral (${sidebarHint})` : 'Abrir barra lateral'}
        tabIndex={effectiveSidebarCollapsed ? 0 : -1}
      >
        <PanelLeftOpen size={15} />
      </button>
      {!isMobile && (
        <CollapsedTimer visible={effectiveSidebarCollapsed && timer.running && view !== 'foco' && view !== 'pdf'} />
      )}
      {isMobile && showMobileTimerStrip && <MobileTimerStrip />}
      {isMobile && !hideMobileNav && <MobileBottomNav />}
      <CommandPalette />
      {manualSessionOpen && <SessionModal onClose={() => useStore.getState().setManualSessionOpen(false)} />}
      {dataRecovery?.status === 'recovered' && !recoveryModalDismissed && (
        <Modal
          title={`Cópia de ${recoveredDateBr} aberta`}
          onClose={() => setRecoveryModalDismissed(true)}
          footer={
            <>
              {dataRecovery.reason === 'missing' ? (
                <button
                  className="btn ghost"
                  onClick={async () => {
                    if (
                      await ask('Começar do zero?', {
                        text: 'As cópias em backups continuarão na pasta de dados e o app abrirá vazio.',
                        action: 'Começar do zero',
                        danger: true,
                      })
                    ) {
                      await useStore.getState().startFreshAfterError();
                    }
                  }}
                >
                  Começar do zero
                </button>
              ) : (
                <button className="btn ghost" onClick={() => void useStore.getState().retryDataLoad()}>
                  Tentar ler original
                </button>
              )}
              {bridge.native && (
                <button className="btn ghost" onClick={() => void bridge.openDataFolder()}>
                  Abrir pasta
                </button>
              )}
              <button className="btn" onClick={() => setRecoveryModalDismissed(true)}>
                Ver dados primeiro
              </button>
              <button className="btn primary" autoFocus onClick={() => void useStore.getState().acceptRecoveredData()}>
                Usar esta cópia
              </button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
            {dataRecovery.reason === 'missing'
              ? <>O arquivo principal (<code>vertice-data.json</code>) não foi encontrado, mas há uma cópia automática de <b>{recoveredDateBr}</b>. Nada será salvo até você decidir.</>
              : <>Não consegui ler o arquivo principal (<code>vertice-data.json</code>) após 3 tentativas. Abri a cópia automática mais recente de <b>{recoveredDateBr}</b>. Nada será salvo por cima do arquivo original até você decidir.</>}
          </p>
        </Modal>
      )}
      {idlePrompt && (
        <Modal
          title="Você ficou sem usar o computador"
          onClose={handleKeepIdle}
          footer={
            <>
              <button className="btn ghost" onClick={handleKeepIdle}>
                Manter tempo
              </button>
              <button className="btn primary" autoFocus onClick={handleDeductIdle}>
                Descontar {fmtMinutes(idleDurationMinutes)}
              </button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>
            O computador ficou sem uso por <b>{fmtMinutes(idleDurationMinutes)}</b> enquanto o cronômetro contava. Se você estava lendo ou assistindo aula, pode manter esse tempo.
          </p>
        </Modal>
      )}
      {bgTimerPrompt && (
        <Modal
          title="Você saiu do app com o cronômetro ligado"
          onClose={() => setBgTimerPrompt(null)}
          footer={
            <>
              <button
                className="btn ghost"
                onClick={() => {
                  const mins = bgMinutes;
                  setBgTimerPrompt(null);
                  useStore.getState().start();
                  useStore.getState().notify(`${fmtMinutes(mins)} descontados do cronômetro.`);
                }}
              >
                Descontar tempo
              </button>
              <button
                className="btn primary"
                autoFocus
                onClick={() => {
                  const ms = bgTimerPrompt.awayMs;
                  setBgTimerPrompt(null);
                  useStore.getState().addBackgroundTime(ms, true);
                  useStore.getState().notify(`${fmtMinutes(bgMinutes)} mantidos no cronômetro.`);
                }}
              >
                Manter {fmtMinutes(bgMinutes)}
              </button>
            </>
          }
        >
          <p className="muted" style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
            A tela apagou ou o app ficou em segundo plano por <b>{fmtMinutes(bgMinutes)}</b>. Deseja manter esse tempo na sessão atual ou descontar?
          </p>
        </Modal>
      )}
      <BrowserAiWidget />
      <FlashcardDraftHost />
      <FlashcardSearchDrawerHost />
      <NativeContextMenuHost />
      <SnipOverlayHost />
      <ToastHost />
      <PlaylistHost />
      <ConfirmHost />
    </div>
  );
}

function Sidebar() {
  const view = useStore((s) => s.view);
  const tasksOpen = useStore((s) => s.tasksOpen);
  const openTasksCount = useStore((s) => s.data.tasks.filter((t) => !t.done).length);
  const go = useStore((s) => s.go);
  const timer = useStore((s) => s.timer);
  const now = useStore((s) => s.now);
  const settings = useStore((s) => s.data.settings);
  const subjects = useStore((s) => s.data.subjects);
  const sound = useStore((s) => s.sound);
  const custom = useStore((s) => s.data.stations);
  const hiddenStations = useStore((s) => s.data.hiddenStations) || [];
  const lastAudio = useStore((s) => s.data.lastAudio);
  const playlists = useStore((s) => s.data.playlists) || [];
  const flashcards = useStore((s) => s.data.flashcards) || [];
  const flashcardLogs = useStore((s) => s.data.flashcardLogs) || [];
  const questions = useStore((s) => s.data.questions) || [];
  const { start, pause, playStation, toggleStationPlay, setRadioVolume, playTrack, toggleTrackPlay, nextTrack, prevTrack, setTimerSubject, updateSettings } = useStore.getState();
  const lastVolRef = useRef(0.6);

  const minuteTick = Math.floor(now / 60000);
  const nowMs = minuteTick * 60000 + 59999;
  const dueFlashcardsCount = useMemo(
    () => buildReviewQueue(flashcards, flashcardLogs, settings.flashcards, nowMs).totalDue,
    [flashcards, flashcardLogs, settings.flashcards, nowMs],
  );
  const dueQuestionsCount = useMemo(
    () => countDueQuestions(questions, nowMs),
    [questions, nowMs],
  );

  const elapsed = timerTotalElapsed(timer, now);
  const visibleStations = useMemo(
    () => getVisibleStations(custom, hiddenStations),
    [custom, hiddenStations],
  );

  // Resolve o card persistente da última rádio ou música tocada
  const activeStation = sound.stationId ? visibleStations.find((s) => s.id === sound.stationId) || null : null;
  const activePl = sound.playlistId ? playlists.find((p) => p.id === sound.playlistId) || null : null;
  const activeTrack = activePl && sound.trackId ? activePl.tracks.find((t) => t.id === sound.trackId) || null : null;

  const savedStation = !activeStation && !activeTrack && lastAudio?.kind === 'station'
    ? visibleStations.find((s) => s.id === lastAudio.stationId) || null
    : null;
  const savedPl = !activeStation && !activeTrack && lastAudio?.kind === 'track'
    ? playlists.find((p) => p.id === lastAudio.playlistId) || null
    : null;
  const savedTrack = savedPl && lastAudio?.kind === 'track'
    ? savedPl.tracks.find((t) => t.id === lastAudio.trackId) || null
    : null;

  const cardStation = activeStation || savedStation;
  const cardPl = !cardStation ? (activePl || savedPl) : null;
  const cardTrack = !cardStation ? (activeTrack || savedTrack) : null;

  const isStationActive = Boolean(activeStation);
  const isStationPlaying = isStationActive && (sound.status === 'playing' || sound.status === 'loading');
  const isTrackActive = Boolean(activeTrack);
  const isTrackPlaying = isTrackActive && sound.trackPlaying;

  const handleCardStationToggle = () => {
    if (!cardStation) return;
    if (isStationActive) toggleStationPlay();
    else playStation(cardStation);
  };

  const handleCardTrackToggle = () => {
    if (!cardPl || !cardTrack) return;
    if (isTrackActive) toggleTrackPlay();
    else playTrack(cardPl.id, cardTrack.id);
  };

  const handleCardTrackStep = (dir: -1 | 1) => {
    if (!cardPl || !cardPl.tracks.length) return;
    if (isTrackActive) {
      if (dir === 1) nextTrack();
      else prevTrack();
      return;
    }
    const idx = cardTrack ? cardPl.tracks.findIndex((t) => t.id === cardTrack.id) : 0;
    const len = cardPl.tracks.length;
    const targetIdx = ((idx >= 0 ? idx : 0) + dir + len) % len;
    playTrack(cardPl.id, cardPl.tracks[targetIdx].id);
  };

  const tabCount = useWeb((s) => s.tabs.length);
  const newsCount = useNews(unseenCount);
  const kb = settings.keybindings;
  const sidebarKey = getBindingLabel('global:sidebar', kb);
  const searchKey = getBindingLabel('global:search', kb);
  const settingsKey = getBindingLabel('nav:ajustes', kb);
  const isLight = settings.theme === 'light';

  const toggleMute = () => {
    if (sound.radioVolume > 0) {
      lastVolRef.current = sound.radioVolume;
      setRadioVolume(0);
    } else {
      setRadioVolume(lastVolRef.current || 0.6);
    }
  };

  const volumeBar = (
    <div className="side-vol">
      <button className="icon-btn sm" onClick={toggleMute} aria-label={sound.radioVolume === 0 ? 'Ativar som' : 'Silenciar'} title={sound.radioVolume === 0 ? 'Ativar som' : 'Silenciar'}>
        {sound.radioVolume === 0 ? <VolumeX /> : sound.radioVolume < 0.5 ? <Volume1 /> : <Volume2 />}
      </button>
      <Range label="Volume do áudio" value={sound.radioVolume} onChange={setRadioVolume} />
    </div>
  );

  return (
    <aside className="side">
      <div className="brand">
        <Logo />
        <b>Vértice</b>
        <div className="brand-acts">
          <button
            className="icon-btn sm theme-toggle"
            onClick={() => updateSettings({ theme: isLight ? 'dark' : 'light' })}
            aria-label={isLight ? 'Ativar modo escuro' : 'Ativar modo claro'}
            title={isLight ? 'Mudar para modo escuro' : 'Mudar para modo claro'}
          >
            {isLight ? <Moon /> : <Sun />}
          </button>
          <button
            className="icon-btn sm side-collapse-btn"
            onClick={() => useStore.getState().toggleSidebar(true)}
            aria-label="Recolher barra lateral"
            title={sidebarKey ? `Recolher barra lateral (${sidebarKey})` : 'Recolher barra lateral'}
          >
            <PanelLeftClose />
          </button>
        </div>
      </div>
      <button
        type="button"
        className="side-search"
        onClick={() => useStore.getState().toggleCommand(true)}
        title={searchKey ? `Busca global (${searchKey})` : 'Busca global'}
      >
        <Search size={14} />
        <span>Buscar…</span>
        {searchKey && <kbd>{searchKey}</kbd>}
      </button>
      <nav className="nav" aria-label="Seções">
        <div className="nav-group-label">Estudar</div>
        {NAV_STUDY.map((n) => {
          const isCurrent = n.id === 'biblioteca'
            ? view === 'biblioteca' || view === 'pdf' || view === 'marcacoes'
            : view === n.id;
          const k = getBindingLabel(n.kbId, kb);
          return (
            <button
              key={n.id}
              aria-current={isCurrent ? 'page' : undefined}
              onClick={() => {
                if (n.id === 'edital') {
                  const st = useStore.getState();
                  if (st.view === 'edital' && st.topicId) {
                    st.closeTopic();
                  } else {
                    st.go('edital');
                  }
                } else if (n.id === 'biblioteca') {
                  const st = useStore.getState();
                  st.openLibrary(st.libraryTab === 'questoes' || st.libraryTab === 'flashcards' ? 'arquivos' : st.libraryTab);
                } else {
                  go(n.id);
                }
              }}
              title={k ? `${n.label} (${k})` : n.label}
            >
              <n.icon />{n.label}
              {n.id === 'flashcards' && dueFlashcardsCount > 0 && <kbd className="num">{dueFlashcardsCount}</kbd>}
              {n.id === 'questoes' && dueQuestionsCount > 0 && <kbd className="num">{dueQuestionsCount}</kbd>}
            </button>
          );
        })}

        <div className="nav-group-label nav-group-gap">Ferramentas</div>
        {NAV_TOOLS.map((n) => {
          const isCurrent = view === n.id;
          const k = getBindingLabel(n.kbId, kb);
          return (
            <button
              key={n.id}
              aria-current={isCurrent ? 'page' : undefined}
              onClick={() => go(n.id)}
              title={k ? `${n.label} (${k})` : n.label}
            >
              <n.icon />{n.label}
              {n.id === 'web' && tabCount > 0 && <kbd className="num">{tabCount}</kbd>}
              {n.id === 'noticias' && newsCount > 0 && <kbd className="num news-badge">{newsCount}</kbd>}
            </button>
          );
        })}
      </nav>

      <div className="side-foot">
        <UpdateCard />
        {!bridge.native && (
          <p className="faint" style={{ fontSize: 12, lineHeight: 1.45, margin: '0 8px 2px' }}>
            Prévia no navegador. Rádios, notícias e sites funcionam no app instalado.
          </p>
        )}
        <div className="nav side-util-nav" role="navigation" aria-label="Utilidades">
          <button
            aria-current={tasksOpen ? 'page' : undefined}
            onClick={() => go('tarefas')}
            title={getBindingLabel('nav:tarefas', kb) ? `Tarefas (${getBindingLabel('nav:tarefas', kb)})` : 'Tarefas'}
          >
            <CheckSquare />Tarefas
            {openTasksCount > 0 && <kbd className="num">{openTasksCount}</kbd>}
          </button>
          <button
            aria-current={view === 'ajustes' ? 'page' : undefined}
            onClick={() => go('ajustes')}
            title={settingsKey ? `Ajustes (${settingsKey})` : 'Ajustes'}
          >
            <Settings2 />Ajustes
          </button>
        </div>
        {cardStation ? (
          <div className="now-playing pl-now">
            <div className="radio-now-row">
              <button className="pl-now-info" onClick={() => go('foco')} title={`${cardStation.name} — abrir rádios e playlists`}>
                <span className={`eq${isStationActive && sound.status === 'playing' ? '' : ' off'}`}><i /><i /><i /></span>
                <span className="pl-now-text">
                  <b>{cardStation.name}</b>
                  <span>
                    {isStationActive
                      ? (sound.status === 'loading' ? 'conectando…' : sound.status === 'error' ? 'sem sinal' : sound.status === 'paused' ? 'pausado' : cardStation.genre)
                      : cardStation.genre}
                  </span>
                </span>
              </button>
              <button
                className="icon-btn sm"
                onClick={handleCardStationToggle}
                aria-label={isStationPlaying ? 'Pausar rádio' : 'Tocar rádio'}
                title={isStationPlaying ? 'Pausar' : 'Tocar'}
              >
                {isStationPlaying ? <Pause /> : <Play />}
              </button>
            </div>
            {volumeBar}
          </div>
        ) : cardPl && cardTrack ? (
          <div className="now-playing pl-now">
            <button className="pl-now-info" onClick={() => go('foco')} title={`${cardTrack.title} — ${cardPl.name}`}>
              <span className={`eq${isTrackPlaying ? '' : ' off'}`}><i /><i /><i /></span>
              <span className="pl-now-text">
                <b>{cardTrack.title}</b>
                <span>{cardPl.name}</span>
              </span>
            </button>
            <div className="pl-now-ctls">
              <button className="icon-btn sm" onClick={() => handleCardTrackStep(-1)} aria-label="Anterior" title="Anterior"><SkipBack /></button>
              <button className="icon-btn sm" onClick={handleCardTrackToggle} aria-label={isTrackPlaying ? 'Pausar' : 'Tocar'} title={isTrackPlaying ? 'Pausar' : 'Tocar'}>
                {isTrackPlaying ? <Pause /> : <Play />}
              </button>
              <button className="icon-btn sm" onClick={() => handleCardTrackStep(1)} aria-label="Próxima" title="Próxima"><SkipForward /></button>
            </div>
            {volumeBar}
          </div>
        ) : null}
        <div className={`mini mini-unified${timer.running ? ' live' : ''}${view === 'foco' ? ' current' : ''}`} role="group" aria-label="Cronômetro automático">
          <div className="mini-top-row">
            <button type="button" className="mini-clock-btn" onClick={() => go('foco')} title="Abrir tela Foco e cronômetro">
              <span className="t num">{fmtStopwatch(elapsed)}</span>
            </button>
            <div className="mini-acts">
              <button
                type="button"
                className="mini-act-btn"
                onClick={() => go('foco')}
                aria-label="Abrir sons, rádios e playlists"
                title="Sons, rádios e playlists"
              >
                <Music size={15} />
              </button>
              <button
                type="button"
                className="mini-act-btn"
                onClick={() => (timer.running ? pause() : start())}
                aria-label={timer.running ? 'Pausar cronômetro' : 'Iniciar cronômetro'}
                title={timer.running ? 'Pausar cronômetro' : 'Iniciar cronômetro'}
              >
                {timer.running ? <Pause size={15} /> : <Play size={15} />}
              </button>
            </div>
          </div>
          <Select
            className="mini-subj-inline"
            value={timer.subjectId || ''}
            onChange={(val) => setTimerSubject(val || undefined)}
            ariaLabel="Matéria estudada"
            title="Reconhecida automaticamente ao estudar (clique para escolher)"
            options={[
              { value: '', label: 'Sem matéria' },
              ...(timer.subjectId === ANKI_SUBJECT_ID ? [{ value: ANKI_SUBJECT_ID, label: 'Anki', dotColor: 'var(--water)' }] : []),
              ...subjects.map((s) => ({ value: s.id, label: s.name, dotColor: inkHex(s.ink) })),
            ]}
          />
        </div>
      </div>
    </aside>
  );
}

function CollapsedTimer({ visible }: { visible: boolean }) {
  const timer = useStore((s) => s.timer);
  const now = useStore((s) => s.now);
  const subjects = useStore((s) => s.data.subjects);
  const { pause, go } = useStore.getState();

  const elapsed = timerTotalElapsed(timer, now);
  const clock = fmtStopwatch(elapsed);
  const activeSubject = timer.subjectId && timer.subjectId !== ANKI_SUBJECT_ID
    ? subjects.find((s) => s.id === timer.subjectId)
    : undefined;
  const label = timer.subjectId === ANKI_SUBJECT_ID
    ? 'Anki'
    : activeSubject?.name || 'Cronômetro';

  // Congela o texto exibido durante a animação de saída para evitar saltos visuais ao pausar ou zerar
  const lastSnapRef = useRef({ clock, label });
  if (visible) {
    lastSnapRef.current = { clock, label };
  }
  const display = visible ? { clock, label } : lastSnapRef.current;

  return (
    <div
      className={`side-timer-float${visible ? ' show' : ''}`}
      role="region"
      aria-label="Cronômetro em andamento"
      aria-hidden={!visible || undefined}
    >
      <span className="stf-dot" aria-hidden="true" />
      <button
        type="button"
        className="stf-info"
        onClick={() => go('foco')}
        title={`${display.label} — abrir cronômetro e histórico`}
        tabIndex={visible ? 0 : -1}
      >
        <span className="stf-clock num">{display.clock}</span>
        <span className="stf-label">{display.label}</span>
      </button>
      <button
        type="button"
        className="icon-btn sm stf-pause"
        onClick={(e) => {
          e.stopPropagation();
          pause();
        }}
        aria-label="Pausar cronômetro"
        title="Pausar cronômetro"
        tabIndex={visible ? 0 : -1}
      >
        <Pause size={14} />
      </button>
    </div>
  );
}

function MobileTimerStrip() {
  const timer = useStore((s) => s.timer);
  const now = useStore((s) => s.now);
  const subjects = useStore((s) => s.data.subjects);
  const { pause, go } = useStore.getState();

  const elapsed = timerTotalElapsed(timer, now);
  const clock = fmtStopwatch(elapsed);
  const activeSubject = timer.subjectId && timer.subjectId !== ANKI_SUBJECT_ID
    ? subjects.find((s) => s.id === timer.subjectId)
    : undefined;
  const label = timer.subjectId === ANKI_SUBJECT_ID
    ? 'Anki'
    : activeSubject?.name || 'Cronômetro';

  return (
    <div className="m-timer-strip" role="region" aria-label="Cronômetro em andamento">
      <button type="button" className="m-timer-strip-main" onClick={() => go('foco')}>
        <span className="m-timer-dot" aria-hidden="true" />
        <span className="m-timer-clock num">{clock}</span>
        <span className="m-timer-subj">{label}</span>
      </button>
      <button
        type="button"
        className="m-timer-pause"
        onClick={(e) => {
          e.stopPropagation();
          pause();
        }}
        aria-label="Pausar cronômetro"
        title="Pausar cronômetro"
      >
        <Pause size={16} />
      </button>
    </div>
  );
}

function MobileBottomNav() {
  const view = useStore((s) => s.view);
  const now = useStore((s) => s.now);
  const settings = useStore((s) => s.data.settings);
  const flashcards = useStore((s) => s.data.flashcards) || [];
  const flashcardLogs = useStore((s) => s.data.flashcardLogs) || [];
  const questions = useStore((s) => s.data.questions) || [];

  const minuteTick = Math.floor(now / 60000);
  const nowMs = minuteTick * 60000 + 59999;
  const dueFlashcardsCount = useMemo(
    () => buildReviewQueue(flashcards, flashcardLogs, settings.flashcards, nowMs).totalDue,
    [flashcards, flashcardLogs, settings.flashcards, nowMs],
  );
  const dueQuestionsCount = useMemo(
    () => countDueQuestions(questions, nowMs),
    [questions, nowMs],
  );

  const isMoreActive =
    view === 'mais'
    || view === 'biblioteca'
    || view === 'foco'
    || view === 'redacoes'
    || view === 'ajustes'
    || view === 'pdf'
    || view === 'marcacoes';

  const items: { id: 'inicio' | 'edital' | 'flashcards' | 'questoes' | 'mais'; label: string; icon: any; badge?: number; active: boolean }[] = [
    { id: 'inicio', label: 'Início', icon: Home, active: view === 'inicio' },
    { id: 'edital', label: 'Matérias', icon: BookOpen, active: view === 'edital' },
    { id: 'flashcards', label: 'Flashcards', icon: Layers, badge: dueFlashcardsCount, active: view === 'flashcards' },
    { id: 'questoes', label: 'Questões', icon: ListChecks, badge: dueQuestionsCount, active: view === 'questoes' },
    { id: 'mais', label: 'Mais', icon: MoreHorizontal, active: isMoreActive },
  ];

  return (
    <nav className="m-bottom-nav" aria-label="Navegação principal">
      {items.map((item) => {
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            type="button"
            className={`m-bnav-item${item.active ? ' active' : ''}`}
            aria-current={item.active ? 'page' : undefined}
            onClick={() => {
              const st = useStore.getState();
              if (item.id === 'edital') {
                if (st.view === 'edital') {
                  if (st.topicId) st.closeTopic();
                  else if (st.mobileSubjectOpen) st.setMobileSubjectOpen(false);
                } else {
                  st.setMobileSubjectOpen(false);
                  st.closeTopic();
                  st.go('edital');
                }
              } else {
                st.go(item.id);
              }
            }}
          >
            <span className="m-bnav-ic">
              <Icon size={21} />
              {item.badge != null && item.badge > 0 && (
                <span className="m-bnav-badge num">{item.badge > 99 ? '99+' : item.badge}</span>
              )}
            </span>
            <span className="m-bnav-lbl">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function ToastHost() {
  const toast = useStore((s) => s.toast);
  const [rendered, setRendered] = useState<{ id: number; text: string; closing: boolean } | null>(null);

  useEffect(() => {
    if (toast) {
      setRendered({ id: toast.id, text: toast.text, closing: false });
      return;
    }
    setRendered((cur) => (cur && !cur.closing ? { ...cur, closing: true } : cur));
    const t = setTimeout(() => {
      setRendered((cur) => (cur?.closing ? null : cur));
    }, 200);
    return () => clearTimeout(t);
  }, [toast]);

  if (!rendered) return null;
  return (
    <div key={rendered.id} className={`toast${rendered.closing ? ' closing' : ''}`} role="status">
      {rendered.text}
    </div>
  );
}

function ConfirmHost() {
  const a = useConfirm((s) => s.ask);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (a) setClosing(false);
  }, [a]);

  if (!a) return null;
  const finishNow = (v: boolean) => {
    useConfirm.setState({ ask: null });
    a.resolve(v);
  };
  const done = (v: boolean) => {
    if (closing) return;
    setClosing(true);
    setTimeout(() => {
      useConfirm.setState({ ask: null });
      a.resolve(v);
    }, 155);
  };
  return (
    <Modal
      title={a.title}
      closing={closing}
      onClose={() => finishNow(false)}
      footer={
        <>
          <button className="btn ghost" onClick={() => done(false)}>Cancelar</button>
          <button className={`btn ${a.danger ? 'danger' : 'primary'}`} autoFocus onClick={() => done(true)}>{a.action}</button>
        </>
      }
    >
      {a.text && <p className="muted" style={{ margin: 0, fontSize: 13.5 }}>{a.text}</p>}
    </Modal>
  );
}

// Se uma tela quebrar, o resto do app continua funcionando
class Guard extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) { console.error('Erro na tela:', error); }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="main"><div className="page">
        <div className="empty" style={{ paddingTop: 120 }}>
          <h3>Esta tela encontrou um erro</h3>
          <p>Seus dados estão salvos. Tente abrir a tela de novo; se o erro continuar, anote o que estava fazendo para corrigirmos.</p>
          <p className="faint" style={{ fontSize: 12 }}>{String(this.state.error.message || this.state.error).slice(0, 200)}</p>
          <button className="btn primary" onClick={() => this.setState({ error: null })}>Tentar de novo</button>
        </div>
      </div></div>
    );
  }
}

function UpdateCard() {
  const s = useUpdate((x) => x.s);
  if (!s || (s.state !== 'ready' && s.state !== 'downloading')) return null;
  if (s.state === 'downloading') {
    return (
      <div className="upd soft">
        <span>Baixando atualização</span>
        <span className="bar"><i style={{ width: `${Math.round(s.progress * 100)}%` }} /></span>
      </div>
    );
  }
  return (
    <div className="upd">
      <b>Versão {s.version} pronta</b>
      <span>O app fecha, atualiza e abre de novo. Seus dados ficam.</span>
      <button className="btn primary" onClick={() => bridge.updateInstall()}>Reiniciar e atualizar</button>
    </div>
  );
}
