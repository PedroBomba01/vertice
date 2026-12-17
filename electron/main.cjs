const { app, BrowserWindow, ipcMain, shell, dialog, nativeImage, Notification, net, session, Menu, clipboard, screen, protocol, webContents } = require('electron');
const path = require('path');
const fs = require('fs');
const { Readable } = require('stream');

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'vertice-video',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      bypassCSP: true,
    },
  },
]);

const isDev = !!process.env.VITE_DEV_URL;
const dataDir = () => app.getPath('userData');
const dataFile = () => path.join(dataDir(), 'vertice-data.json');

let win;
let currentTheme = 'dark';
let timerWin = null;
let timerReady = false;
let timerDismissed = false;
let timerPos = null;
let timerBlurCheck = null;
let timerHideTimeout = null;
let timerOverlayShown = false;
let timerState = { running: false, enabled: true, clock: '25:00', progress: 0, mode: 'focus', label: 'Foco', theme: 'dark', lastMinute: false };
const TIMER_W = 256;
const TIMER_H = 82;
const TIMER_ANIM_MS = 260;

const boundsFile = () => path.join(dataDir(), 'janela.json');
function loadBounds() {
  try {
    const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
    const area = screen.getDisplayMatching(b).workArea;
    if (b.width > 600 && b.height > 400 && b.x < area.x + area.width && b.y < area.y + area.height) return b;
  } catch {}
  return null;
}

function initialLightTheme() {
  try {
    if (!fs.existsSync(dataFile())) return false;
    const raw = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    return raw?.settings?.theme === 'light';
  } catch {
    return false;
  }
}

function createWindow() {
  Menu.setApplicationMenu(null); // sem menu: evita Ctrl+W fechar o app e Ctrl+R recarregar a interface
  const saved = loadBounds();
  const light = initialLightTheme();
  currentTheme = light ? 'light' : 'dark';
  win = new BrowserWindow({
    width: saved?.width || 1360,
    height: saved?.height || 860,
    x: saved?.x,
    y: saved?.y,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: light ? '#f6f7f9' : '#000000',
    show: false,
    title: 'Vértice',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: light ? '#f6f7f9' : '#000000',
      symbolColor: light ? '#4b5563' : '#8f8f8f',
      height: 38,
    },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
      webviewTag: true,
      spellcheck: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.once('ready-to-show', () => { if (saved?.maximized) win.maximize(); win.show(); });
  const keepBounds = () => {
    try { fs.mkdirSync(dataDir(), { recursive: true }); fs.writeFileSync(boundsFile(), JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() })); } catch {}
  };
  win.on('close', () => {
    keepBounds();
    clearTimeout(timerBlurCheck);
    clearTimeout(timerHideTimeout);
    timerHideTimeout = null;
    timerOverlayShown = false;
    if (timerWin && !timerWin.isDestroyed()) timerWin.destroy();
    timerWin = null;
    timerReady = false;
  });
  win.on('blur', () => scheduleTimerCheck(130));
  win.on('minimize', () => syncTimerVisibility(true));
  win.on('focus', () => {
    clearTimeout(timerBlurCheck);
    timerDismissed = false;
    hideTimerOverlay();
  });
  win.on('restore', () => scheduleTimerCheck(100));
  win.on('resize', () => { if (!win.isFocused()) scheduleTimerCheck(100); });
  win.on('move', () => { if (!win.isFocused()) scheduleTimerCheck(100); });

  if (isDev) win.loadURL(process.env.VITE_DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  // Links abertos pelo app vão para o navegador padrão
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
}

function getTimerPosition() {
  const refBounds = timerPos
    ? { x: timerPos.x, y: timerPos.y, width: TIMER_W, height: TIMER_H }
    : (win && !win.isDestroyed() ? win.getBounds() : null);
  const area = refBounds
    ? screen.getDisplayMatching(refBounds).workArea
    : screen.getPrimaryDisplay().workArea;
  if (timerPos) {
    const x = Math.max(area.x + 8, Math.min(area.x + area.width - TIMER_W - 8, timerPos.x));
    const y = Math.max(area.y + 8, Math.min(area.y + area.height - TIMER_H - 8, timerPos.y));
    return { x, y };
  }
  return {
    x: area.x + area.width - TIMER_W - 18,
    y: area.y + area.height - TIMER_H - 18,
  };
}

// Quando o Vértice está aberto lado a lado com outro programa (ou em outro monitor),
// o cronômetro interno da barra lateral continua visível na tela — nesse caso não há necessidade do timer flutuante.
function isInternalTimerVisibleWhenUnfocused() {
  if (!win || win.isDestroyed() || win.isMinimized() || !win.isVisible()) return false;
  if (win.isMaximized() || win.isFullScreen()) return false;
  try {
    const wb = win.getBounds();
    const area = screen.getDisplayMatching(wb).workArea;
    if (!area || area.width <= 0 || area.height <= 0) return false;
    // Se a janela ocupa menos de ~82% da largura da tela (ex.: dividida ao meio / lado a lado),
    // o outro app está ao lado e o cronômetro interno do Vértice continua à vista.
    const widthRatio = wb.width / area.width;
    const areaRatio = (wb.width * wb.height) / (area.width * area.height);
    if (widthRatio <= 0.82 || areaRatio <= 0.75) return true;
  } catch {}
  return false;
}

function shouldShowTimerOverlay(forceAway = false) {
  if (!timerState.running || !timerState.enabled || timerDismissed) return false;
  if (!win || win.isDestroyed()) return false;
  if (forceAway || win.isMinimized() || !win.isVisible()) return true;
  const anyMainFocused = BrowserWindow.getAllWindows().some((w) => w !== timerWin && !w.isDestroyed() && w.isFocused());
  if (anyMainFocused) return false;
  if (isInternalTimerVisibleWhenUnfocused()) return false;
  return true;
}

function showTimerOverlay(tw) {
  clearTimeout(timerHideTimeout);
  timerHideTimeout = null;
  if (!tw || tw.isDestroyed() || !timerReady) return;
  tw.webContents.send('timer:state', timerState);
  if (!tw.isVisible()) {
    const p = getTimerPosition();
    tw.setPosition(p.x, p.y, false);
    tw.webContents.send('timer:visibility', false);
    tw.showInactive();
  }
  if (!timerOverlayShown) {
    timerOverlayShown = true;
    tw.webContents.send('timer:visibility', true);
  }
}

function hideTimerOverlay(immediate = false) {
  if (!immediate && !timerOverlayShown && timerHideTimeout) return;
  clearTimeout(timerHideTimeout);
  timerHideTimeout = null;
  if (!timerWin || timerWin.isDestroyed()) {
    timerOverlayShown = false;
    return;
  }
  if (!timerWin.isVisible()) {
    timerOverlayShown = false;
    return;
  }
  if (immediate || !timerReady) {
    timerOverlayShown = false;
    if (timerReady) timerWin.webContents.send('timer:visibility', false);
    timerWin.hide();
    return;
  }
  timerOverlayShown = false;
  timerWin.webContents.send('timer:visibility', false);
  timerHideTimeout = setTimeout(() => {
    timerHideTimeout = null;
    if (!timerOverlayShown && timerWin && !timerWin.isDestroyed() && timerWin.isVisible()) {
      timerWin.hide();
    }
  }, TIMER_ANIM_MS);
}

