const AuditLog = require('../models/AuditLog');

async function recordAudit({ doctorId, visitId = null, actorId, actorRole, action, details = '' }) {
  if (!doctorId || !actorId || !actorRole || !action) return;
  await AuditLog.create({
    doctorId,
    visitId,
    actorId,
    actorRole,
    action,
    details,
  });
}

module.exports = { recordAudit };