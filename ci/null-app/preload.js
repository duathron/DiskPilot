'use strict';
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('dt', {
  scan: async () => ({ ok: false, error: 'null app' }),
});
