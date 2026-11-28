import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { blockchainSyncService } from '../services/blockchainSyncService';

export class MilestoneController {
  static async submitEvidence(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: milestoneId } = req.params;
      const { title, description, evidenceType, fileUrl, fileHash, latitude, longitude, blockchainTxHash } = req.body;

      if (!fileHash) {
        return res.status(400).json({ success: false, error: 'Cryptographic fileHash (SHA-256) is required.' });
      }

      const evidence = dbStore.createEvidence({
        milestoneId,
        submittedBy: req.user!.id,
        title: title || 'Milestone Completion Proof',
        description: description || '',
        evidenceType: evidenceType || 'TEST_REPORT',
        fileUrl: fileUrl || '/uploads/sample-evidence.pdf',
        fileHash,
        latitude: latitude ? parseFloat(latitude) : undefined,
        longitude: longitude ? parseFloat(longitude) : undefined,
      });

      // Update milestone status to SUBMITTED
      dbStore.updateMilestone(milestoneId, {
        status: 'SUBMITTED',
        evidenceHash: fileHash,
        blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'MilestoneManagement',
          contractAddress: '0x9fE46736679d2D9a65F0992F2272dE9f3c7fa6e0',
          methodName: 'submitEvidenceHash',
        });
      }

      dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'MILESTONE_EVIDENCE_SUBMITTED',
        resourceType: 'Milestone',
        resourceId: milestoneId,
        details: { evidenceTitle: evidence.title, fileHash },
        ipAddress: req.ip,
      });

      return res.status(201).json({
        success: true,
        message: 'Evidence submitted successfully. Pending engineer inspection.',
        data: evidence,
      });
    } catch (err) {
      next(err);
    }
  }

  static async inspectMilestone(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: milestoneId } = req.params;
      const { passed, remarks, blockchainTxHash } = req.body;

      const decision = passed ? 'APPROVED' : 'REJECTED';
      const status = passed ? 'INSPECTED_PASSED' : 'INSPECTED_FAILED';

      const approval = dbStore.createApproval({
        entityType: 'MILESTONE',
        entityId: milestoneId,
        approverId: req.user!.id,
        approverRole: req.user!.role,
        decision,
        comments: remarks || (passed ? 'Physical inspection verified and passed' : 'Inspection failed'),
      });

      dbStore.updateMilestone(milestoneId, { status });

      dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: passed ? 'ENGINEER_INSPECTION_PASSED' : 'ENGINEER_INSPECTION_FAILED',
        resourceType: 'Milestone',
        resourceId: milestoneId,
        details: { passed, remarks },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: `Milestone inspection recorded: ${passed ? 'PASSED' : 'FAILED'}`,
        data: { approval, status },
      });
    } catch (err) {
      next(err);
    }
  }

  static async approveMilestone(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: milestoneId } = req.params;
      const { comments, blockchainTxHash } = req.body;

      const approval = dbStore.createApproval({
        entityType: 'MILESTONE',
        entityId: milestoneId,
        approverId: req.user!.id,
        approverRole: req.user!.role,
        decision: 'APPROVED',
        comments: comments || 'Department officer sign-off completed.',
      });

      const updated = dbStore.updateMilestone(milestoneId, {
        status: 'APPROVED',
        blockchainTxHash,
      });

      dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'DEPARTMENT_OFFICER_APPROVED',
        resourceType: 'Milestone',
        resourceId: milestoneId,
        details: { comments },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Milestone officially approved. Ready for payment disbursement request.',
        data: { approval, milestone: updated },
      });
    } catch (err) {
      next(err);
    }
  }

  static async rejectMilestone(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: milestoneId } = req.params;
      const { reason } = req.body;

      const approval = dbStore.createApproval({
        entityType: 'MILESTONE',
        entityId: milestoneId,
        approverId: req.user!.id,
        approverRole: req.user!.role,
        decision: 'REJECTED',
        comments: reason || 'Milestone work rejected.',
      });

      const updated = dbStore.updateMilestone(milestoneId, {
        status: 'REJECTED',
      });

      return res.json({
        success: true,
        message: 'Milestone rejected with feedback provided to contractor.',
        data: { approval, milestone: updated },
      });
    } catch (err) {
      next(err);
    }
  }
}