function ensureTimerWindow() {
  if (timerWin && !timerWin.isDestroyed()) return timerWin;
  timerReady = false;
  const pos = getTimerPosition();
  timerWin = new BrowserWindow({
    width: TIMER_W,
    height: TIMER_H,
    x: pos.x,
    y: pos.y,
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: false,
    show: false,
    title: 'Vértice — Cronômetro',
    webPreferences: {
      preload: path.join(__dirname, 'timer-preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  timerWin.setAlwaysOnTop(true, 'floating');
  try { timerWin.setVisibleOnAllWorkspaces?.(true, { visibleOnFullScreen: true }); } catch {}
  timerWin.on('moved', () => {
    if (!timerWin || timerWin.isDestroyed()) return;
    const [x, y] = timerWin.getPosition();
    timerPos = { x, y };
  });
  timerWin.on('closed', () => {
    clearTimeout(timerHideTimeout);
    timerHideTimeout = null;
    timerOverlayShown = false;
    timerWin = null;
    timerReady = false;
  });
  timerWin.webContents.once('did-finish-load', () => {
    timerReady = true;
    if (!timerWin || timerWin.isDestroyed()) return;
    timerWin.webContents.send('timer:state', timerState);
    if (shouldShowTimerOverlay()) {
      showTimerOverlay(timerWin);
    }
  });
  timerWin.loadFile(path.join(__dirname, 'timer.html'));
  return timerWin;
}

function syncTimerVisibility(forceAway = false) {
  if (!shouldShowTimerOverlay(forceAway)) {
    hideTimerOverlay(false);
    return;
  }
  const tw = ensureTimerWindow();
  if (timerReady && tw && !tw.isDestroyed()) {
    showTimerOverlay(tw);
  }
}

function scheduleTimerCheck(delay = 130) {
  clearTimeout(timerBlurCheck);
  timerBlurCheck = setTimeout(() => syncTimerVisibility(false), delay);
}

app.setAppUserModelId('app.vertice.estudos');

/* ---------- Navegador interno ---------- */
// Os sites veem um Chrome comum (alguns bloqueiam navegadores desconhecidos)
const CHROME_UA = () => `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;
const WEB_PARTITION = 'persist:vertice-web';

app.whenReady().then(() => {
  app.userAgentFallback = CHROME_UA();
  session.defaultSession.setUserAgent(CHROME_UA());
  const ses = session.fromPartition(WEB_PARTITION);
  ses.setUserAgent(CHROME_UA());
  ses.setSpellCheckerLanguages(['pt-BR']);
  // Permissões: só notificações e tela cheia; câmera, microfone e localização ficam bloqueados
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(['notifications', 'fullscreen', 'clipboard-sanitized-write'].includes(permission)));
  handleDownloads(ses);
});

// Menu do botão direito: envia os itens para o menu moderno do Vértice no renderer (sem popup cinza nativo do Windows)
let ctxMenuSeq = 0;
let activeCtxMenu = { id: 0, actions: new Map() };

ipcMain.handle('ui:contextMenuAction', async (_e, payload) => {
  const menuId = Number(payload && payload.menuId);
  const actionId = String((payload && payload.actionId) || '');
  if (!menuId || menuId !== activeCtxMenu.id) return false;
  const fn = activeCtxMenu.actions.get(actionId);
  if (typeof fn !== 'function') return false;
  activeCtxMenu = { id: 0, actions: new Map() };
  try {
    await fn();
    return true;
  } catch {
    return false;
  }
});

function attachContextMenu(contents) {
  contents.on('context-menu', (_e, p) => {
    const entries = [];
    const actions = new Map();
    let actIdx = 0;
    const pushItem = (spec, click) => {
      const id = `a${++actIdx}`;
      actions.set(id, click);
      entries.push({
        id,
        label: spec.label,
        icon: spec.icon || undefined,
        tone: spec.tone || undefined,
        shortcut: spec.shortcut || undefined,
        disabled: spec.enabled === false ? true : undefined,
      });
    };
    const pushSep = () => {
      if (entries.length && entries[entries.length - 1] !== 'sep') entries.push('sep');
    };

    const isWebview = contents.getType() === 'webview';
    const host = isWebview ? contents.hostWebContents : contents;
    const isMac = process.platform === 'darwin';
    const modKey = isMac ? '⌘' : 'Ctrl+';

    if (p.linkURL && /^https?:/i.test(p.linkURL)) {
      if (isWebview) {
        pushItem(
          { label: 'Abrir link em nova aba', icon: 'newTab', tone: 'fire' },
          () => host && !host.isDestroyed() && host.send('web:open', { url: p.linkURL, background: false }),
        );
      }
      pushItem({ label: 'Abrir no navegador padrão', icon: 'external' }, () => shell.openExternal(p.linkURL));
      pushItem({ label: 'Copiar endereço do link', icon: 'link' }, () => clipboard.writeText(p.linkURL));
      pushSep();
    }

    const selected = p.selectionText ? p.selectionText.trim() : '';
    const pageMeta = () => ({ url: contents.getURL(), title: contents.getTitle() });
    const askAiSpec = {
      spec: { label: 'Perguntar à IA', icon: 'ai', tone: 'fire' },
      click: () => host && !host.isDestroyed() && host.send('web:askAi', {
        text: selected.slice(0, 8000),
        fromWebview: isWebview,
        ...(isWebview ? pageMeta() : {}),
      }),
    };
    const snipAiSpec = {
      spec: { label: 'Recortar print para IA', icon: 'snip', tone: 'fire' },
      click: () => host && !host.isDestroyed() && host.send('web:snip', {
        target: 'ai',
        ...(isWebview ? pageMeta() : {}),
      }),
    };
    const createFlashcardSpec = isWebview
      ? {
          spec: { label: 'Criar flashcard', icon: 'flashcard', tone: 'amber' },
          click: () => host && !host.isDestroyed() && host.send('web:flashcard', {
            text: selected.slice(0, 4000),
            ...pageMeta(),
          }),
        }
      : null;
    const searchCardsSpec = {
      spec: { label: 'Procurar em cards', icon: 'searchCards', tone: 'amber' },
      click: () => host && !host.isDestroyed() && host.send('web:searchCards', {
        text: selected.slice(0, 4000),
        ...(isWebview ? pageMeta() : {}),
      }),
    };
    const snipFlashcardSpec = isWebview
      ? {
          spec: { label: 'Recortar print para flashcard', icon: 'snip', tone: 'water' },
          click: () => host && !host.isDestroyed() && host.send('web:snip', pageMeta()),
        }
      : null;
    const imageFlashcardSpec = isWebview && p.mediaType === 'image' && p.srcURL && /^(https?:|data:image\/)/i.test(p.srcURL)
      ? {
          spec: { label: 'Criar flashcard com esta imagem', icon: 'image', tone: 'amber' },
          click: async () => {
            if (!host || host.isDestroyed()) return;
            try {
              let dataUrl = '';
              if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(p.srcURL)) {
                dataUrl = p.srcURL;
              } else if (/^https?:/i.test(p.srcURL)) {
                const resp = await contents.session.fetch(p.srcURL);
                if (resp.ok) {
                  const buf = Buffer.from(await resp.arrayBuffer());
                  const img = nativeImage.createFromBuffer(buf);
                  if (!img.isEmpty()) {
                    const sz = img.getSize();
                    const resized = sz.width > 1600 ? img.resize({ width: 1600, quality: 'good' }) : img;
                    dataUrl = `data:image/jpeg;base64,${resized.toJPEG(90).toString('base64')}`;
                  }
                }
              }
              if (dataUrl) {
                host.send('web:flashcard', { imageDataUrl: dataUrl, ...pageMeta() });
              } else {
                host.send('web:snip', pageMeta());
              }
            } catch {
              host.send('web:snip', pageMeta());
            }
          },
        }
      : null;

    if (p.isEditable) {
      pushItem({ label: 'Recortar', icon: 'cut', shortcut: `${modKey}X`, enabled: p.editFlags.canCut }, () => {
        if (!contents.isDestroyed()) contents.cut();
      });
      pushItem({ label: 'Copiar', icon: 'copy', shortcut: `${modKey}C`, enabled: p.editFlags.canCopy }, () => {
        if (selected) clipboard.writeText(p.selectionText);
        else if (!contents.isDestroyed()) contents.copy();
      });
      pushItem({ label: 'Colar', icon: 'paste', shortcut: `${modKey}V`, enabled: p.editFlags.canPaste }, () => {
        if (!contents.isDestroyed()) contents.paste();
      });
      if (askAiSpec || snipAiSpec || searchCardsSpec || createFlashcardSpec || snipFlashcardSpec) {
        pushSep();
        if (askAiSpec) pushItem(askAiSpec.spec, askAiSpec.click);
        if (snipAiSpec) pushItem(snipAiSpec.spec, snipAiSpec.click);
        if (searchCardsSpec) pushItem(searchCardsSpec.spec, searchCardsSpec.click);
        if (createFlashcardSpec) pushItem(createFlashcardSpec.spec, createFlashcardSpec.click);
        if (snipFlashcardSpec) pushItem(snipFlashcardSpec.spec, snipFlashcardSpec.click);
      }
      pushSep();
      pushItem({ label: 'Selecionar tudo', icon: 'selectAll', shortcut: `${modKey}A` }, () => {
        if (!contents.isDestroyed()) contents.selectAll();
      });
    } else if (selected) {
      pushItem({ label: 'Copiar', icon: 'copy', shortcut: `${modKey}C` }, () => {
        clipboard.writeText(p.selectionText);
      });
      if (askAiSpec || snipAiSpec || searchCardsSpec || createFlashcardSpec || snipFlashcardSpec) pushSep();
      if (askAiSpec) pushItem(askAiSpec.spec, askAiSpec.click);
      if (snipAiSpec) pushItem(snipAiSpec.spec, snipAiSpec.click);
      if (searchCardsSpec) pushItem(searchCardsSpec.spec, searchCardsSpec.click);
      if (createFlashcardSpec) pushItem(createFlashcardSpec.spec, createFlashcardSpec.click);
      if (snipFlashcardSpec) pushItem(snipFlashcardSpec.spec, snipFlashcardSpec.click);
      pushSep();
      pushItem(
        { label: `Pesquisar “${selected.slice(0, 24)}${selected.length > 24 ? '…' : ''}” no Google`, icon: 'search' },
        () => host && !host.isDestroyed() && host.send('web:open', { url: 'https://www.google.com/search?q=' + encodeURIComponent(selected), background: false }),
      );
    } else if (imageFlashcardSpec) {
      if (askAiSpec) pushItem(askAiSpec.spec, askAiSpec.click);
      if (snipAiSpec) pushItem(snipAiSpec.spec, snipAiSpec.click);
      if (searchCardsSpec) pushItem(searchCardsSpec.spec, searchCardsSpec.click);
      pushItem(imageFlashcardSpec.spec, imageFlashcardSpec.click);
      if (snipFlashcardSpec) pushItem(snipFlashcardSpec.spec, snipFlashcardSpec.click);
    } else {
      if (askAiSpec) pushItem(askAiSpec.spec, askAiSpec.click);
      if (snipAiSpec) pushItem(snipAiSpec.spec, snipAiSpec.click);
      if (searchCardsSpec) pushItem(searchCardsSpec.spec, searchCardsSpec.click);
      if (createFlashcardSpec) pushItem(createFlashcardSpec.spec, createFlashcardSpec.click);
      if (snipFlashcardSpec) pushItem(snipFlashcardSpec.spec, snipFlashcardSpec.click);
    }

    while (entries.length && entries[entries.length - 1] === 'sep') entries.pop();
    if (!entries.length) return;

    const hostWin = host && !host.isDestroyed() ? BrowserWindow.fromWebContents(host) : null;
    if (hostWin && !hostWin.isDestroyed()) {
      const menuId = ++ctxMenuSeq;
      activeCtxMenu = { id: menuId, actions };
      const cursor = screen.getCursorScreenPoint();
      const bounds = hostWin.getContentBounds();
      const zf = (typeof host.getZoomFactor === 'function' ? host.getZoomFactor() : 1) || 1;
      const x = Math.round((cursor.x - bounds.x) / zf);
      const y = Math.round((cursor.y - bounds.y) / zf);
      host.send('ui:contextMenu', { menuId, x, y, items: entries });
      return;
    }

    // Fallback de segurança caso a janela host não esteja disponível
    const fallbackTemplate = entries.map((entry) =>
      entry === 'sep'
        ? { type: 'separator' }
        : { label: entry.label, enabled: !entry.disabled, click: () => { const fn = actions.get(entry.id); if (fn) fn(); } },
    );
    Menu.buildFromTemplate(fallbackTemplate).popup();
  });
}

// Downloads dos sites vão para a pasta Downloads; PDFs abrem no leitor do Vértice
function handleDownloads(ses) {
  ses.on('will-download', (_e, item) => {
    const dir = app.getPath('downloads');
    const rawName = path.basename(item.getFilename() || 'download').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const name = rawName && rawName !== '.' && rawName !== '..' ? rawName : 'download';
    const ext = path.extname(name), base = path.basename(name, ext);
    let target = path.join(dir, name), i = 1;
    while (fs.existsSync(target)) target = path.join(dir, `${base} (${i++})${ext}`);
    item.setSavePath(target);
    item.once('done', (_ev, state) => {
      if (!win || win.isDestroyed()) return;
      const isPdf = /\.pdf$/i.test(target) || item.getMimeType() === 'application/pdf';
      win.webContents.send('download:done', { ok: state === 'completed', path: target, name: path.basename(target), pdf: isPdf });
    });
  });
}

app.on('web-contents-created', (_e, contents) => {
  attachContextMenu(contents);
  // Endurece cada webview: sem Node, sem preload, partição fixa
  contents.on('will-attach-webview', (_ev, prefs, params) => {
    delete prefs.preload;
    prefs.nodeIntegration = false;
    prefs.contextIsolation = true;
    prefs.sandbox = true;
    params.partition = WEB_PARTITION;
  });
  if (contents.getType() === 'webview') {
    // Popups de autenticação (window.open) abrem como janela filha apenas para o mesmo domínio ou logins conhecidos;
    // os demais links abrem como nova aba no Vértice.
    const ALLOWED_POPUP_DOMAINS = ['accounts.google.com', 'login.microsoftonline.com', 'tecconcursos.com.br'];
    const matchDomain = (host, domain) => host === domain || host.endsWith('.' + domain);
    const isAllowedPopup = (popupUrl, currentUrl) => {
      try {
        const popupHost = new URL(popupUrl).hostname.toLowerCase().replace(/\.$/, '');
        if (ALLOWED_POPUP_DOMAINS.some((d) => matchDomain(popupHost, d))) return true;
        if (currentUrl && /^https?:/i.test(currentUrl)) {
          const curHost = new URL(currentUrl).hostname.toLowerCase().replace(/\.$/, '');
          const normPopup = popupHost.replace(/^www\./, '');
          const normCur = curHost.replace(/^www\./, '');
          if (normPopup === normCur || normPopup.endsWith('.' + normCur) || normCur.endsWith('.' + normPopup)) {
            return true;
          }
        }
      } catch {}
      return false;
    };
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (disposition === 'new-window' && /^https?:/i.test(url) && isAllowedPopup(url, contents.getURL())) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            parent: win && !win.isDestroyed() ? win : undefined,
            width: 520,
            height: 680,
            autoHideMenuBar: true,
            backgroundColor: currentTheme === 'light' ? '#f6f7f9' : '#000000',
            webPreferences: {
              partition: WEB_PARTITION,
              nodeIntegration: false,
              contextIsolation: true,
              sandbox: true,
            },
          },
        };
      }
      const host = contents.hostWebContents;
      if (/^https?:/i.test(url) && host) host.send('web:open', { url, background: disposition === 'background-tab' });
      else if (/^(mailto|tel):/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
    contents.on('before-input-event', (_ev, input) => {
      // Atalhos configurados do Vértice continuam funcionando com o foco no site (ignora AltGr para não quebrar teclado ABNT2)
      if (input.type !== 'keyDown' || !contents.hostWebContents) return;
      const ctrl = Boolean(input.control || input.meta);
      const alt = Boolean(input.alt);
      const shift = Boolean(input.shift);
      const token = normalizeMainWebKey(input);
      if (!token) return;
      const match = webForwardedShortcuts.find((s) => {
        if (!s || typeof s !== 'object') return false;
        if (ctrl && alt && !s.alt) return false;
        if (Boolean(s.ctrl) !== ctrl || Boolean(s.alt) !== alt) return false;
        const shiftOk = Boolean(s.shift) === shift || ((s.key === '+' || s.key === '-') && !s.shift && input.key === s.key);
        if (!shiftOk) return false;
        return s.key === token;
      });
      if (!match) return;
      _ev.preventDefault();
      contents.hostWebContents.send('web:key', {
        key: input.key,
        code: input.code,
        ctrl: Boolean(input.control),
        meta: Boolean(input.meta),
        shift,
        alt,
      });
    });
  } else if (contents.getType() === 'window') {
    contents.setWindowOpenHandler(({ url }) => {
      if (/^https?:/i.test(url)) shell.openExternal(url);
      return { action: 'deny' };
    });
  }
});
app.commandLine.appendSwitch('lang', 'pt-BR');

const gotLock = process.env.VERTICE_NO_WINDOW ? true : app.requestSingleInstanceLock();
if (process.env.VERTICE_NO_WINDOW) { /* usado pelas capturas de revisão */ }
else if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    registerVideoProtocol();
    createWindow();
    // Atalho do Menu Iniciar com o ID do app: necessário para as notificações do Windows
    if (app.isPackaged && process.platform === 'win32') {
      try {
        const lnk = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Vértice.lnk');
        shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? 'update' : 'create', { target: process.execPath, appUserModelId: 'app.vertice.estudos', icon: process.execPath, iconIndex: 0, description: 'Vértice' });
      } catch {}
    }
  });
}
app.on('window-all-closed', () => app.quit());

ipcMain.handle('theme:set', (_e, theme) => {
  const light = theme === 'light';
  currentTheme = light ? 'light' : 'dark';
  if (!win || win.isDestroyed()) return false;
  try {
    win.setTitleBarOverlay?.({
      color: light ? '#f6f7f9' : '#000000',
      symbolColor: light ? '#4b5563' : '#8f8f8f',
      height: 38,
    });
    win.setBackgroundColor?.(light ? '#f6f7f9' : '#000000');
  } catch {}
  return true;
});

/* ---------- Dados ---------- */
ipcMain.handle('data:load', async () => {
  try {
    if (!fs.existsSync(dataFile())) return null;
    const parsed = JSON.parse(fs.readFileSync(dataFile(), 'utf8'));
    if (Array.isArray(parsed?.videos)) {
      for (const v of parsed.videos) {
        if (v && v.kind === 'local' && typeof v.source === 'string') registerAllowedVideoPath(v.source);
      }
    }
    return parsed;
  } catch (e) {
    // Mantém uma cópia do arquivo corrompido antes de recomeçar
    try { fs.copyFileSync(dataFile(), dataFile() + '.corrompido-' + Date.now()); } catch {}
    return null;
  }
});

function atomicWrite(target, data) {
  const dir = path.dirname(target);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(tmp, data);
    try {
      fs.renameSync(tmp, target);
    } catch (err) {
      if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) throw err;
      fs.writeFileSync(target, data);
      try { fs.unlinkSync(tmp); } catch {}
    }
  } catch (err) {
    try { fs.unlinkSync(tmp); } catch {}
    throw err;
  }
}

function writeDataFile(data) {
  atomicWrite(dataFile(), JSON.stringify(data));
}

ipcMain.handle('data:save', async (_e, data) => {
  try {
    writeDataFile(data);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e && e.message || e) };
  }
});

ipcMain.on('data:saveSync', (e, data) => {
  try {
    writeDataFile(data);
    e.returnValue = true;
  } catch { e.returnValue = false; }
});

ipcMain.handle('data:folder', async () => { shell.openPath(dataDir()); return dataDir(); });

ipcMain.handle('backup:export', async (_e, payload) => {
  const stamp = new Date().toISOString().slice(0, 10);
  const isObj = payload && typeof payload === 'object';
  const isZip = isObj && payload.ext === 'zip' && payload.bytes;
  const r = await dialog.showSaveDialog(win, {
    title: 'Exportar backup',
    defaultPath: path.join(app.getPath('documents'), `vertice-backup-${stamp}.${isZip ? 'zip' : 'json'}`),
    filters: isZip
      ? [{ name: 'Backup do Vértice (com imagens)', extensions: ['zip'] }]
      : [{ name: 'Backup do Vértice', extensions: ['json'] }],
  });
  if (r.canceled || !r.filePath) return false;
  if (isZip) fs.writeFileSync(r.filePath, Buffer.from(payload.bytes));
  else fs.writeFileSync(r.filePath, typeof payload === 'string' ? payload : String(payload?.text || ''), 'utf8');
  return true;
});

ipcMain.handle('backup:import', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Importar backup',
    properties: ['openFile'],
    filters: [{ name: 'Backup do Vértice', extensions: ['zip', 'json'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  if (/\.zip$/i.test(p)) {
    return { ext: 'zip', bytes: new Uint8Array(fs.readFileSync(p)) };
  }
  return { ext: 'json', text: fs.readFileSync(p, 'utf8') };
});

/* ---------- Resumos (imagens fora do vertice-data.json) ---------- */
const summariesDir = () => path.join(dataDir(), 'resumos');
const VALID_SUMMARY_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const SUMMARY_IMG_MIME = {
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
};
const MAX_SUMMARY_ASSET_BYTES = 10 * 1024 * 1024;
const MAX_SUMMARY_IMPORT_FILES = 150;
const MAX_SUMMARY_IMPORT_TOTAL = 50 * 1024 * 1024;

function safeSummaryDir(summaryId) {
  if (typeof summaryId !== 'string' || !VALID_SUMMARY_ID.test(summaryId)) return null;
  const base = path.resolve(summariesDir());
  const dir = path.resolve(base, summaryId);
  if (!dir.startsWith(base + path.sep)) return null;
  return dir;
}

function safeSummaryAssetPath(baseDir, relPath) {
  if (typeof relPath !== 'string') return null;
  const clean = relPath.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
  if (!clean || clean.includes('\0')) return null;
  const parts = clean.split('/');
  if (parts.some((seg) => !seg || seg === '.' || seg === '..')) return null;
  const ext = path.extname(clean).toLowerCase();
  if (!SUMMARY_IMG_MIME[ext]) return null;
  const full = path.resolve(baseDir, clean);
  if (!full.startsWith(baseDir + path.sep)) return null;
  return { full, rel: parts.join('/'), mime: SUMMARY_IMG_MIME[ext] };
}

function parseDataUrlImage(dataUrl) {
  if (typeof dataUrl !== 'string') return null;
  const m = dataUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif|bmp|avif|svg\+xml));base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!m) return null;
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (buf.length > MAX_SUMMARY_ASSET_BYTES) return null;
  return buf;
}

function collectSummaryImages(dir, rootDir, out, state) {
  if (!fs.existsSync(dir)) return;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const ent of entries) {
    if (state.count >= MAX_SUMMARY_IMPORT_FILES || state.bytes >= MAX_SUMMARY_IMPORT_TOTAL) return;
    const full = path.resolve(dir, ent.name);
    if (!full.startsWith(rootDir + path.sep)) continue;
    if (ent.isDirectory()) {
      collectSummaryImages(full, rootDir, out, state);
    } else if (ent.isFile()) {
      const ext = path.extname(ent.name).toLowerCase();
      const mime = SUMMARY_IMG_MIME[ext];
      if (!mime) continue;
      const stat = fs.statSync(full);
      if (stat.size > MAX_SUMMARY_ASSET_BYTES || state.bytes + stat.size > MAX_SUMMARY_IMPORT_TOTAL) continue;
      const buf = fs.readFileSync(full);
      const rel = path.relative(rootDir, full).split(path.sep).join('/');
      out[rel] = `data:${mime};base64,${buf.toString('base64')}`;
      state.count++;
      state.bytes += stat.size;
    }
  }
}

ipcMain.handle('summary:saveAssets', async (_e, { summaryId, assets }) => {
  const dir = safeSummaryDir(summaryId);
  if (!dir || !Array.isArray(assets)) return false;
  fs.mkdirSync(dir, { recursive: true });
  for (const item of assets.slice(0, MAX_SUMMARY_IMPORT_FILES)) {
    const safe = safeSummaryAssetPath(dir, item?.relPath);
    if (!safe) continue;
    const buf = parseDataUrlImage(item?.dataUrl);
    if (!buf) continue;
    fs.mkdirSync(path.dirname(safe.full), { recursive: true });
    fs.writeFileSync(safe.full, buf);
  }
  return true;
});

ipcMain.handle('summary:loadAssets', async (_e, summaryId) => {
  const dir = safeSummaryDir(summaryId);
  if (!dir || !fs.existsSync(dir)) return {};
  const out = {};
  collectSummaryImages(dir, dir, out, { count: 0, bytes: 0 });
  return out;
});

ipcMain.handle('summary:loadAllAssets', async () => {
  const root = path.resolve(summariesDir());
  if (!fs.existsSync(root)) return {};
  const result = {};
  const state = { count: 0, bytes: 0 };
  for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
    if (!ent.isDirectory() || !VALID_SUMMARY_ID.test(ent.name)) continue;
    const dir = safeSummaryDir(ent.name);
    if (!dir) continue;
    const map = {};
    collectSummaryImages(dir, dir, map, state);
    if (Object.keys(map).length) result[ent.name] = map;
  }
  return result;
});

ipcMain.handle('summary:restoreAllAssets', async (_e, allAssets) => {
  if (!allAssets || typeof allAssets !== 'object') return false;
  const root = path.resolve(summariesDir());
  fs.mkdirSync(root, { recursive: true });
  for (const [summaryId, map] of Object.entries(allAssets)) {
    const dir = safeSummaryDir(summaryId);
    if (!dir || !map || typeof map !== 'object') continue;
    fs.mkdirSync(dir, { recursive: true });
    for (const [relPath, dataUrl] of Object.entries(map)) {
      const safe = safeSummaryAssetPath(dir, relPath);
      if (!safe) continue;
      const buf = parseDataUrlImage(dataUrl);
      if (!buf) continue;
      fs.mkdirSync(path.dirname(safe.full), { recursive: true });
      fs.writeFileSync(safe.full, buf);
    }
  }
  return true;
});

ipcMain.handle('summary:deleteAssets', async (_e, summaryId) => {
  const dir = safeSummaryDir(summaryId);
  if (!dir) return false;
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  return true;
});

ipcMain.handle('summary:pickImages', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Adicionar imagens ao resumo',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Imagens', extensions: ['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }],
  });
  if (r.canceled) return [];
  const out = [];
  for (const p of r.filePaths) {
    const ext = path.extname(p).toLowerCase();
    const mime = SUMMARY_IMG_MIME[ext];
    if (!mime) continue;
    const stat = fs.statSync(p);
    if (!stat.isFile() || stat.size > MAX_SUMMARY_ASSET_BYTES) continue;
    const baseName = path.basename(p).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    const buf = fs.readFileSync(p);
    out.push({ relPath: `imagens/${baseName}`, dataUrl: `data:${mime};base64,${buf.toString('base64')}` });
  }
  return out;
});

function findMarkdownInDir(dir, rootDir, depth = 0) {
  if (depth > 4) return null;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const mdFile = entries.find((e) => e.isFile() && /\.md$/i.test(e.name));
  if (mdFile) {
    const full = path.resolve(dir, mdFile.name);
    if (full.startsWith(rootDir + path.sep) || full === rootDir) return full;
  }
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue;
    const sub = path.resolve(dir, e.name);
    if (!sub.startsWith(rootDir + path.sep)) continue;
    const found = findMarkdownInDir(sub, rootDir, depth + 1);
    if (found) return found;
  }
  return null;
}

ipcMain.handle('summary:pickImport', async (_e, kind) => {
  if (kind === 'folder') {
    const r = await dialog.showOpenDialog(win, {
      title: 'Importar pasta de resumo (.md e imagens)',
      properties: ['openDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const folder = path.resolve(r.filePaths[0]);
    const mdPath = findMarkdownInDir(folder, folder);
    if (!mdPath) return { error: 'Nenhum arquivo .md encontrado nessa pasta.' };
    const mdDir = path.dirname(mdPath);
    const markdown = fs.readFileSync(mdPath, 'utf8');
    const map = {};
    collectSummaryImages(mdDir, mdDir, map, { count: 0, bytes: 0 });
    return {
      kind: 'parsed',
      fileName: path.basename(mdPath),
      markdown,
      assets: Object.entries(map).map(([relPath, dataUrl]) => ({ relPath, dataUrl })),
    };
  }

  const r = await dialog.showOpenDialog(win, {
    title: 'Importar resumo (.md ou .zip)',
    properties: ['openFile'],
    filters: [{ name: 'Resumo (.md ou .zip)', extensions: ['md', 'zip'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = path.resolve(r.filePaths[0]);
  if (/\.zip$/i.test(p)) {
    const stat = fs.statSync(p);
    if (stat.size > MAX_SUMMARY_IMPORT_TOTAL) return { error: 'Arquivo .zip muito grande (limite de 50 MB).' };
    return { kind: 'zip', fileName: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)) };
  }
  const markdown = fs.readFileSync(p, 'utf8');
  const mdDir = path.dirname(p);
  const imgDir = path.resolve(mdDir, 'imagens');
  const map = {};
  if (imgDir.startsWith(mdDir + path.sep) && fs.existsSync(imgDir) && fs.statSync(imgDir).isDirectory()) {
    collectSummaryImages(imgDir, mdDir, map, { count: 0, bytes: 0 });
  }
  return {
    kind: 'parsed',
    fileName: path.basename(p),
    markdown,
    assets: Object.entries(map).map(([relPath, dataUrl]) => ({ relPath, dataUrl })),
  };
});

const MAX_SUMMARY_BATCH_COUNT = 200;
const MAX_SUMMARY_BATCH_BYTES = 150 * 1024 * 1024;
const MAX_SUMMARY_BATCH_FILES = 600;

function findAllMarkdownInDir(dir, rootDir, out, depth = 0) {
  if (depth > 6 || out.length >= MAX_SUMMARY_BATCH_COUNT) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const e of entries) {
    if (out.length >= MAX_SUMMARY_BATCH_COUNT) break;
    if (e.name.startsWith('.') || e.name === '__MACOSX') continue;
    const full = path.resolve(dir, e.name);
    if (!full.startsWith(rootDir + path.sep)) continue;
    if (e.isDirectory()) {
      findAllMarkdownInDir(full, rootDir, out, depth + 1);
    } else if (e.isFile() && /\.md$/i.test(e.name)) {
      out.push(full);
    }
  }
}

function collectScopedSummaryImages(dir, baseDir, excludedDirs, out, stats, depth = 0) {
  if (depth > 4 || stats.count >= MAX_SUMMARY_BATCH_FILES || stats.bytes >= MAX_SUMMARY_BATCH_BYTES) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (stats.count >= MAX_SUMMARY_BATCH_FILES || stats.bytes >= MAX_SUMMARY_BATCH_BYTES) break;
    if (e.name.startsWith('.') || e.name === '__MACOSX') continue;
    const full = path.resolve(dir, e.name);
    if (!full.startsWith(baseDir + path.sep)) continue;
    if (e.isDirectory()) {
      // Não invade subpastas que pertencem a (ou contêm) outro resumo
      if (excludedDirs.has(full) || [...excludedDirs].some((ex) => ex.startsWith(full + path.sep))) continue;
      collectScopedSummaryImages(full, baseDir, excludedDirs, out, stats, depth + 1);
    } else if (e.isFile()) {
      const ext = path.extname(e.name).toLowerCase();
      const mime = SUMMARY_IMG_MIME[ext];
      if (!mime) continue;
      const stat = fs.statSync(full);
      if (stat.size > MAX_SUMMARY_ASSET_BYTES || stats.bytes + stat.size > MAX_SUMMARY_BATCH_BYTES) continue;
      const rel = path.relative(baseDir, full).replace(/\\/g, '/');
      if (!rel || rel.startsWith('..')) continue;
      const buf = fs.readFileSync(full);
      stats.bytes += buf.length;
      stats.count += 1;
      out[rel] = `data:${mime};base64,${buf.toString('base64')}`;
    }
  }
}

ipcMain.handle('summary:pickImportBatch', async (_e, kind) => {
  if (kind === 'folder') {
    const r = await dialog.showOpenDialog(win, {
      title: 'Importar vários resumos (pasta com subpastas)',
      properties: ['openDirectory'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const folder = path.resolve(r.filePaths[0]);
    const found = [];
    findAllMarkdownInDir(folder, folder, found);
    if (!found.length) return { error: 'Nenhum arquivo .md encontrado nessa pasta ou nas subpastas.' };

    // Ignora um README.md solto na raiz se houver outros .md nas subpastas
    const hasSubfolderMd = found.some((p) => path.dirname(p) !== folder);
    const mdFiles = hasSubfolderMd
      ? found.filter((p) => !(path.dirname(p) === folder && /^readme\.md$/i.test(path.basename(p))))
      : found;

    const mdDirs = new Set(mdFiles.map((p) => path.dirname(p)));
    const items = [];
    const stats = { count: 0, bytes: 0 };

    for (const mdPath of mdFiles) {
      const mdDir = path.dirname(mdPath);
      const excludedDirs = new Set([...mdDirs].filter((d) => d !== mdDir));
      const map = {};
      collectScopedSummaryImages(mdDir, mdDir, excludedDirs, map, stats);
      const markdown = fs.readFileSync(mdPath, 'utf8');
      const folderName = mdDir !== folder ? path.basename(mdDir) : undefined;
      items.push({
        fileName: path.basename(mdPath),
        folderName,
        markdown,
        assets: Object.entries(map).map(([relPath, dataUrl]) => ({ relPath, dataUrl })),
      });
    }
    return { kind: 'parsed', sourceName: path.basename(folder), items };
  }

  const r = await dialog.showOpenDialog(win, {
    title: 'Importar vários resumos (.zip com subpastas)',
    properties: ['openFile'],
    filters: [{ name: 'Arquivo compactado (.zip)', extensions: ['zip'] }],
  });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = path.resolve(r.filePaths[0]);
  const stat = fs.statSync(p);
  if (stat.size > MAX_SUMMARY_BATCH_BYTES) return { error: 'Arquivo .zip muito grande (limite de 150 MB).' };
  return { kind: 'zip', fileName: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)) };
});

ipcMain.handle('summary:writeExport', async (_e, { defaultName, ext, bytes, text }) => {
  const isZip = ext === 'zip' && bytes;
  const r = await dialog.showSaveDialog(win, {
    title: isZip ? 'Exportar resumo com imagens' : 'Exportar resumo (.md)',
    defaultPath: path.join(app.getPath('documents'), `${defaultName}.${isZip ? 'zip' : 'md'}`),
    filters: isZip
      ? [{ name: 'Resumo com imagens (.zip)', extensions: ['zip'] }]
      : [{ name: 'Markdown (.md)', extensions: ['md'] }],
  });
  if (r.canceled || !r.filePath) return false;
  if (isZip) fs.writeFileSync(r.filePath, Buffer.from(bytes));
  else fs.writeFileSync(r.filePath, String(text || ''), 'utf8');
  return true;
});

let webForwardedShortcuts = [
  { ctrl: true, alt: false, shift: false, key: 'K' },
  { ctrl: true, alt: false, shift: false, key: '\\' },
  { ctrl: true, alt: false, shift: false, key: '1' },
  { ctrl: true, alt: false, shift: false, key: '2' },
  { ctrl: true, alt: false, shift: false, key: '3' },
  { ctrl: true, alt: false, shift: false, key: '4' },
  { ctrl: true, alt: false, shift: false, key: '5' },
  { ctrl: true, alt: false, shift: false, key: '6' },
  { ctrl: true, alt: false, shift: false, key: '7' },
  { ctrl: true, alt: false, shift: false, key: ',' },
  { ctrl: true, alt: false, shift: false, key: 'T' },
  { ctrl: true, alt: false, shift: false, key: 'W' },
  { ctrl: true, alt: false, shift: true, key: 'T' },
  { ctrl: true, alt: false, shift: false, key: 'Tab' },
  { ctrl: true, alt: false, shift: true, key: 'Tab' },
  { ctrl: true, alt: false, shift: false, key: 'L' },
  { ctrl: true, alt: false, shift: false, key: 'R' },
];

function normalizeMainWebKey(input) {
  const rawKey = String(input.key || '');
  const code = String(input.code || '');
  if (!rawKey && !code) return null;
  if (code === 'Space') return 'Space';
  if (code === 'NumpadAdd' || code === 'Equal') return '+';
  if (code === 'NumpadSubtract' || code === 'Minus') return '-';
  if (code === 'NumpadEnter') return 'Enter';
  if (code === 'IntlBackslash' || (code === 'Backslash' && rawKey !== ']' && rawKey !== '}')) return '\\';
  const dig = /^Digit([0-9])$/.exec(code) || /^Numpad([0-9])$/.exec(code);
  if (dig) return dig[1];
  const low = rawKey.trim().toLowerCase();
  if (rawKey === ' ' || low === 'space' || low === 'spacebar') return 'Space';
  if (low === 'tab') return 'Tab';
  if (low === 'enter' || low === 'return') return 'Enter';
  if (low === 'esc' || low === 'escape') return 'Escape';
  if (low === 'backspace') return 'Backspace';
  if (low === 'delete' || low === 'del') return 'Delete';
  if (low === 'arrowup' || low === 'up') return 'ArrowUp';
  if (low === 'arrowdown' || low === 'down') return 'ArrowDown';
  if (low === 'arrowleft' || low === 'left') return 'ArrowLeft';
  if (low === 'arrowright' || low === 'right') return 'ArrowRight';
  if (/^f([1-9]|1[0-2])$/i.test(rawKey.trim())) return rawKey.trim().toUpperCase();
  if (rawKey.trim().length === 1) return rawKey.trim().toUpperCase();
  return rawKey.trim() ? rawKey.trim().charAt(0).toUpperCase() + rawKey.trim().slice(1) : null;
}

ipcMain.on('web:syncShortcuts', (_e, list) => {
  if (!Array.isArray(list)) return;
  webForwardedShortcuts = list
    .filter((it) => it && typeof it.key === 'string' && it.key.trim())
    .slice(0, 80)
    .map((it) => ({
      ctrl: Boolean(it.ctrl),
      alt: Boolean(it.alt),
      shift: Boolean(it.shift),
      key: String(it.key),
    }));
});

/* ---------- PDFs ---------- */
const crypto = require('crypto');
const notesDir = () => path.join(dataDir(), 'pdf-anotacoes');
const backupDir = () => path.join(dataDir(), 'pdf-backups');
const keyFor = (p) => crypto.createHash('sha1').update(path.resolve(p).toLowerCase()).digest('hex');

const isPdfPath = (p) => typeof p === 'string' && /\.pdf$/i.test(p.trim());

ipcMain.handle('pdf:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Abrir PDF', properties: ['openFile', 'multiSelections'], filters: [{ name: 'PDF', extensions: ['pdf'] }] });
  if (r.canceled) return [];
  return r.filePaths.map((p) => ({ path: p, name: path.basename(p).replace(/\.pdf$/i, '') }));
});
ipcMain.handle('pdf:read', async (_e, p) => {
  if (!isPdfPath(p)) return { ok: false, error: 'Apenas arquivos .pdf são permitidos.' };
  try {
    const stat = fs.statSync(p);
    if (!stat.isFile()) return { ok: false, error: 'O caminho selecionado não é um arquivo PDF válido.' };
    const buf = fs.readFileSync(p);
    return { ok: true, data: new Uint8Array(buf), mtime: stat.mtimeMs };
  } catch (e) {
    return { ok: false, error: e.code === 'ENOENT' ? 'Arquivo não encontrado. Ele pode ter sido movido ou apagado.' : String(e.message || e) };
  }
});
ipcMain.handle('pdf:exists', async (_e, p) => (isPdfPath(p) ? fs.existsSync(p) : false));
ipcMain.handle('pdf:notes:get', async (_e, p) => {
  try { return JSON.parse(fs.readFileSync(path.join(notesDir(), keyFor(p) + '.json'), 'utf8')); } catch { return null; }
});
ipcMain.handle('pdf:notes:set', async (_e, p, notes) => {
  fs.mkdirSync(notesDir(), { recursive: true });
  const f = path.join(notesDir(), keyFor(p) + '.json');
  if (!notes || !notes.length) { try { fs.unlinkSync(f); } catch {} return true; }
  atomicWrite(f, JSON.stringify(notes));
  return true;
});
ipcMain.on('pdf:notes:setSync', (e, p, notes) => {
  try {
    fs.mkdirSync(notesDir(), { recursive: true });
    const f = path.join(notesDir(), keyFor(p) + '.json');
    if (!notes || !notes.length) { try { fs.unlinkSync(f); } catch {} } else atomicWrite(f, JSON.stringify(notes));
    e.returnValue = true;
  } catch { e.returnValue = false; }
});
// Grava o PDF anotado. mode 'overwrite' guarda antes uma cópia do original (mantém até 5 por arquivo).
ipcMain.handle('pdf:save', async (_e, { path: p, data, mode }) => {
  if (!isPdfPath(p)) return { ok: false, error: 'Apenas arquivos .pdf são permitidos.' };
  try {
    let target = p;
    if (mode === 'copy') {
      const r = await dialog.showSaveDialog(win, { title: 'Salvar cópia anotada', defaultPath: p.replace(/\.pdf$/i, '') + ' (anotado).pdf', filters: [{ name: 'PDF', extensions: ['pdf'] }] });
      if (r.canceled || !r.filePath) return { ok: false, canceled: true };
      target = r.filePath;
      if (!isPdfPath(target)) return { ok: false, error: 'Apenas arquivos .pdf são permitidos.' };
    } else if (fs.existsSync(p)) {
      const bdir = path.join(backupDir(), keyFor(p));
      fs.mkdirSync(bdir, { recursive: true });
      const base = path.basename(p, path.extname(p));
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      fs.copyFileSync(p, path.join(bdir, `${base} ${stamp}.pdf`));
      try {
        const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const backupRe = new RegExp(`^${escapedBase} \\d{4}-\\d{2}-\\d{2}T\\d{2}-\\d{2}-\\d{2}\\.pdf$`);
        const old = fs.readdirSync(bdir).filter((f) => backupRe.test(f)).sort();
        for (const extra of old.slice(0, Math.max(0, old.length - 5))) {
          try { fs.unlinkSync(path.join(bdir, extra)); } catch {}
        }
      } catch {}
    }
    atomicWrite(target, Buffer.from(data));
    return { ok: true, path: target };
  } catch (e) {
    return { ok: false, error: e.code === 'EBUSY' || e.code === 'EPERM' ? 'O arquivo está aberto em outro programa. Feche-o e tente de novo.' : String(e.message || e) };
  }
});
ipcMain.handle('pdf:reveal', async (_e, p) => { shell.showItemInFolder(p); return true; });

/* ---------- Áudio e playlists ---------- */
const AUDIO_EXTS = ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac', 'opus', 'webm'];
const AUDIO_MIME = {
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.flac': 'audio/flac', '.aac': 'audio/aac', '.opus': 'audio/opus', '.webm': 'audio/webm',
};
ipcMain.handle('audio:pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Adicionar músicas',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Áudio', extensions: AUDIO_EXTS }],
  });
  if (r.canceled) return [];
  return r.filePaths.map((p) => ({ path: p, name: path.basename(p).replace(/\.[^.]+$/, '') }));
});
ipcMain.handle('audio:read', async (_e, p) => {
  try {
    const ext = path.extname(p).toLowerCase();
    const mime = AUDIO_MIME[ext];
    if (!mime) return { ok: false, error: 'Formato de áudio não suportado.' };
    const stat = fs.statSync(p);
    if (!stat.isFile()) return { ok: false, error: 'Arquivo de áudio inválido.' };
    const buf = fs.readFileSync(p);
    return { ok: true, data: new Uint8Array(buf), mime };
  } catch (e) {
    return { ok: false, error: e.code === 'ENOENT' ? 'Arquivo de áudio não encontrado. Ele pode ter sido movido ou apagado.' : String(e.message || e) };
  }
});
ipcMain.handle('audio:youtubeMeta', async (_e, videoId) => {
  try {
    if (!/^[a-zA-Z0-9_-]{11}$/.test(String(videoId || ''))) return null;
    const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
    const res = await net.fetch(url, { headers: { 'User-Agent': CHROME_UA() } });
    if (!res.ok) return null;
    const j = await res.json();
    return typeof j?.title === 'string' && j.title.trim() ? j.title.trim() : null;
  } catch {
    return null;
  }
});

/* ---------- Videoaulas locais (streaming seguro via vertice-video://) e YouTube ---------- */
const VIDEO_EXTS = ['mp4', 'm4v', 'webm', 'mkv', 'mov', 'ogv', 'avi'];
const VIDEO_MIME = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mov': 'video/quicktime',
  '.ogv': 'video/ogg',
  '.avi': 'video/x-msvideo',
};
const allowedVideoPaths = new Set();
const normalizeVideoPath = (p) => {
  try { return path.resolve(String(p || '')).toLowerCase(); } catch { return ''; }
};
function isVideoPath(p) {
  if (typeof p !== 'string' || !p.trim()) return false;
  return Boolean(VIDEO_MIME[path.extname(p.trim()).toLowerCase()]);
}
function registerAllowedVideoPath(p) {
  if (!isVideoPath(p)) return false;
  allowedVideoPaths.add(normalizeVideoPath(p));
  return true;
}

function registerVideoProtocol() {
  protocol.handle('vertice-video', (request) => {
    try {
      const u = new URL(request.url);
      const rawPath = u.searchParams.get('p') || '';
      if (!isVideoPath(rawPath)) return new Response('Formato não suportado.', { status: 403 });
      const resolved = path.resolve(rawPath);
      if (!allowedVideoPaths.has(resolved.toLowerCase())) {
        return new Response('Acesso não autorizado.', { status: 403 });
      }
      const stat = fs.statSync(resolved);
      if (!stat.isFile()) return new Response('Arquivo inválido.', { status: 404 });
      const fileSize = stat.size;
      const mime = VIDEO_MIME[path.extname(resolved).toLowerCase()] || 'video/mp4';
      if (fileSize === 0) {
        return new Response(null, { status: 200, headers: { 'Accept-Ranges': 'bytes', 'Content-Length': '0', 'Content-Type': mime } });
      }
      const range = request.headers.get('range');

      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
        if (!m || (!m[1] && !m[2])) {
          return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${fileSize}` } });
        }
        let start = 0;
        let end = fileSize - 1;
        if (!m[1] && m[2]) {
          // Suffix range (ex.: bytes=-500 → últimos 500 bytes, comum para átomo moov de MP4)
          const suffix = parseInt(m[2], 10);
          if (!Number.isFinite(suffix) || suffix <= 0) {
            return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${fileSize}` } });
          }
          start = Math.max(0, fileSize - suffix);
          end = fileSize - 1;
        } else {
          start = parseInt(m[1], 10);
          end = m[2] ? Math.min(parseInt(m[2], 10), fileSize - 1) : fileSize - 1;
        }
        if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start > end || start >= fileSize) {
          return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${fileSize}` } });
        }
        const chunkSize = end - start + 1;
        const stream = fs.createReadStream(resolved, { start, end });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          headers: {
            'Content-Range': `bytes ${start}-${end}/${fileSize}`,
            'Accept-Ranges': 'bytes',
            'Content-Length': String(chunkSize),
            'Content-Type': mime,
          },
        });
      }

      const stream = fs.createReadStream(resolved);
      return new Response(Readable.toWeb(stream), {
        status: 200,
        headers: {
          'Accept-Ranges': 'bytes',
          'Content-Length': String(fileSize),
          'Content-Type': mime,
        },
      });
    } catch {
      return new Response('Arquivo não encontrado.', { status: 404 });
    }
  });
}

