'use strict';
// Bounded persistent store of the last normally finished scan per folder: { [path]: {size, items, date} }.
// The file holds the folder paths the user scanned, locally in userData; nothing is sent anywhere.
const nodeFs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_FILE_BYTES = 4 * 1024 * 1024;

function validEntry(e) {
  return !!e && typeof e === 'object'
    && Number.isFinite(e.size) && e.size >= 0
    && Number.isFinite(e.items) && e.items >= 0
    && Number.isFinite(e.date);
}

function createLastScans(filePath, opts) {
  const o = opts || {};
  const max = o.max === undefined ? 200 : o.max;
  const fs = o.fs || nodeFs;
  let map = null; // Map: resolved path -> {size, items, date}

  const clampDate = (d) => Math.min(d, Date.now());

  function trim() {
    while (map.size > max) {
      let oldestKey = null;
      let oldestDate = Infinity;
      for (const [k, v] of map) {
        if (v.date < oldestDate) { oldestDate = v.date; oldestKey = k; }
      }
      map.delete(oldestKey);
    }
  }

  function load() {
    if (map) return;
    map = new Map();
    const c = fs.constants || nodeFs.constants;
    let fd = null;
    let text = null;
    try {
      fd = fs.openSync(filePath, c.O_RDONLY | (c.O_NOFOLLOW || 0) | (c.O_NONBLOCK || 0));
      const st = fs.fstatSync(fd);
      if (st.isFile() && st.size <= MAX_FILE_BYTES) text = fs.readFileSync(fd, 'utf8');
    } catch (_) {
      text = null;
    } finally {
      if (fd !== null) { try { fs.closeSync(fd); } catch (_) {} }
    }
    if (text === null) return;
    let data;
    try { data = JSON.parse(text); } catch (_) { return; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return;
    for (const [k, v] of Object.entries(data)) {
      if (!validEntry(v)) continue;
      map.set(k, { size: v.size, items: v.items, date: clampDate(v.date) });
    }
    trim();
  }

  function write() {
    const tmp = filePath + '.tmp-' + crypto.randomBytes(4).toString('hex');
    let fd = null;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fd = fs.openSync(tmp, 'wx', 0o600);
      fs.writeSync(fd, JSON.stringify(Object.fromEntries(map)));
      fs.closeSync(fd);
      fd = null;
      fs.renameSync(tmp, filePath);
      return true;
    } catch (_) {
      if (fd !== null) { try { fs.closeSync(fd); } catch (_) {} }
      try { fs.unlinkSync(tmp); } catch (_) {}
      return false;
    }
  }

  return {
    get(p) {
      load();
      const e = map.get(path.resolve(p));
      return e ? { size: e.size, items: e.items, date: e.date } : null;
    },
    put(p, entry) {
      load();
      map.set(path.resolve(p), { size: entry.size, items: entry.items, date: clampDate(entry.date) });
      trim();
      return write();
    },
  };
}

module.exports = { createLastScans };
