import { Router } from 'express';
import { PaymentController } from '../controllers/paymentController';
import { authenticateJWT } from '../middleware/auth';
import { requireRoles, blockSimulationInProduction, requireVerifiedWallet } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

router.get('/', authenticateJWT, PaymentController.listPayments);

// Contractor or Department Officer requests payment against approved milestone
router.post(
  '/request',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.CONTRACTOR, UserRole.DEPARTMENT_OFFICER),
  PaymentController.requestPayment
);

// Finance Officer approves payment (1st or 2nd distinct Finance Officer approval)
router.post(
  '/:id/approve',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.FINANCE_OFFICER),
  PaymentController.approvePayment
);

// Finance Officer records confirmed external bank settlement
router.post(
  '/:id/settle',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.FINANCE_OFFICER),
  PaymentController.settlePayment
);

router.get('/projects/:id/summary', authenticateJWT, PaymentController.getProjectFinancialSummary);

router.get(
  '/milestones/:milestoneId/on-chain-status',
  authenticateJWT,
  PaymentController.getMilestonePaymentStatus
);

router.post(
  '/milestones/:milestoneId/reconcile',
  authenticateJWT,
  requireRoles(
    UserRole.CONTRACTOR,
    UserRole.DEPARTMENT_OFFICER,
    UserRole.FINANCE_OFFICER,
    UserRole.GOVERNMENT_ADMIN
  ),
  PaymentController.reconcileMilestonePayment
);

export default router;
