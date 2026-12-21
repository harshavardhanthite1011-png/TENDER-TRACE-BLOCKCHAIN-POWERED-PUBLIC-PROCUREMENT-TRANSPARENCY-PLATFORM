import { Router } from 'express';
import { PublicController } from '../controllers/publicController';

const router = Router();

// Completely open endpoints - NO Web3 wallet or login needed!
router.get('/overview', PublicController.getPlatformOverview);
router.get('/tenders', PublicController.listPublicTenders);
router.get('/projects/:id', PublicController.getPublicProjectDetails);
router.get('/projects/:id/milestones', PublicController.getPublicProjectMilestones);
router.get('/verify-transaction/:txHash', PublicController.verifyBlockchainTransaction);
router.post('/complaints', PublicController.submitComplaint);

export default router;
