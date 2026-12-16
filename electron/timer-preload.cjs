const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('timerOverlay', {
  onState: (fn) => {
    const h = (_e, state) => fn(state);
    ipcRenderer.on('timer:state', h);
    return () => ipcRenderer.removeListener('timer:state', h);
  },
  onVisibility: (fn) => {
    const h = (_e, visible) => fn(Boolean(visible));
    ipcRenderer.on('timer:visibility', h);
    return () => ipcRenderer.removeListener('timer:visibility', h);
  },
  pause: () => ipcRenderer.send('timer:overlay:pause'),
  focusApp: () => ipcRenderer.send('timer:overlay:focus'),
  dismiss: () => ipcRenderer.send('timer:overlay:dismiss'),
});
