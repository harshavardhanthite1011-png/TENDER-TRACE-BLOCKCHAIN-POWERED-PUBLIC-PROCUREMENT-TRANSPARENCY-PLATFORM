import { Router } from 'express';
import { PaymentController } from '../controllers/paymentController';
import { authenticateJWT } from '../middleware/auth';
import { requireRoles } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

router.get('/', authenticateJWT, PaymentController.listPayments);

// Contractor or Department Officer requests payment against approved milestone
router.post(
  '/request',
  authenticateJWT,
  requireRoles(UserRole.CONTRACTOR, UserRole.DEPARTMENT_OFFICER, UserRole.GOVERNMENT_ADMIN),
  PaymentController.requestPayment
);

// Finance Officer approves payment
router.post(
  '/:id/approve',
  authenticateJWT,
  requireRoles(UserRole.FINANCE_OFFICER, UserRole.GOVERNMENT_ADMIN),
  PaymentController.approvePayment
);

// Finance Officer records confirmed external bank settlement
router.post(
  '/:id/settle',
  authenticateJWT,
  requireRoles(UserRole.FINANCE_OFFICER, UserRole.GOVERNMENT_ADMIN),
  PaymentController.settlePayment
);

router.get('/projects/:id/summary', authenticateJWT, PaymentController.getProjectFinancialSummary);

export default router;
