import { Router } from 'express';
import { AuthController } from '../controllers/authController';
import { authenticateJWT } from '../middleware/auth';
import { preventSelfEscalation } from '../middleware/rbac';
import { validateBody } from '../middleware/validate';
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

router.post('/login', validateBody(loginSchema), AuthController.login);
router.post('/register', validateBody(registerSchema), preventSelfEscalation, AuthController.register);
router.post('/refresh-token', AuthController.refreshToken);
router.get('/me', authenticateJWT, AuthController.getMe);
router.post('/link-wallet', authenticateJWT, AuthController.linkWallet);

export default router;
