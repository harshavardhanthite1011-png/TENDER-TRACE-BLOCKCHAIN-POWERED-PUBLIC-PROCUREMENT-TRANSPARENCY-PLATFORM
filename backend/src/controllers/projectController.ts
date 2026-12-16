import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';

function formatProjectFields(p: any) {
  return {
    ...p,
    onChainProjectId:
      p.onChainProjectId !== undefined && p.onChainProjectId !== null
        ? p.onChainProjectId.toString()
        : undefined,
    budgetAllocated: Boolean(p.budgetAllocated),
    budgetAllocationTxHash: p.budgetAllocationTxHash || undefined,
    totalBudgetPaise: BigInt(p.totalBudgetPaise).toString(),
    totalBudgetFormatted: formatPaiseToINR(BigInt(p.totalBudgetPaise)),
    disbursedAmountPaise: BigInt(p.disbursedAmountPaise || 0n).toString(),
    disbursedAmountFormatted: formatPaiseToINR(BigInt(p.disbursedAmountPaise || 0n)),
  };
}

export class ProjectController {
  static async listProjects(_req: Request, res: Response, next: NextFunction) {
    try {
      const projects = await dbStore.getProjects();

      const formatted = projects.map((p) => ({
        ...formatProjectFields(p),
        milestonesCount: p.milestones?.length || 0,
      }));

      return res.json({
        success: true,
        count: formatted.length,
        data: formatted,
      });
    } catch (err) {
      next(err);
    }
  }

  static async getProjectById(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const project = await dbStore.getProjectById(id);

      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      const totalBudget = BigInt(project.totalBudgetPaise);
      const disbursed = BigInt(project.disbursedAmountPaise || 0n);
      const remaining = totalBudget > disbursed ? totalBudget - disbursed : 0n;

      const formattedMilestones = (project.milestones || []).map((m: any) => ({
        ...m,
        allocatedAmountPaise: m.allocatedAmountPaise.toString(),
        allocatedAmountFormatted: formatPaiseToINR(m.allocatedAmountPaise),
        onChainMilestoneId:
          m.onChainMilestoneId !== undefined && m.onChainMilestoneId !== null
            ? m.onChainMilestoneId.toString()
            : undefined,
      }));

      const formattedPayments = (project.payments || []).map((py: any) => ({
        ...py,
        amountPaise: py.amountPaise.toString(),
        amountFormatted: formatPaiseToINR(py.amountPaise),
        onChainPaymentId:
          py.onChainPaymentId !== undefined && py.onChainPaymentId !== null
            ? py.onChainPaymentId.toString()
            : undefined,
      }));

      return res.json({
        success: true,
        data: {
          ...formatProjectFields(project),
          remainingBudgetPaise: remaining.toString(),
          remainingBudgetFormatted: formatPaiseToINR(remaining),
          milestones: formattedMilestones,
          payments: formattedPayments,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async configureMilestones(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: projectId } = req.params;
      const { milestones } = req.body; // Array of { title, description, allocatedAmountRupees, sequenceNumber }

      const project = await dbStore.getProjectById(projectId);
      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      if (!Array.isArray(milestones) || milestones.length === 0) {
        return res.status(400).json({ success: false, error: 'Milestones array is required.' });
      }

      let totalAllocated = 0n;
      const createdMilestones = [];

      for (let i = 0; i < milestones.length; i++) {
        const item = milestones[i];
        const amount = item.allocatedAmountPaise ? BigInt(item.allocatedAmountPaise) : inrToPaise(item.allocatedAmountRupees);
        totalAllocated += amount;

        const ms = await dbStore.createMilestone({
          projectId: project.id,
          sequenceNumber: item.sequenceNumber || i + 1,
          title: item.title,
          description: item.description || '',
          estimatedDurationDays: item.estimatedDurationDays || 30,
          allocatedAmountPaise: amount,
          onChainMilestoneId: item.onChainMilestoneId ? BigInt(item.onChainMilestoneId) : undefined,
          status: 'PENDING',
        });
        createdMilestones.push(ms);
      }

      return res.status(201).json({
        success: true,
        message: `${createdMilestones.length} milestones successfully configured for project.`,
        data: createdMilestones.map((ms: any) => ({
          ...ms,
          allocatedAmountPaise: BigInt(ms.allocatedAmountPaise).toString(),
          allocatedAmountFormatted: formatPaiseToINR(BigInt(ms.allocatedAmountPaise)),
          onChainMilestoneId: ms.onChainMilestoneId !== undefined && ms.onChainMilestoneId !== null
            ? ms.onChainMilestoneId.toString()
            : undefined,
        })),
      });
    } catch (err) {
      next(err);
    }
  }

  static async allocateBudget(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: projectId } = req.params;
      const { blockchainTxHash, onChainProjectId } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated budget allocations are strictly prohibited in production.',
        });
      }

      const project = await dbStore.getProjectById(projectId);
      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      if (project.budgetAllocated) {
        return res.status(409).json({
          success: false,
          error: 'Project budget has already been allocated.',
        });
      }

      if (!isSimulated && !blockchainTxHash) {
        return res.status(400).json({
          success: false,
          error: 'Confirmed on-chain FundManagement.allocateBudget transaction hash (blockchainTxHash) is required.',
        });
      }

      const resolvedOnChainId =
        onChainProjectId !== undefined && onChainProjectId !== null && onChainProjectId !== ''
          ? BigInt(onChainProjectId)
          : project.onChainProjectId !== undefined && project.onChainProjectId !== null
          ? BigInt(project.onChainProjectId)
          : undefined;

      const totalBudgetPaise = BigInt(project.totalBudgetPaise);

      if (blockchainTxHash && !isSimulated) {
        const verification = await blockchainSyncService.verifyBudgetAllocationTransaction({
          txHash: blockchainTxHash,
          expectedOnChainProjectId: resolvedOnChainId,
          expectedBudgetPaise: totalBudgetPaise,
          signerAddress: req.user?.walletAddress,
        });

        if (!verification.isValid) {
          return res.status(400).json({
            success: false,
            error: verification.error || 'On-chain FundManagement.allocateBudget verification failed.',
          });
        }
      }

      const updated = await dbStore.updateProject(project.id, {
        budgetAllocated: true,
        ...(resolvedOnChainId !== undefined ? { onChainProjectId: resolvedOnChainId } : {}),
        ...(blockchainTxHash ? { budgetAllocationTxHash: blockchainTxHash } : {}),
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'FundManagement',
          contractAddress: getDeployedContractAddress('FundManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'allocateBudget',
          isSimulated,
          entityType: 'Project',
          entityId: project.id,
        });
      }

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'PROJECT_BUDGET_ALLOCATED',
        resourceType: 'Project',
        resourceId: project.id,
        details: {
          projectCode: project.projectCode,
          onChainProjectId: resolvedOnChainId?.toString(),
          totalBudget: formatPaiseToINR(totalBudgetPaise),
          blockchainTxHash: blockchainTxHash || null,
          isSimulated,
        },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Project budget officially allocated in FundManagement.',
        data: formatProjectFields(updated || { ...project, budgetAllocated: true, onChainProjectId: resolvedOnChainId, budgetAllocationTxHash: blockchainTxHash }),
      });
    } catch (err) {
      next(err);
    }
  }
}
