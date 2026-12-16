import { Router } from 'express';
import authRoutes from './authRoutes';
import tenderRoutes from './tenderRoutes';
import projectRoutes from './projectRoutes';
import milestoneRoutes from './milestoneRoutes';
import paymentRoutes from './paymentRoutes';
import publicRoutes from './publicRoutes';
import auditRoutes from './auditRoutes';
import documentRoutes from './documentRoutes';
import superAdminRoutes from './superAdminRoutes';

const router = Router();

router.use('/auth', authRoutes);
router.use('/tenders', tenderRoutes);
router.use('/projects', projectRoutes);
router.use('/milestones', milestoneRoutes);
router.use('/payments', paymentRoutes);
router.use('/public', publicRoutes);
router.use('/audits', auditRoutes);
router.use('/documents', documentRoutes);
router.use('/super-admin', superAdminRoutes);

export default router;
