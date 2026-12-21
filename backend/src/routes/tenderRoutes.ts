import { Router } from 'express';
import { TenderController } from '../controllers/tenderController';
import { BidController } from '../controllers/bidController';
import { authenticateJWT, optionalAuth } from '../middleware/auth';
import { requireRoles, blockSimulationInProduction, requireVerifiedWallet } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

// Publicly viewable tender listings & registered contractors lookup
router.get('/', optionalAuth, TenderController.listTenders);
router.get('/contractors', authenticateJWT, BidController.listContractors);
router.get('/contractors/eligibility/:wallet', authenticateJWT, BidController.checkContractorEligibility);
router.post(
  '/contractors',
  authenticateJWT,
  blockSimulationInProduction,
  requireRoles(UserRole.GOVERNMENT_ADMIN),
  BidController.registerContractor
);
router.get('/:id', optionalAuth, TenderController.getTenderById);
router.get('/:id/milestones', optionalAuth, TenderController.getTenderMilestones);

// Government Officer actions
router.post(
  '/',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.DEPARTMENT_OFFICER),
  TenderController.createTender
);

router.post(
  '/sync',
  authenticateJWT,
  blockSimulationInProduction,
  requireRoles(UserRole.DEPARTMENT_OFFICER),
  TenderController.syncTender
);

router.post(
  '/:id/publish',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.DEPARTMENT_OFFICER),
  TenderController.publishTender
);

router.get(
  '/:id/closure-status',
  authenticateJWT,
  TenderController.getClosureStatus
);

router.post(
  '/:id/close',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.DEPARTMENT_OFFICER),
  TenderController.closeTender
);

// Bidding routes
router.post(
  '/:id/bids/commit',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.CONTRACTOR),
  BidController.submitCommitment
);

router.post(
  '/:id/bids/reveal',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.CONTRACTOR),
  BidController.revealBid
);

router.get(
  '/:id/bids',
  authenticateJWT,
  BidController.listBids
);

router.post(
  '/:id/award',
  authenticateJWT,
  blockSimulationInProduction,
  requireVerifiedWallet,
  requireRoles(UserRole.DEPARTMENT_OFFICER),
  BidController.awardTender
);

export default router;