ipcMain.handle('video:pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Adicionar videoaulas',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Vídeos', extensions: VIDEO_EXTS }],
  });
  if (r.canceled) return [];
  const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
  return [...r.filePaths]
    .sort((a, b) => collator.compare(path.basename(a), path.basename(b)))
    .map((p) => {
      registerAllowedVideoPath(p);
      return { path: p, name: path.basename(p).replace(/\.[^.]+$/, '') };
    });
});

ipcMain.handle('video:pickFolder', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Importar pasta de videoaulas',
    properties: ['openDirectory'],
  });
  if (r.canceled || !r.filePaths[0]) return [];
  const root = r.filePaths[0];
  const collator = new Intl.Collator('pt-BR', { numeric: true, sensitivity: 'base' });
  const found = [];
  const walk = (dir, depth = 0) => {
    if (depth > 3 || found.length >= 200) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => collator.compare(a.name, b.name));
    for (const ent of entries) {
      if (found.length >= 200) break;
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full, depth + 1);
      else if (ent.isFile() && isVideoPath(full)) {
        registerAllowedVideoPath(full);
        found.push({ path: full, name: ent.name.replace(/\.[^.]+$/, '') });
      }
    }
  };
  walk(root);
  return found;
});

ipcMain.handle('video:register', async (_e, paths) => {
  if (!Array.isArray(paths)) return false;
  for (const p of paths) {
    if (typeof p === 'string') registerAllowedVideoPath(p);
  }
  return true;
});

