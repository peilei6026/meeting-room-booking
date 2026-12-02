'use strict';

const backup = require('./backup');

// 独立一层，避免 index.js 在其他地方引用 backup 造成循环依赖
function startBackupScheduler() {
  return backup.startScheduler();
}

module.exports = { startBackupScheduler };
