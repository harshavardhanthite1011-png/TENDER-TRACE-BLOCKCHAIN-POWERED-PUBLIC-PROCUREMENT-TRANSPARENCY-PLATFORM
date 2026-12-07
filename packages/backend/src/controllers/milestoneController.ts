import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';

export class MilestoneController {
  static async submitEvidence(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: milestoneId } = req.params;
      const { title, description, evidenceType, fileUrl, fileHash, latitude, longitude, blockchainTxHash } = req.body;

      if (!fileHash) {
        return res.status(400).json({ success: false, error: 'Cryptographic fileHash (SHA-256) is required.' });
      }

      const evidence = await dbStore.createEvidence({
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
      await dbStore.updateMilestone(milestoneId, {
        status: 'SUBMITTED',
        evidenceHash: fileHash,
        blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'MilestoneManagement',
          contractAddress: getDeployedContractAddress('MilestoneManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'submitEvidenceHash',
          isSimulated: !!req.body.isSimulated,
        });
      }

      await dbStore.createAuditLog({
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

      const approval = await dbStore.createApproval({
        entityType: 'MILESTONE',
        entityId: milestoneId,
        approverId: req.user!.id,
        approverRole: req.user!.role,
        decision,
        comments: remarks || (passed ? 'Physical inspection verified and passed' : 'Inspection failed'),
      });

      await dbStore.updateMilestone(milestoneId, {
        status,
        blockchainTxHash: blockchainTxHash || undefined,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'MilestoneManagement',
          contractAddress: getDeployedContractAddress('MilestoneManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'verifyMilestone',
          isSimulated: !!req.body.isSimulated,
        });
      }

      await dbStore.createAuditLog({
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
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated milestone approvals are strictly prohibited in production.',
        });
      }

      const existing = await dbStore.getMilestoneById(milestoneId);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Milestone not found.' });
      }
      if (existing.status !== 'INSPECTED_PASSED') {
        return res.status(400).json({
          success: false,
          error: `Cannot approve milestone in '${existing.status}' status. Must pass engineer inspection ('INSPECTED_PASSED') first.`,
        });
      }

      const inspectorConflict = (existing.approvals || []).some(
        (a: any) => a.approverRole === 'ENGINEER' && a.approverId === req.user!.id
      );
      if (inspectorConflict) {
        return res.status(403).json({
          success: false,
          error: 'Separation-of-duties violation: inspecting engineer cannot approve their own milestone inspection.',
        });
      }

      if (blockchainTxHash && !isSimulated) {
        const txVerify = await blockchainSyncService.verifyTransaction(blockchainTxHash);
        if (!txVerify.isValid) {
          return res.status(400).json({
            success: false,
            error: txVerify.error || 'On-chain milestone approval receipt verification failed.',
          });
        }
      }

      const approval = await dbStore.createApproval({
        entityType: 'MILESTONE',
        entityId: milestoneId,
        approverId: req.user!.id,
        approverRole: req.user!.role,
        decision: 'APPROVED',
        comments: comments || 'Department officer sign-off completed.',
      });

      const updated = await dbStore.updateMilestone(milestoneId, {
        status: 'APPROVED',
        blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'MilestoneManagement',
          contractAddress: getDeployedContractAddress('MilestoneManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'approveMilestone',
          isSimulated,
          entityType: 'Milestone',
          entityId: milestoneId,
        });
      }

      await dbStore.createAuditLog({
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
        data: {
          approval,
          milestone: updated
            ? {
                ...updated,
                allocatedAmountPaise: BigInt(updated.allocatedAmountPaise).toString(),
                allocatedAmountFormatted: formatPaiseToINR(BigInt(updated.allocatedAmountPaise)),
                onChainMilestoneId: updated.onChainMilestoneId !== undefined && updated.onChainMilestoneId !== null
                  ? updated.onChainMilestoneId.toString()
                  : undefined,
              }
            : updated,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async rejectMilestone(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: milestoneId } = req.params;
      const { reason } = req.body;

      const approval = await dbStore.createApproval({
        entityType: 'MILESTONE',
        entityId: milestoneId,
        approverId: req.user!.id,
        approverRole: req.user!.role,
        decision: 'REJECTED',
        comments: reason || 'Milestone work rejected.',
      });

      const updated = await dbStore.updateMilestone(milestoneId, {
        status: 'REJECTED',
      });

      return res.json({
        success: true,
        message: 'Milestone rejected with feedback provided to contractor.',
        data: {
          approval,
          milestone: updated
            ? {
                ...updated,
                allocatedAmountPaise: BigInt(updated.allocatedAmountPaise).toString(),
                allocatedAmountFormatted: formatPaiseToINR(BigInt(updated.allocatedAmountPaise)),
                onChainMilestoneId: updated.onChainMilestoneId !== undefined && updated.onChainMilestoneId !== null
                  ? updated.onChainMilestoneId.toString()
                  : undefined,
              }
            : updated,
        },
      });
    } catch (err) {
      next(err);
    }
  }
}
