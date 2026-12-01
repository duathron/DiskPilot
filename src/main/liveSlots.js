'use strict';
// Live scan view, main side: the live root rule, per-entry running slots and the snapshot selection.
// Slots exist for the entries of one directory only (the live root), so every update is O(1).

const path = require('node:path');

function createLiveState() {
  return { liveRoot: null, slots: null, decided: false };
}

function buildSlots(entries) {
  return entries.map(e => ({ name: e.name, bytes: 0, state: 'pending' }));
}

// Called with the entries of every directory that was read. Decides the live root on the first call
// (the scan root): a single directory child becomes the live root, anything else keeps the scan root.
function onDirRead(live, nodePath, entries) {
  if (live.slots) return;
  if (!live.decided) {
    live.decided = true;
    if (entries.length === 1 && entries[0].isDirectory()) {
      live.liveRoot = path.join(nodePath, entries[0].name);
      return;
    }
    live.liveRoot = nodePath;
    live.slots = buildSlots(entries);
    return;
  }
  if (nodePath === live.liveRoot) live.slots = buildSlots(entries);
}

// One slot read per call. All three are no-ops without live state, without slots or without a slot index.
function bumpSlot(live, slot, bytes) {
  if (!live || !live.slots || slot === undefined) return;
  live.slots[slot].bytes += bytes;
}

function enterSlot(live, slot) {
  if (!live || !live.slots || slot === undefined) return;
  live.slots[slot].state = 'scanning';
}

function finishSlot(live, slot) {
  if (!live || !live.slots || slot === undefined) return;
  live.slots[slot].state = 'done';
}

module.exports = { createLiveState, onDirRead, bumpSlot, enterSlot, finishSlot };
