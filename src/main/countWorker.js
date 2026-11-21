'use strict';
// The count rules for the scan progress count pass, and the worker-thread entry that runs them.
// Rules: the root counts 1, every dirent counts 1; only real directories are descended (never
// symlinks); an unreadable directory counts 1 and is not descended; a dirent of unknown type gets
// one lstatSync. No local requires, so the worker file loads on its own.
const nodeFs = require('fs');
const path = require('path');
const { isMainThread, parentPort, workerData } = require('worker_threads');

function countItems(rootPath, opts) {
  const o = opts || {};
  const fs = o.fs || nodeFs;
  const now = o.now || Date.now;
  const intervalMs = o.intervalMs === undefined ? 250 : o.intervalMs;
  const onProgress = o.onProgress;

  let rootStat;
  try { rootStat = fs.lstatSync(rootPath); } catch (_) { return 1; }
  if (!rootStat.isDirectory()) return 1;

  let items = 1;
  let last = now();
  const stack = [rootPath];
  while (stack.length) {
    const dir = stack.pop();
    let entries = null;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (_) { entries = null; }
    if (entries) {
      for (const e of entries) {
        items++;
        let isDir = e.isDirectory();
        if (!isDir && !e.isFile() && !e.isSymbolicLink() && !e.isBlockDevice()
          && !e.isCharacterDevice() && !e.isFIFO() && !e.isSocket()) {
          try { isDir = fs.lstatSync(path.join(dir, e.name)).isDirectory(); } catch (_) { isDir = false; }
        }
        if (isDir) stack.push(path.join(dir, e.name));
      }
    }
    if (onProgress && now() - last >= intervalMs) {
      last = now();
      onProgress(items);
    }
  }
  return items;
}

if (!isMainThread && workerData && typeof workerData.countRoot === 'string') {
  try {
    const items = countItems(workerData.countRoot, {
      onProgress: (n) => parentPort.postMessage({ items: n }),
    });
    parentPort.postMessage({ done: true, items });
  } catch (_) {
    parentPort.postMessage({ failed: true });
  }
}

module.exports = { countItems };
