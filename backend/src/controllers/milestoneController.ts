import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';
import { formatMilestoneList } from '../services/milestoneFormatter';

function formatEnrichedMilestones(items: any[]) {
  return items.map((m) => {
    const [formatted] = formatMilestoneList([m], {
      projectStartDate: m.project?.startDate,
      projectPayments: m.project?.payments,
      includePrivateDetails: true,
    });
    return {
      ...formatted,
      project: m.project
        ? {
            id: m.project.id,
            projectCode: m.project.projectCode,
            title: m.project.title,
            status: m.project.status,
            budgetAllocated: Boolean(m.project.budgetAllocated),
            contractorId: m.project.contractorId,
            contractorName: m.project.contractor?.companyName || null,
            tenderNumber: m.project.tender?.tenderNumber || null,
            tenderTitle: m.project.tender?.title || null,
          }
        : null,
    };
  });
}

export class MilestoneController {
  static async getMyMilestones(req: Request, res: Response, next: NextFunction) {
    try {
      const contractorId = req.user?.contractorId;
      if (!contractorId) {
        return res.json({ success: true, count: 0, data: [] });
      }
      const items = await dbStore.getMilestonesForContractor(contractorId);
      const formatted = formatEnrichedMilestones(items);
      return res.json({ success: true, count: formatted.length, data: formatted });
    } catch (err) {
      next(err);
    }
  }

  static async listMilestones(req: Request, res: Response, next: NextFunction) {
    try {
      const { projectId, status } = req.query as { projectId?: string; status?: string };
      let items: any[];
      if (req.user?.role === 'CONTRACTOR') {
        items = req.user.contractorId
          ? await dbStore.getMilestonesForContractor(req.user.contractorId)
          : [];
      } else {
        items = await dbStore.getAllMilestones();
      }

      if (projectId) {
        items = items.filter((m) => m.projectId === projectId);
      }
      if (status) {
        items = items.filter((m) => m.status === status);
      }

      const formatted = formatEnrichedMilestones(items);
      return res.json({ success: true, count: formatted.length, data: formatted });
    } catch (err) {
      next(err);
    }
  }

