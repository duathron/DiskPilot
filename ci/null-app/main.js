'use strict';
// Null-control Electron app for ci/smoke.js. NULL_APP_MODE picks the defect:
//   none        (default) no window                 -> smoke: no-page-target
//   title       window titled "Other", no dt        -> smoke: title
//   title-dt    window titled "Other", dt.scan works and counts correctly -> smoke: title
//   no-dt       window titled "DiskPilot", no dt    -> smoke: no-dt-scan
//   scan-error  window titled "DiskPilot", dt.scan returns { ok: false } -> smoke: scan-error
//   empty-scan  window titled "DiskPilot", dt.scan returns { ok: true, nodeCount: 0 } -> smoke: scan-count
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, ipcMain } = require('electron');

const mode = process.env.NULL_APP_MODE || 'none';

// Same count rule as smoke.js: the root, every folder and every file.
function countNodes(p) {
  let n = 1;
  if (fs.statSync(p).isDirectory()) for (const e of fs.readdirSync(p)) n += countNodes(path.join(p, e));
  return n;
}

ipcMain.handle('null-scan', (_event, dir) => {
  if (mode === 'scan-error') return { ok: false, error: 'null app' };
  if (mode === 'empty-scan') return { ok: true, nodeCount: 0 };
  return { ok: true, nodeCount: countNodes(dir) }; // title-dt
});

app.whenReady().then(async () => {
  if (mode === 'none') return; // intentionally no BrowserWindow
  const webPreferences = { contextIsolation: true, sandbox: true, nodeIntegration: false };
  if (['scan-error', 'title-dt', 'empty-scan'].includes(mode)) {
    webPreferences.preload = path.join(__dirname, 'preload.js');
  }
  const win = new BrowserWindow({ show: false, webPreferences });
  await win.loadFile(path.join(__dirname, 'index.html')); // HTML title: DiskPilot
  if (mode === 'title' || mode === 'title-dt') {
    await win.webContents.executeJavaScript('document.title = "Other"');
  }
});

// Stay alive without windows; the smoke harness kills the process group.
app.on('window-all-closed', () => {});
