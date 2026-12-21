import { Router } from 'express';
import { AuthController } from '../controllers/authController';
import { authenticateJWT } from '../middleware/auth';
import { preventSelfEscalation, requireRoles, loginRateLimiter } from '../middleware/rbac';
import { validateBody } from '../middleware/validate';
import { UserRole } from '@tendertrace/shared';
import { z } from 'zod';

const router = Router();

const loginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  fullName: z.string().min(2),
  phoneNumber: z.string().optional(),
  role: z.string().optional(),
  walletAddress: z.string().optional(),
});

const assignRoleSchema = z.object({
  userId: z.string().min(1),
  role: z.string().min(1),
});

router.post('/login', loginRateLimiter, validateBody(loginSchema), AuthController.login);
router.post('/register', validateBody(registerSchema), preventSelfEscalation, AuthController.register);
router.post('/refresh-token', AuthController.refreshToken);
router.get('/me', authenticateJWT, AuthController.getMe);
router.get('/notifications', authenticateJWT, AuthController.getNotifications);
router.post('/link-wallet', authenticateJWT, AuthController.linkWallet);
router.post(
  '/assign-role',
  authenticateJWT,
  requireRoles(UserRole.GOVERNMENT_ADMIN),
  validateBody(assignRoleSchema),
  AuthController.assignRole
);

export default router;
