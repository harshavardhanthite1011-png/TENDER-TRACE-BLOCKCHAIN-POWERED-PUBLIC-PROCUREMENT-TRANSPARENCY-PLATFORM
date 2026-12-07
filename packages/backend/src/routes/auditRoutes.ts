import { Router } from 'express';
import { AuditController } from '../controllers/auditController';
import { authenticateJWT } from '../middleware/auth';
import { requireRoles } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

router.get(
  '/suspicious-activity',
  authenticateJWT,
  requireRoles(UserRole.AUDITOR, UserRole.GOVERNMENT_ADMIN),
  AuditController.getSuspiciousActivity
);

router.get(
  '/logs',
  authenticateJWT,
  requireRoles(UserRole.AUDITOR, UserRole.GOVERNMENT_ADMIN),
  AuditController.getAuditLogs
);

router.get(
  '/report/export',
  authenticateJWT,
  requireRoles(UserRole.AUDITOR, UserRole.GOVERNMENT_ADMIN),
  AuditController.exportAuditReport
);

export default router;
