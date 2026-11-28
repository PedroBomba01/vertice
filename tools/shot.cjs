// Captura telas do app (uso interno de revisão)
const { app, BrowserWindow } = require('electron');
const path = require('path');
const fs = require('fs');
app.setPath('userData', '/tmp/vertice-shot-' + Date.now());
app.commandLine.appendSwitch('disable-gpu');
app.commandLine.appendSwitch('lang', 'pt-BR');
process.env.VERTICE_NO_WINDOW='1';
require('../electron/main.cjs');
const out = process.argv[process.argv.length - 1];
const W = Number(process.env.W || 1440), H = Number(process.env.H || 900);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: W, height: H, show: true, backgroundColor: '#000', webPreferences: process.env.NOPRE ? {} : { preload: path.join(__dirname, '..', 'electron', 'preload.cjs'), webviewTag: true, sandbox: false } });
  win.webContents.on('console-message', (e) => { const m = e.message || ''; if (/error|Error|warn/i.test(m)) console.log('console:', m.slice(0, 300)); });
  await win.loadFile(path.join(__dirname, '..', process.env.DIST || 'dist', 'index.html'), { search: process.env.DEMO === '0' ? '' : 'demo' });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(1200);
  const steps = JSON.parse(fs.readFileSync(path.join(__dirname, 'steps.json'), 'utf8'));
  for (const s of steps) {
    if (s.js) { const r = await win.webContents.executeJavaScript(s.js).catch((e) => console.log('js err', e.message)); if (typeof r === 'string') console.log('result', r); }
    await wait(s.wait || 700);
    if (s.shot) { const img = await win.webContents.capturePage(); fs.writeFileSync(path.join(out, s.shot + '.png'), img.toPNG()); console.log('shot', s.shot); }
  }
  app.quit();
});
