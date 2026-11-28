import { Router } from 'express';
import { ProjectController } from '../controllers/projectController';
import { authenticateJWT, optionalAuth } from '../middleware/auth';
import { requireRoles } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

router.get('/', optionalAuth, ProjectController.listProjects);
router.get('/:id', optionalAuth, ProjectController.getProjectById);

router.post(
  '/:id/milestones',
  authenticateJWT,
  requireRoles(UserRole.GOVERNMENT_ADMIN, UserRole.DEPARTMENT_OFFICER),
  ProjectController.configureMilestones
);

export default router;
