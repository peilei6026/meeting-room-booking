'use strict';

const express = require('express');
const { requirePermission } = require('../permissions');
const { audit } = require('../audit');
const { ApiError } = require('../errors');
const backup = require('../backup');

const router = express.Router();

router.get('/', requirePermission('settings:read'), (req, res) => {
  res.json(backup.describe());
});

router.post('/run', requirePermission('settings:update'), (req, res, next) => {
  const meta = {
    module: 'backup',
    action: 'run',
    targetType: 'database',
    targetLabel: '数据备份',
  };
  try {
    const result = backup.runBackup();
    audit(req, {
      ...meta,
      after: { file: result.file, size: result.size, removed: result.removed },
    });
    res.json({
      file: result.file,
      size: result.size,
      at: result.at,
      removed: result.removed,
      ...backup.describe(),
    });
  } catch (err) {
    audit(req, { ...meta, result: 'fail', error: err.message });
    console.error('[backup] 手动备份失败:', err);
    next(new ApiError(500, 'BACKUP_FAILED', `备份失败：${err.message}`));
  }
});

module.exports = router;
