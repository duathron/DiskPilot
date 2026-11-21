'use strict';
// Starts the count worker for a scan; the one implementation of the rules lives in countWorker.js.
const { countItems } = require('./countWorker.js');

function countItemsSync(rootPath) {
  return countItems(rootPath);
}

module.exports = { countItemsSync };