ipcMain.handle('video:exists', async (_e, p) => (isVideoPath(p) ? fs.existsSync(p) : false));

ipcMain.handle('video:openExternal', async (_e, p) => {
  if (!isVideoPath(p) || !fs.existsSync(p)) return false;
  const err = await shell.openPath(p);
  return !err;
});

ipcMain.handle('video:reveal', async (_e, p) => {
  if (!isVideoPath(p)) return false;
  shell.showItemInFolder(p);
  return true;
});

ipcMain.handle('video:youtubePlaylist', async (_e, listId) => {
  try {
    if (!/^[a-zA-Z0-9_-]{10,}$/.test(String(listId || ''))) return [];
    const url = `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`;
    const res = await net.fetch(url, { headers: { 'User-Agent': CHROME_UA(), 'Accept-Language': 'pt-BR,pt;q=0.9' } });
    if (!res.ok) return [];
    const html = await res.text();
    const m = html.match(/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
    if (!m) return [];
    const json = JSON.parse(m[1]);
    const items = [];
    const seen = new Set();
    const walk = (node) => {
      if (!node || typeof node !== 'object' || items.length >= 120) return;
      if (node.playlistVideoRenderer && typeof node.playlistVideoRenderer.videoId === 'string') {
        const vr = node.playlistVideoRenderer;
        const id = vr.videoId;
        if (/^[a-zA-Z0-9_-]{11}$/.test(id) && !seen.has(id)) {
          seen.add(id);
          const title =
            vr.title?.runs?.map((r) => r.text).join('') ||
            vr.title?.simpleText ||
            `Aula ${items.length + 1}`;
          items.push({ videoId: id, title: title.trim() });
        }
        return;
      }
      if (Array.isArray(node)) {
        for (const el of node) walk(el);
      } else {
        for (const val of Object.values(node)) walk(val);
      }
    };
    walk(json);
    return items;
  } catch {
    return [];
  }
});

/* ---------- Notícias (PCI Concursos) ---------- */
const {
  PCI_REGIONS: REGIONS,
  parsePciPublished,
  newsSortTimestamp,
  extractPciDates,
  parsePciAnchors,
} = require('./pci.cjs');
const PCI = process.env.VERTICE_PCI_URL || 'https://www.pciconcursos.com.br';

async function fetchHtml(url) {
  const res = await net.fetch(url, { headers: { 'User-Agent': CHROME_UA(), 'Accept-Language': 'pt-BR,pt;q=0.9' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  const type = (res.headers.get('content-type') || '').toLowerCase();
  let charset = (type.match(/charset=([\w-]+)/) || [])[1];
  if (!charset) { const head = buf.subarray(0, 3000).toString('latin1'); charset = (head.match(/charset=["']?([\w-]+)/i) || [])[1]; }
  charset = (charset || 'utf-8').toLowerCase();
  try { return new TextDecoder(charset === 'iso-8859-1' ? 'windows-1252' : charset).decode(buf); } catch { return buf.toString('utf8'); }
}

const pciMeta = new Map(); // slug -> { date?: string, time?: string, publishedAt?: number }
let pciMetaLoaded = false;
const pciMetaFile = () => path.join(dataDir(), 'pci-news-meta.json');

function loadPciMeta() {
  if (pciMetaLoaded) return;
  pciMetaLoaded = true;
  try {
    if (!fs.existsSync(pciMetaFile())) return;
    const raw = JSON.parse(fs.readFileSync(pciMetaFile(), 'utf8'));
    if (raw && typeof raw === 'object') {
      for (const [slug, val] of Object.entries(raw)) {
        if (!val || typeof val !== 'object') continue;
        pciMeta.set(slug, {
          date: typeof val.date === 'string' ? val.date : undefined,
          time: typeof val.time === 'string' ? val.time : undefined,
          publishedAt: typeof val.publishedAt === 'number' && Number.isFinite(val.publishedAt) ? val.publishedAt : undefined,
        });
      }
    }
  } catch {}
}

function savePciMeta() {
  try {
    const entries = [...pciMeta.entries()];
    const trimmed = entries.length > 3000 ? entries.slice(-3000) : entries;
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(pciMetaFile(), JSON.stringify(Object.fromEntries(trimmed)));
  } catch {}
}

function setPciMeta(slug, patch) {
  const prev = pciMeta.get(slug) || {};
  const next = {
    date: patch.date || prev.date,
    time: patch.time || prev.time,
    publishedAt: patch.publishedAt || prev.publishedAt,
  };
  const changed = next.date !== prev.date || next.time !== prev.time || next.publishedAt !== prev.publishedAt;
  if (changed) {
    pciMeta.delete(slug);
    pciMeta.set(slug, next);
  }
  return changed;
}

function collectPciDates(html, dateById) {
  let dirty = false;
  const extracted = extractPciDates(html);
  for (const [slug, d] of extracted.dateBySlug.entries()) {
    if (!pciMeta.get(slug)?.date && setPciMeta(slug, { date: d })) dirty = true;
  }
  if (dateById) {
    for (const [id, d] of extracted.dateById.entries()) {
      if (!dateById.has(id)) dateById.set(id, d);
    }
  }
  return dirty;
}

async function fetchArticlePublished(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const res = await net.fetch(url, {
      headers: { 'User-Agent': CHROME_UA(), 'Accept-Language': 'pt-BR,pt;q=0.9' },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    if (!res.body || typeof res.body.getReader !== 'function') {
      const html = await res.text();
      return parsePciPublished(html);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let text = '';
    let bytes = 0;
    try {
      while (bytes < 49152) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        text += decoder.decode(value, { stream: true });
        const found = parsePciPublished(text);
        if (found) {
          reader.cancel().catch(() => {});
          return found;
        }
      }
    } finally {
      reader.cancel().catch(() => {});
    }
    return parsePciPublished(text);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

ipcMain.handle('news:pci', async (_e, region) => {
  try {
    loadPciMeta();
    let metaDirty = false;
    const dateById = new Map();
    const isRegion = REGIONS.includes(region);
    const htmlList = [];

    if (isRegion) {
      const [regHtml, mainHtml] = await Promise.all([
        fetchHtml(`${PCI}/noticias/${region}/`),
        fetchHtml(`${PCI}/noticias/`).catch(() => ''),
      ]);
      if (mainHtml && collectPciDates(mainHtml, dateById)) metaDirty = true;
      if (collectPciDates(regHtml, dateById)) metaDirty = true;
      htmlList.push(regHtml);
    } else {
      const mainHtml = await fetchHtml(`${PCI}/noticias/`);
      if (collectPciDates(mainHtml, dateById)) metaDirty = true;
      htmlList.push(mainHtml);
      // O PCI passou a proteger os links recentes de /noticias/ com data-noticia + Turnstile;
      // as páginas regionais continuam servindo os links diretos de todas as notícias recentes.
      const hasGatedLinks = /\bdata-noticia=["']\d+["']/i.test(mainHtml);
      if (hasGatedLinks) {
        const regHtmls = await Promise.all(
          REGIONS.map((r) => fetchHtml(`${PCI}/noticias/${r}/`).catch(() => '')),
        );
        for (const h of regHtmls) {
          if (h) htmlList.push(h);
        }
      }
    }

    const icons = new Map();
    const iconUrlSet = new Set();
    for (const html of htmlList) {
      for (const m of html.matchAll(/href=["']((?:https?:\/\/[^"']*)?\/icons\?[^"']+)["']/gi)) {
        iconUrlSet.add(m[1].replace(/&amp;/g, '&'));
      }
    }
    await Promise.all([...iconUrlSet].map(async (u) => {
      try {
        const full = u.startsWith('http') ? u : `${PCI}${u}`;
        const css = await fetchHtml(full);
        for (const m of css.matchAll(/\.n(\d+)\s*\{\s*background-image:\s*url\(['"]?([^'")]+)['"]?\)/gi)) {
          icons.set(m[1], m[2]);
        }
      } catch {}
    }));

    const allItems = parsePciAnchors(htmlList, { baseUrl: PCI, icons, dateById, metaMap: pciMeta });
    if (!allItems.length) return { ok: false, error: 'parse' };

    // Prioriza sempre os IDs mais novos antes de limitar a 120 (nas páginas regionais os links vêm agrupados por estado)
    allItems.sort((a, b) => {
      const idDiff = (Number(b.id) || 0) - (Number(a.id) || 0);
      if (idDiff !== 0) return idDiff;
      return newsSortTimestamp(b) - newsSortTimestamp(a);
    });
    const items = allItems.slice(0, 120);

    const missing = items.filter((i) => !i.date || !i.time || !i.publishedAt);
    if (missing.length) {
      let cursor = 0;
      const concurrency = Math.min(12, missing.length);
      await Promise.all(Array.from({ length: concurrency }, async () => {
        while (cursor < missing.length) {
          const it = missing[cursor++];
          const pub = await fetchArticlePublished(it.url);
          if (pub) {
            it.date = pub.date;
            if (pub.time) it.time = pub.time;
            if (pub.publishedAt) it.publishedAt = pub.publishedAt;
            if (setPciMeta(it.slug, pub)) metaDirty = true;
          }
        }
      }));
    }

    if (metaDirty) savePciMeta();

    items.sort((a, b) => {
      const diff = newsSortTimestamp(b) - newsSortTimestamp(a);
      if (diff !== 0) return diff;
      return (Number(b.id) || 0) - (Number(a.id) || 0);
    });

    return { ok: true, items: items.map(({ slug, ...rest }) => rest), fetchedAt: Date.now() };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e) };
  }
});

/* ---------- Atualização automática (GitHub Releases) ---------- */
const { spawn } = require('child_process');
const { fetchLatestRelease, newer } = require('./updater.cjs');
const UPDATE_REPO = process.env.VERTICE_UPDATE_REPO || (() => { try { return require('../package.json').vertice.updateRepo; } catch { return ''; } })();
const UPDATE_API = process.env.VERTICE_UPDATE_API || 'https://api.github.com';
const RELEASE_PAGE_URL = /^[\w.-]+\/[\w.-]+$/.test(UPDATE_REPO) ? `https://github.com/${UPDATE_REPO}/releases/latest` : '';
const updatesEnabled = () => (!!process.env.VERTICE_UPDATE_API || app.isPackaged) && (process.platform === 'win32' || !!process.env.VERTICE_UPDATE_API) && /^[\w.-]+\/[\w.-]+$/.test(UPDATE_REPO) && !UPDATE_REPO.startsWith('OWNER/');
let update = { state: 'idle', version: null, notes: '', progress: 0, file: null, error: null, checkedAt: 0 };
const APP_VERSION = (() => { try { return require('../package.json').version; } catch { return app.getVersion(); } })();
const sendUpdate = () => BrowserWindow.getAllWindows().forEach((w) => { if (!w.isDestroyed()) w.webContents.send('update:state', { ...update, current: APP_VERSION, releaseUrl: RELEASE_PAGE_URL }); });

async function checkForUpdate(manual) {
  if (!updatesEnabled()) { if (manual) { update = { ...update, state: 'disabled' }; sendUpdate(); } return; }
  if (update.state === 'downloading' || update.state === 'ready') { sendUpdate(); return; }
  update = { ...update, state: 'checking', error: null }; if (manual) sendUpdate();
  let tmp = '';
  let out = null;
  try {
    const rel = await fetchLatestRelease({
      fetchImpl: (...args) => net.fetch(...args),
      repo: UPDATE_REPO,
      appVersion: APP_VERSION,
      apiBase: UPDATE_API,
      customApi: !!process.env.VERTICE_UPDATE_API,
    });
    update.checkedAt = Date.now();
    const asset = rel.asset;
    if (!newer(rel.tag || rel.version, APP_VERSION) || !asset || !asset.url) { update = { ...update, state: 'latest' }; sendUpdate(); return; }
    update = { ...update, state: 'downloading', version: rel.version || String(rel.tag || '').replace(/^v/i, ''), notes: String(rel.notes || '').slice(0, 2000), progress: 0 };
    sendUpdate();
    const target = path.join(app.getPath('temp'), path.basename(asset.name));
    if (asset.size > 0 && fs.existsSync(target) && fs.statSync(target).size === asset.size) { update = { ...update, state: 'ready', file: target, progress: 1 }; sendUpdate(); return; }
    const dl = await net.fetch(asset.url, { headers: { 'User-Agent': `Vertice-App/${APP_VERSION}` }, redirect: 'follow' });
    if (!dl.ok || !dl.body) throw new Error('Falha ao baixar a atualização.');
    const headerSize = Number((dl.headers && dl.headers.get && dl.headers.get('content-length')) || 0);
    const totalSize = asset.size || (Number.isFinite(headerSize) && headerSize > 0 ? headerSize : 0);
    tmp = target + '.part';
    out = fs.createWriteStream(tmp);
    const reader = dl.body.getReader();
    let got = 0, lastSent = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      got += value.length;
      if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
      if (Date.now() - lastSent > 400) { lastSent = Date.now(); update.progress = totalSize ? Math.min(1, got / totalSize) : 0; sendUpdate(); }
    }
    await new Promise((r) => out.end(r));
    out = null;
    if (totalSize && fs.statSync(tmp).size !== totalSize) { fs.unlinkSync(tmp); throw new Error('Download incompleto. Tentaremos de novo mais tarde.'); }
    fs.renameSync(tmp, target);
    tmp = '';
    update = { ...update, state: 'ready', file: target, progress: 1 };
    sendUpdate();
  } catch (e) {
    if (out) { try { out.destroy(); } catch {} }
    if (tmp) { try { fs.unlinkSync(tmp); } catch {} }
    update = { ...update, state: 'error', error: String((e && e.message) || e) };
    sendUpdate();
  }
}

ipcMain.handle('update:check', async () => { await checkForUpdate(true); return true; });
ipcMain.handle('update:get', async () => ({ ...update, current: APP_VERSION, enabled: updatesEnabled(), releaseUrl: RELEASE_PAGE_URL }));
ipcMain.handle('update:install', async () => {
  if (update.state !== 'ready' || !update.file || !fs.existsSync(update.file)) return false;
  // instala em silêncio e reabre o Vértice ao terminar
  spawn(update.file, ['/S', '--relaunch'], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => app.quit(), 300);
  return true;
});

app.whenReady().then(() => {
  setTimeout(() => checkForUpdate(false), 15000);
  setInterval(() => checkForUpdate(false), 6 * 3600 * 1000);
});

/* ---------- Sistema ---------- */
ipcMain.handle('notify', async (_e, { title, body }) => {
  if (Notification.isSupported()) {
    const n = new Notification({ title, body, silent: true, icon: path.join(__dirname, '..', 'build', 'icon.png') });
    n.on('click', () => { if (win && !win.isDestroyed()) { win.show(); win.focus(); } });
    n.show();
  }
  if (win && !win.isDestroyed() && !win.isFocused()) win.flashFrame(true);
  return true;
});

ipcMain.handle('external', async (_e, url) => {
  const u = normalizeUrl(url);
  if (/^(https?|mailto|tel):/i.test(u)) await shell.openExternal(u);
  return true;
});
ipcMain.handle('web:clear', async () => {
  const ses = session.fromPartition(WEB_PARTITION);
  await ses.clearStorageData();
  await ses.clearCache();
  return true;
});
ipcMain.handle('window:captureRect', async (_e, rect) => {
  if (!win || win.isDestroyed()) return null;
  try {
    const bounds = rect && Number(rect.width) > 4 && Number(rect.height) > 4
      ? {
          x: Math.max(0, Math.round(Number(rect.x) || 0)),
          y: Math.max(0, Math.round(Number(rect.y) || 0)),
          width: Math.max(1, Math.round(Number(rect.width))),
          height: Math.max(1, Math.round(Number(rect.height))),
        }
      : undefined;
    const img = await win.webContents.capturePage(bounds);
    if (!img || img.isEmpty()) return null;
    const sz = img.getSize();
    const out = sz.width > 1600 ? img.resize({ width: 1600, quality: 'good' }) : img;
    const outSz = out.getSize();
    if (outSz.width * outSz.height <= 320000) {
      return `data:image/png;base64,${out.toPNG().toString('base64')}`;
    }
    return `data:image/jpeg;base64,${out.toJPEG(90).toString('base64')}`;
  } catch {
    return null;
  }
});

const AI_WEBVIEW_HOST_RE = /^(?:www\.)?google\.[a-z.]+$|^gemini\.google\.com$/i;
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

const FIND_AI_COMPOSER_HELPERS = `
  const isVis = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 36 || r.height < 14) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && parseFloat(s.opacity || '1') > 0;
  };
  const collectAll = (root, sel, out = []) => {
    if (!root) return out;
    try {
      for (const el of root.querySelectorAll(sel)) out.push(el);
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) collectAll(el.shadowRoot, sel, out);
      }
    } catch {}
    return out;
  };
  const findComposer = () => {
    const visible = collectAll(document, 'textarea, div[contenteditable="true"], [role="textbox"][contenteditable="true"], [contenteditable=""]').filter(isVis);
    if (!visible.length) return null;
    const preferred = visible.find((el) => {
      const hint = ((el.getAttribute('placeholder') || '') + ' ' + (el.getAttribute('aria-label') || '') + ' ' + (el.getAttribute('data-placeholder') || '')).toLowerCase();
      return /pergunte|ask|digite|mensag|follow|prompt|anything|quiser|gemini/.test(hint);
    });
    if (preferred) return preferred;
    const areas = visible.filter((el) => el.tagName === 'TEXTAREA');
    return areas.length ? areas[areas.length - 1] : visible[visible.length - 1];
  };
`;

ipcMain.handle('ai:injectWebview', async (_e, payload) => {
  const body = payload && typeof payload === 'object' ? payload : {};
  const wcId = Number(body.webContentsId);
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 12000) : '';
  const rawImages = Array.isArray(body.images) ? body.images.slice(0, 4) : [];
  const autoSubmit = body.autoSubmit !== false;

  if (!Number.isInteger(wcId) || wcId <= 0) {
    return { ok: false, reason: 'invalid-target' };
  }
  const wc = webContents.fromId(wcId);
  if (!wc || wc.isDestroyed() || wc.getType() !== 'webview') {
    return { ok: false, reason: 'invalid-target' };
  }
  let hostOk = false;
  try {
    const u = new URL(wc.getURL());
    hostOk = u.protocol === 'https:' && AI_WEBVIEW_HOST_RE.test(u.hostname);
  } catch {
    hostOk = false;
  }
  if (!hostOk) {
    return { ok: false, reason: 'disallowed-url' };
  }

  const validImages = [];
  for (const dataUrl of rawImages) {
    if (typeof dataUrl !== 'string' || !DATA_URL_IMAGE_RE.test(dataUrl.trim())) continue;
    try {
      const img = nativeImage.createFromDataURL(dataUrl.trim());
      if (img && !img.isEmpty()) validImages.push(img);
    } catch {}
  }

  let prevClipText = '';
  let clipTouched = false;
  const preserveFallbackClipboard = () => {
    try {
      if (validImages.length > 0) {
        clipboard.writeImage(validImages[0]);
      } else if (text) {
        clipboard.writeText(text);
      }
    } catch {}
  };

  try {
    const found = await wc.executeJavaScript(`(() => {
      ${FIND_AI_COMPOSER_HELPERS}
      return new Promise((resolve) => {
        const deadline = Date.now() + 9000;
        const tick = () => {
          const el = findComposer();
          if (el) {
            el.scrollIntoView({ block: 'nearest' });
            el.focus();
            if (typeof el.click === 'function') el.click();
            resolve({ ok: true, tag: el.tagName });
            return;
          }
          if (Date.now() >= deadline) {
            resolve({ ok: false });
            return;
          }
          setTimeout(tick, 200);
        };
        tick();
      });
    })()`, true);

    if (!found || !found.ok || wc.isDestroyed()) {
      preserveFallbackClipboard();
      return { ok: false, reason: 'composer-not-found' };
    }

    await sleepMs(220);

    const focusComposer = async () => {
      if (wc.isDestroyed()) return false;
      try {
        wc.focus();
      } catch {}
      try {
        return await wc.executeJavaScript(`(() => {
          ${FIND_AI_COMPOSER_HELPERS}
          const el = findComposer();
          if (!el) return false;
          el.focus();
          if (typeof el.click === 'function') el.click();
          return true;
        })()`, true);
      } catch {
        return false;
      }
    };

    if (validImages.length > 0) {
      try {
        if (clipboard.availableFormats().includes('text/plain')) {
          prevClipText = clipboard.readText();
        }
      } catch {}
      clipTouched = true;
      for (const img of validImages) {
        if (wc.isDestroyed()) break;
        await focusComposer();
        clipboard.writeImage(img);
        await sleepMs(60);
        if (!wc.isDestroyed()) wc.paste();
        await sleepMs(480);
      }
    }

    if (text && !wc.isDestroyed()) {
      await focusComposer();
      await sleepMs(80);
      try {
        await wc.insertText(text);
      } catch {}
      await sleepMs(120);
      // Garante que o texto entrou mesmo se o foco tiver oscilado
      if (!wc.isDestroyed()) {
        await wc.executeJavaScript(`((txt) => {
          ${FIND_AI_COMPOSER_HELPERS}
          const el = findComposer();
          if (!el) return false;
          const current = (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') ? (el.value || '') : (el.textContent || '');
          if (current.trim().length > 0) return true;
          el.focus();
          if (el.tagName === 'TEXTAREA') {
            const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set;
            if (setter) setter.call(el, txt);
            else el.value = txt;
          } else if (el.tagName === 'INPUT') {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            if (setter) setter.call(el, txt);
            else el.value = txt;
          } else {
            el.textContent = txt;
          }
          el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: txt }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })(${JSON.stringify(text)})`, true);
      }
    }

    let submitted = false;
    if (autoSubmit && !wc.isDestroyed()) {
      const maxWait = validImages.length > 0 ? 5500 : 1600;
      const clicked = await wc.executeJavaScript(`((maxWaitMs) => {
        ${FIND_AI_COMPOSER_HELPERS}
        const badLabel = /microfone|voice|mic|imagem|image|foto|photo|anex|upload|mais|plus|add|limpar|clear|fechar|close|remover|remove|parar|stop|lente|lens|câmera|camera|arquivo|file/i;
        const goodLabel = /enviar|send|pesquisar|search|submit|perguntar|ir|go/i;
        const findSubmit = () => {
          const el = findComposer();
          const scopes = [];
          if (el) {
            const form = el.closest('form');
            if (form) scopes.push(form);
            if (el.parentElement?.parentElement) scopes.push(el.parentElement.parentElement);
            if (el.parentElement?.parentElement?.parentElement) scopes.push(el.parentElement.parentElement.parentElement);
          }
          scopes.push(document);
          for (const scope of scopes) {
            const btns = collectAll(scope, 'button, [role="button"]').filter(isVis);
            for (const b of btns) {
              if (b.disabled || b.getAttribute('aria-disabled') === 'true') continue;
              const label = ((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '') + ' ' + (b.textContent || '')).trim();
              if (badLabel.test(label)) continue;
              if (b.getAttribute('type') === 'submit' || goodLabel.test(label)) {
                return b;
              }
            }
          }
          return null;
        };
        return new Promise((resolve) => {
          const start = Date.now();
          const tick = () => {
            const btn = findSubmit();
            if (btn) {
              btn.click();
              resolve(true);
              return;
            }
            if (Date.now() - start >= maxWaitMs) {
              resolve(false);
              return;
            }
            setTimeout(tick, 180);
          };
          tick();
        });
      })(${maxWait})`, true);

      if (clicked) {
        submitted = true;
      } else if (!wc.isDestroyed()) {
        await focusComposer();
        await sleepMs(100);
        try {
          wc.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
          wc.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
          submitted = true;
        } catch {}
      }
    }

    if (clipTouched && prevClipText) {
      setTimeout(() => {
        try { clipboard.writeText(prevClipText); } catch {}
      }, 650);
    }

    return { ok: true, submitted, imagesCount: validImages.length };
  } catch {
    preserveFallbackClipboard();
    return { ok: false, reason: 'inject-error' };
  }
});

/* ---------- IA no Navegador (Gemini) ---------- */
const AI_SYSTEM_INSTRUCTION = [
  'Você é um tutor especialista em estudos para concursos públicos no Brasil, integrado ao navegador do app Vértice.',
  'Responda sempre em português do Brasil, de forma clara, direta, didática e bem organizada em Markdown.',
  'Quando o estudante enviar um trecho selecionado de uma página:',
  '- Explique o significado central em linguagem acessível, sem enrolação.',
  '- Destaque termos técnicos, regras, exceções ou pegadinhas comuns em provas quando fizer sentido.',
  '- Quando o estudante enviar imagens (prints de questões, gráficos, tabelas, fórmulas ou esquemas), leia com atenção todos os detalhes visuais e responda de forma didática.',
  '- Use parágrafos curtos e tópicos objetivos (entre 100 e 220 palavras na primeira explicação, salvo se o estudante pedir mais detalhes).',
  '- Se o trecho ou imagem parecer incompleto ou ambíguo, explique com base no que está visível e sinalize brevemente o contexto que pode estar faltando.',
  '- Nunca invente artigos de lei, súmulas ou dados que não tenha certeza.',
].join('\n');

const DATA_URL_IMAGE_RE = /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=\s]+)$/i;
function parseInlineImages(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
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

let genaiModPromise = null;
ipcMain.handle('ai:explain', async (_e, payload) => {
  const body = payload && typeof payload === 'object' ? payload : {};
  const excerpt = typeof body.excerpt === 'string' ? body.excerpt.trim().slice(0, 4000) : '';
  const question = typeof body.question === 'string' ? body.question.trim().slice(0, 1000) : '';
  const images = parseInlineImages(body.images);
  const pageTitle = typeof body.pageTitle === 'string' ? body.pageTitle.trim().slice(0, 200) : '';
  const pageUrl = typeof body.pageUrl === 'string' ? body.pageUrl.trim().slice(0, 500) : '';
  const rawHistory = Array.isArray(body.history) ? body.history.slice(-12) : [];

  if (!excerpt && !question && images.length === 0) {
    return { ok: false, error: 'Selecione um trecho, cole uma imagem ou escreva uma dúvida para perguntar à IA.' };
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, noKey: true, error: 'Chave da API Gemini não configurada neste ambiente.' };
  }

  try {
    if (!genaiModPromise) genaiModPromise = import('@google/genai');
    const { GoogleGenAI, ThinkingLevel } = await genaiModPromise;
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const buildPrompt = (q, hasImgs) => {
      const lines = [];
      if (pageTitle) lines.push(`Página: ${pageTitle}`);
      if (pageUrl && /^https?:/i.test(pageUrl)) {
        try { lines.push(`Site: ${new URL(pageUrl).hostname}`); } catch {}
      }
      if (excerpt) lines.push('', 'Trecho selecionado:', '"""', excerpt, '"""');
      const fallbackPrompt = hasImgs
        ? (excerpt
            ? 'Explique este trecho e a imagem enviada de forma clara e objetiva para quem está estudando para concurso.'
            : 'Analise a imagem enviada e explique o conteúdo de forma clara e objetiva para quem está estudando para concurso.')
        : 'Explique este trecho de forma clara e objetiva para quem está estudando para concurso.';
      lines.push('', q || fallbackPrompt);
      return lines.join('\n');
    };

    const history = rawHistory
      .map((t) => {
        if (!t || (t.role !== 'user' && t.role !== 'model')) return null;
        const text = typeof t.text === 'string' ? t.text.trim().slice(0, 4000) : '';
        const imgs = t.role === 'user' ? parseInlineImages(t.images) : [];
        if (!text && imgs.length === 0) return null;
        const parts = [];
        for (const img of imgs) parts.push({ inlineData: img });
        parts.push({ text: text || 'Analise a imagem enviada.' });
        return { role: t.role, parts };
      })
      .filter(Boolean);

    const buildCurrentParts = (text) => {
      const parts = [];
      for (const img of images) parts.push({ inlineData: img });
      parts.push({ text });
      return parts;
    };

    let contents;
    if (history.length > 0) {
      contents = [];
      if (excerpt && history[0].role === 'model') {
        contents.push({ role: 'user', parts: [{ text: buildPrompt('', false) }] });
      }
      contents.push(...history);
      if (question || images.length > 0) {
        const curText = question || 'Analise a imagem enviada e explique de forma clara e objetiva.';
        contents.push({ role: 'user', parts: buildCurrentParts(curText) });
      }
    } else {
      contents = [{ role: 'user', parts: buildCurrentParts(buildPrompt(question, images.length > 0)) }];
    }

    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents,
          config: {
            systemInstruction: AI_SYSTEM_INSTRUCTION,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        const text = (response.text || '').trim();
        if (!text) throw new Error('Resposta vazia do Gemini.');
        return { ok: true, text, model: 'gemini-4-hydrogen' };
      } catch (err) {
        lastErr = err;
        const st = Number(err?.status || 0);
        if (attempt < 2 && (st === 429 || (st >= 500 && st < 600))) {
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  } catch (err) {
    const msg = String(err?.message || err);
    if (/PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
      return { ok: false, error: 'Chave da API Gemini inválida ou sem permissão.' };
    }
    if (/RESOURCE_EXHAUSTED/i.test(msg)) {
      return { ok: false, error: 'Limite de requisições da API Gemini atingido no momento. Tente novamente em instantes.' };
    }
    return { ok: false, error: 'Não foi possível consultar o Gemini agora. Tente novamente.' };
  }
});

const AI_FLASHCARD_INSTRUCTION = [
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

ipcMain.handle('ai:generateFlashcards', async (_e, payload) => {
  const body = payload && typeof payload === 'object' ? payload : {};
  const text = typeof body.text === 'string' ? body.text.trim().slice(0, 6000) : '';
  const subjectName = typeof body.subjectName === 'string' ? body.subjectName.trim().slice(0, 120) : '';
  const topicTitle = typeof body.topicTitle === 'string' ? body.topicTitle.trim().slice(0, 160) : '';
  const mode = body.mode === 'cloze' || body.mode === 'basic' ? body.mode : 'mixed';
  const count = Math.max(1, Math.min(6, Number(body.count) || 3));

  if (!text) {
    return { ok: false, error: 'Envie um trecho ou texto de estudo para gerar flashcards.' };
  }

  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { ok: false, noKey: true, error: 'Chave da API Gemini não configurada neste ambiente.' };
  }

  try {
    if (!genaiModPromise) genaiModPromise = import('@google/genai');
    const { GoogleGenAI, ThinkingLevel, Type } = await genaiModPromise;
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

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

    let lastErr = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: promptLines,
          config: {
            systemInstruction: AI_FLASHCARD_INSTRUCTION,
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
        const raw = (response.text || '[]').trim();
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
        return { ok: true, cards };
      } catch (err) {
        lastErr = err;
        const st = Number(err?.status || 0);
        if (attempt < 2 && (st === 429 || (st >= 500 && st < 600))) {
          await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  } catch (err) {
    const msg = String(err?.message || err);
    if (/PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
      return { ok: false, error: 'Chave da API Gemini inválida ou sem permissão.' };
    }
    if (/RESOURCE_EXHAUSTED/i.test(msg)) {
      return { ok: false, error: 'Limite de requisições da API Gemini atingido no momento. Tente novamente em instantes.' };
    }
    return { ok: false, error: 'Não foi possível gerar os flashcards com o Gemini agora. Tente novamente.' };
  }
});

ipcMain.on('timer:sync', (_e, next) => {
  if (!next || typeof next !== 'object') return;
  const wasRunning = timerState.running;
  timerState = {
    running: !!next.running,
    enabled: next.enabled !== false,
    clock: String(next.clock || '00:00'),
    progress: Number(next.progress) || 0,
    mode: next.mode === 'short' || next.mode === 'long' ? next.mode : 'focus',
    label: String(next.label || 'Foco').slice(0, 64),
    theme: next.theme === 'light' ? 'light' : 'dark',
    lastMinute: !!next.lastMinute,
  };
  if (!wasRunning && timerState.running) timerDismissed = false;
  if (timerWin && !timerWin.isDestroyed() && timerReady) {
    timerWin.webContents.send('timer:state', timerState);
  }
  syncTimerVisibility(false);
});

ipcMain.on('timer:overlay:pause', () => {
  if (win && !win.isDestroyed()) win.webContents.send('timer:action', 'pause');
});

ipcMain.on('timer:overlay:focus', () => {
  timerDismissed = false;
  hideTimerOverlay();
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});

ipcMain.on('timer:overlay:dismiss', () => {
  timerDismissed = true;
  hideTimerOverlay();
});

/* ---------- utilidades ---------- */
function normalizeUrl(u) {
  u = String(u || '').trim();
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u)) u = 'https://' + u;
  return u;
}

