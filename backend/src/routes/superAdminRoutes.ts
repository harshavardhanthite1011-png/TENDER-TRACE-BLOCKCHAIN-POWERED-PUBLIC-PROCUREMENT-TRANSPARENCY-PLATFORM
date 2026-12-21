import { Router } from 'express';
import { z } from 'zod';
import { SuperAdminController } from '../controllers/superAdminController';
import { authenticateJWT } from '../middleware/auth';
import { requireCriticalReauth, requireSuperAdmin, superAdminRateLimiter } from '../middleware/rbac';
import { validateBody } from '../middleware/validate';

const router = Router();

// Every Super Admin governance endpoint strictly enforces JWT + SUPER_ADMIN + rate limiting
router.use(authenticateJWT, requireSuperAdmin, superAdminRateLimiter);

const optionalReasonSchema = z.object({
  reason: z.string().trim().max(1000).optional(),
});

const mandatoryReasonSchema = z.object({
  reason: z.string().trim().min(5, 'Administrative reason must be at least 5 characters.'),
});

const criticalReasonAndPasswordSchema = z.object({
  reason: z.string().trim().min(5, 'Administrative reason must be at least 5 characters.'),
  confirmPassword: z.string().min(1, 'Administrator password re-authentication is required.'),
});

const flagSuspiciousSchema = z.object({
  isSuspicious: z.boolean(),
  reason: z.string().trim().min(5, 'Reason must be at least 5 characters.'),
});

// Overview & Audit Logs
router.get('/overview', SuperAdminController.getOverview);
router.get('/audit-logs', SuperAdminController.getAuditLogs);
router.get('/indexer-status', SuperAdminController.getIndexerStatus);

// Tender Review & Verification Queue
router.get('/tenders', SuperAdminController.listTenders);
router.post('/tenders/sync', SuperAdminController.syncTenders);
router.get('/tenders/:id', SuperAdminController.getTenderDetail);
router.post('/tenders/:id/approve', validateBody(optionalReasonSchema), SuperAdminController.approveTender);
router.post('/tenders/:id/reject', validateBody(mandatoryReasonSchema), SuperAdminController.rejectTender);
router.post('/tenders/:id/suspend', validateBody(mandatoryReasonSchema), SuperAdminController.suspendTender);
router.post(
  '/tenders/:id/cancel',
  validateBody(criticalReasonAndPasswordSchema),
  requireCriticalReauth,
  SuperAdminController.cancelTender
);
router.post(
  '/tenders/:id/archive',
  validateBody(criticalReasonAndPasswordSchema),
  requireCriticalReauth,
  SuperAdminController.archiveTender
);
router.post('/tenders/:id/flag-suspicious', validateBody(flagSuspiciousSchema), SuperAdminController.flagSuspicious);
router.delete(
  '/tenders/:id/test-record',
  validateBody(criticalReasonAndPasswordSchema),
  requireCriticalReauth,
  SuperAdminController.hardDeleteDuplicateTestTender
);

// User Oversight & Account Governance
router.get('/users', SuperAdminController.listUsers);
router.post(
  '/users/:id/suspend',
  validateBody(criticalReasonAndPasswordSchema),
  requireCriticalReauth,
  SuperAdminController.suspendUser
);
router.post(
  '/users/:id/reinstate',
  validateBody(criticalReasonAndPasswordSchema),
  requireCriticalReauth,
  SuperAdminController.reinstateUser
);

// Read-Only PostgreSQL Database Oversight & CSV Export
router.get('/export/:entity', SuperAdminController.exportCsv);
router.get('/database/:entity', SuperAdminController.inspectDatabase);
router.get('/database/:entity/:id', SuperAdminController.inspectDatabaseDetail);

export default router;