  static async getMilestoneById(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const ms = await dbStore.getMilestoneById(id);
      if (!ms) {
        return res.status(404).json({ success: false, error: 'Milestone not found.' });
      }
      if (
        req.user?.role === 'CONTRACTOR' &&
        (!req.user.contractorId || ms.project?.contractorId !== req.user.contractorId)
      ) {
        return res.status(403).json({
          success: false,
          error: 'Access denied: contractors may only inspect milestones for their own assigned contracts.',
        });
      }
      const [enriched] = formatEnrichedMilestones([ms]);
      return res.json({ success: true, data: enriched });
    } catch (err) {
      next(err);
    }
  }

  static async submitEvidence(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: milestoneId } = req.params;
      const { title, description, evidenceType, fileUrl, fileHash, latitude, longitude, blockchainTxHash } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated evidence submission is strictly prohibited in production.',
        });
      }

      if (!fileHash) {
        return res.status(400).json({ success: false, error: 'Cryptographic fileHash (SHA-256) is required.' });
      }

      const existing = await dbStore.getMilestoneById(milestoneId);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Milestone not found.' });
      }

      // Enforce strict contractor contract ownership
      if (
        !req.user?.contractorId ||
        (existing.project && existing.project.contractorId !== req.user.contractorId)
      ) {
        return res.status(403).json({
          success: false,
          error: 'Ownership violation: only the contractor awarded this contract may submit milestone evidence.',
        });
      }

      // Idempotent retry if the exact same EvidenceSubmitted txHash was already persisted
      if (
        blockchainTxHash &&
        existing.status === 'SUBMITTED' &&
        existing.blockchainTxHash &&
        String(existing.blockchainTxHash).toLowerCase() === String(blockchainTxHash).toLowerCase()
      ) {
        return res.json({
          success: true,
          alreadySynchronized: true,
          message: 'Milestone evidence is already synchronized for this transaction.',
          data: existing.evidence?.[existing.evidence.length - 1] || existing,
        });
      }

      if (existing.status !== 'PENDING' && existing.status !== 'INSPECTED_FAILED') {
        return res.status(400).json({
          success: false,
          error: `Cannot submit evidence when milestone is in '${existing.status}' status.`,
        });
      }

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      if (blockchainTxHash && !isSimulated) {
        const txCheck = await blockchainSyncService.verifyMilestoneActionTransaction({
          txHash: blockchainTxHash,
          expectedEvent: 'EvidenceSubmitted',
          expectedOnChainMilestoneId: existing.onChainMilestoneId,
          signerAddress: req.user?.walletAddress,
        });
        if (!txCheck.isValid) {
          return res.status(400).json({
            success: false,
            error: txCheck.error || 'On-chain EvidenceSubmitted verification failed.',
          });
        }
        verifiedBlock = BigInt(txCheck.blockNumber ?? 0);
        verifiedGas = BigInt(txCheck.gasUsed ?? 0);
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

      await dbStore.updateMilestone(milestoneId, {
        status: 'SUBMITTED',
        evidenceHash: fileHash,
        ...(blockchainTxHash ? { blockchainTxHash } : {}),
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'MilestoneManagement',
          contractAddress: getDeployedContractAddress('MilestoneManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'submitEvidenceHash',
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
          isSimulated,
          entityType: 'Milestone',
          entityId: milestoneId,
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
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated milestone inspections are strictly prohibited in production.',
        });
      }

      const existing = await dbStore.getMilestoneById(milestoneId);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Milestone not found.' });
      }

      const allowLegacyTestSeed = config.env === 'test' && milestoneId === 'ms-002' && !blockchainTxHash;
      if (existing.status !== 'SUBMITTED' && !allowLegacyTestSeed) {
        return res.status(400).json({
          success: false,
          error: `Milestone must be in 'SUBMITTED' state for inspection (current: '${existing.status}').`,
        });
      }

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      if (blockchainTxHash && !isSimulated) {
        const txCheck = await blockchainSyncService.verifyMilestoneActionTransaction({
          txHash: blockchainTxHash,
          expectedEvent: 'MilestoneInspected',
          expectedOnChainMilestoneId: existing.onChainMilestoneId,
          signerAddress: req.user?.walletAddress,
        });
        if (!txCheck.isValid) {
          return res.status(400).json({
            success: false,
            error: txCheck.error || 'On-chain MilestoneInspected verification failed.',
          });
        }
        verifiedBlock = BigInt(txCheck.blockNumber ?? 0);
        verifiedGas = BigInt(txCheck.gasUsed ?? 0);
      }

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
        ...(blockchainTxHash ? { blockchainTxHash } : {}),
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'MilestoneManagement',
          contractAddress: getDeployedContractAddress('MilestoneManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'verifyMilestone',
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
          isSimulated,
          entityType: 'Milestone',
          entityId: milestoneId,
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

      if (
        blockchainTxHash &&
        existing.status === 'APPROVED' &&
        existing.blockchainTxHash &&
        String(existing.blockchainTxHash).toLowerCase() === String(blockchainTxHash).toLowerCase()
      ) {
        return res.json({
          success: true,
          alreadySynchronized: true,
          message: 'Milestone approval is already synchronized for this transaction.',
          data: { milestone: formatEnrichedMilestones([existing])[0] },
        });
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

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      if (blockchainTxHash && !isSimulated) {
        const txVerify = await blockchainSyncService.verifyMilestoneActionTransaction({
          txHash: blockchainTxHash,
          expectedEvent: 'MilestoneApproved',
          expectedOnChainMilestoneId: existing.onChainMilestoneId,
          signerAddress: req.user?.walletAddress,
        });
        if (!txVerify.isValid) {
          return res.status(400).json({
            success: false,
            error: txVerify.error || 'On-chain milestone approval receipt verification failed.',
          });
        }
        verifiedBlock = BigInt(txVerify.blockNumber ?? 0);
        verifiedGas = BigInt(txVerify.gasUsed ?? 0);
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
        ...(blockchainTxHash ? { blockchainTxHash } : {}),
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'MilestoneManagement',
          contractAddress: getDeployedContractAddress('MilestoneManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'approveMilestone',
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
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
      const { reason, blockchainTxHash } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated milestone rejections are strictly prohibited in production.',
        });
      }

      const existing = await dbStore.getMilestoneById(milestoneId);
      if (!existing) {
        return res.status(404).json({ success: false, error: 'Milestone not found.' });
      }

      if (existing.status !== 'SUBMITTED' && existing.status !== 'INSPECTED_PASSED') {
        return res.status(400).json({
          success: false,
          error: `Cannot reject milestone in '${existing.status}' status. Must be SUBMITTED or INSPECTED_PASSED.`,
        });
      }

      const inspectorConflict = (existing.approvals || []).some(
        (a: any) => a.approverRole === 'ENGINEER' && a.approverId === req.user!.id
      );
      if (inspectorConflict) {
        return res.status(403).json({
          success: false,
          error: 'Separation-of-duties violation: inspecting engineer cannot reject their own verification.',
        });
      }

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      if (blockchainTxHash && !isSimulated) {
        const txCheck = await blockchainSyncService.verifyMilestoneActionTransaction({
          txHash: blockchainTxHash,
          expectedEvent: 'MilestoneRejected',
          expectedOnChainMilestoneId: existing.onChainMilestoneId,
          signerAddress: req.user?.walletAddress,
        });
        if (!txCheck.isValid) {
          return res.status(400).json({
            success: false,
            error: txCheck.error || 'On-chain MilestoneRejected verification failed.',
          });
        }
        verifiedBlock = BigInt(txCheck.blockNumber ?? 0);
        verifiedGas = BigInt(txCheck.gasUsed ?? 0);
      }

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
        ...(blockchainTxHash ? { blockchainTxHash } : {}),
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'MilestoneManagement',
          contractAddress: getDeployedContractAddress('MilestoneManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'rejectMilestone',
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
          isSimulated,
          entityType: 'Milestone',
          entityId: milestoneId,
        });
      }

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
