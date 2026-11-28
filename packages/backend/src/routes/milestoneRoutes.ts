import { Router } from 'express';
import { MilestoneController } from '../controllers/milestoneController';
import { authenticateJWT } from '../middleware/auth';
import { requireRoles } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

// Contractor submits work evidence
router.post(
  '/:id/evidence',
  authenticateJWT,
  requireRoles(UserRole.CONTRACTOR, UserRole.GOVERNMENT_ADMIN),
  MilestoneController.submitEvidence
);

// Authorized Engineer inspects work
router.post(
  '/:id/inspect',
  authenticateJWT,
  requireRoles(UserRole.ENGINEER, UserRole.GOVERNMENT_ADMIN),
  MilestoneController.inspectMilestone
);

// Department Officer approves milestone
router.post(
  '/:id/approve',
  authenticateJWT,
  requireRoles(UserRole.DEPARTMENT_OFFICER, UserRole.GOVERNMENT_ADMIN),
  MilestoneController.approveMilestone
);

// Department Officer rejects milestone
router.post(
  '/:id/reject',
  authenticateJWT,
  requireRoles(UserRole.DEPARTMENT_OFFICER, UserRole.GOVERNMENT_ADMIN),
  MilestoneController.rejectMilestone
);

export default router;
