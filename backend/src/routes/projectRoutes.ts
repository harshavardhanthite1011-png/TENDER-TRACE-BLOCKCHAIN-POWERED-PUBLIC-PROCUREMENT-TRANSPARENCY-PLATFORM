import { Router } from 'express';
import { ProjectController } from '../controllers/projectController';
import { authenticateJWT, optionalAuth } from '../middleware/auth';
import { requireRoles, blockSimulationInProduction, requireVerifiedWallet } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

router.get('/', optionalAuth, ProjectController.listProjects);
router.get('/:id', optionalAuth, ProjectController.getProjectById);

router.post(
  '/:id/allocate-budget',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.GOVERNMENT_ADMIN),
  ProjectController.allocateBudget
);

router.post(
  '/:id/milestones',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.DEPARTMENT_OFFICER),
  ProjectController.configureMilestones
);

export default router;
