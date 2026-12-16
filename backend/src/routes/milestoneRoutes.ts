import { Router } from 'express';
import { MilestoneController } from '../controllers/milestoneController';
import { authenticateJWT } from '../middleware/auth';
import { requireRoles, blockSimulationInProduction, requireVerifiedWallet } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

// Contractor submits work evidence
router.post(
  '/:id/evidence',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.CONTRACTOR),
  MilestoneController.submitEvidence
);

// Authorized Engineer inspects work
router.post(
  '/:id/inspect',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.ENGINEER),
  MilestoneController.inspectMilestone
);

// Department Officer approves milestone
router.post(
  '/:id/approve',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.DEPARTMENT_OFFICER),
  MilestoneController.approveMilestone
);

// Department Officer rejects milestone
router.post(
  '/:id/reject',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.DEPARTMENT_OFFICER),
  MilestoneController.rejectMilestone
);

export default router;
