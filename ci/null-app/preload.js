'use strict';
const { contextBridge, ipcRenderer } = require('electron');

// The main process answers according to NULL_APP_MODE (see main.js).
contextBridge.exposeInMainWorld('dt', {
  scan: (dir) => ipcRenderer.invoke('null-scan', dir),
});
