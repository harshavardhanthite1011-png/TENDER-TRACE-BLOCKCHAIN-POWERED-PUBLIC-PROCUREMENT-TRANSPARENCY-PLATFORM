import { Router } from 'express';
import { TenderController } from '../controllers/tenderController';
import { BidController } from '../controllers/bidController';
import { authenticateJWT, optionalAuth } from '../middleware/auth';
import { requireRoles } from '../middleware/rbac';
import { UserRole } from '@tendertrace/shared';

const router = Router();

// Publicly viewable tender listings
router.get('/', optionalAuth, TenderController.listTenders);
router.get('/:id', optionalAuth, TenderController.getTenderById);

// Government Officer actions
router.post(
  '/',
  authenticateJWT,
  requireRoles(UserRole.GOVERNMENT_ADMIN, UserRole.DEPARTMENT_OFFICER),
  TenderController.createTender
);

router.post(
  '/:id/publish',
  authenticateJWT,
  requireRoles(UserRole.GOVERNMENT_ADMIN, UserRole.DEPARTMENT_OFFICER),
  TenderController.publishTender
);

router.post(
  '/:id/close',
  authenticateJWT,
  requireRoles(UserRole.GOVERNMENT_ADMIN, UserRole.DEPARTMENT_OFFICER),
  TenderController.closeTender
);

// Bidding routes
router.post(
  '/:id/bids/commit',
  authenticateJWT,
  requireRoles(UserRole.CONTRACTOR),
  BidController.submitCommitment
);

router.post(
  '/:id/bids/reveal',
  authenticateJWT,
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
  requireRoles(UserRole.GOVERNMENT_ADMIN, UserRole.DEPARTMENT_OFFICER),
  BidController.awardTender
);

export default router;
