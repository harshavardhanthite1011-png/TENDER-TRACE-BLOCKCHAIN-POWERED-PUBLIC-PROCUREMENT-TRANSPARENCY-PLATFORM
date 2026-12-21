import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise, SEPOLIA_CHAIN_ID } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';
import { formatMilestoneList, formatProjectSummary } from '../services/milestoneFormatter';

function formatProjectFields(p: any, includePrivateDetails = true) {
  return formatProjectSummary(p, includePrivateDetails);
}

export class ProjectController {
  static async listProjects(req: Request, res: Response, next: NextFunction) {
    try {
      const filters: { contractorId?: string; tenderId?: string } = {};
      if (req.user?.role === 'CONTRACTOR') {
        if (!req.user.contractorId) {
          return res.json({ success: true, count: 0, data: [] });
        }
        filters.contractorId = req.user.contractorId;
      }
      if (typeof req.query.tenderId === 'string' && req.query.tenderId.trim()) {
        filters.tenderId = req.query.tenderId.trim();
      }

      const projects = await dbStore.getProjects(filters);
      const includePrivate = Boolean(req.user);

      const formatted = projects.map((p: any) => formatProjectFields(p, includePrivate));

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

      if (
        req.user?.role === 'CONTRACTOR' &&
        (!req.user.contractorId || project.contractorId !== req.user.contractorId)
      ) {
        return res.status(403).json({
          success: false,
          error: 'Access denied: contractors may only inspect contracts assigned to their company.',
        });
      }

      const includePrivate = Boolean(req.user);
      const summary = formatProjectFields(project, includePrivate);

      const rawPayments = project.payments || [];
      const visiblePayments = includePrivate
        ? rawPayments
        : rawPayments.filter((py: any) => py.status === 'SETTLED');

      const formattedPayments = visiblePayments.map((py: any) => ({
        ...py,
        externalBankReference: includePrivate ? py.externalBankReference : undefined,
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
          ...summary,
          payments: formattedPayments,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async getProjectMilestones(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const project = await dbStore.getProjectById(id);
      if (!project) {
        return res.status(404).json({ success: false, error: 'Contract / Project not found.' });
      }

      if (
        req.user?.role === 'CONTRACTOR' &&
        (!req.user.contractorId || project.contractorId !== req.user.contractorId)
      ) {
        return res.status(403).json({
          success: false,
          error: 'Access denied: contractors may only view milestones for their own assigned contracts.',
        });
      }

      const includePrivate = Boolean(req.user);
      const summary = formatProjectFields(project, includePrivate);

      return res.json({
        success: true,
        data: {
          projectId: summary.id,
          projectCode: summary.projectCode,
          title: summary.title,
          status: summary.status,
          budgetAllocated: summary.budgetAllocated,
          totalBudgetPaise: summary.totalBudgetPaise,
          totalBudgetFormatted: summary.totalBudgetFormatted,
          allocatedMilestonesTotalPaise: summary.allocatedMilestonesTotalPaise,
          allocatedMilestonesTotalFormatted: summary.allocatedMilestonesTotalFormatted,
          milestonesCount: summary.milestonesCount,
          milestonesConfigured: summary.milestonesConfigured,
          tender: summary.tender || null,
          contractor: project.contractor
            ? {
                id: project.contractor.id,
                companyName: project.contractor.companyName,
                walletAddress: includePrivate ? project.contractor.walletAddress : undefined,
              }
            : null,
          milestones: summary.milestones,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async configureMilestones(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: projectId } = req.params;
      const { milestones, blockchainTxHash } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated milestone creation is strictly prohibited in production.',
        });
      }

      if (!Array.isArray(milestones) || milestones.length === 0) {
        return res.status(400).json({ success: false, error: 'Milestones array is required.' });
      }

      return await dbStore.withResourceLock(`project-ms:${projectId}`, async () => {
        const project = await dbStore.getProjectById(projectId);
        if (!project) {
          return res.status(404).json({ success: false, error: 'Project not found.' });
        }

        const existingMilestones = await dbStore.getMilestonesByProjectId(project.id);
        const existingSequences = new Set(existingMilestones.map((m: any) => Number(m.sequenceNumber)));
        const existingTotal = existingMilestones.reduce(
          (sum: bigint, m: any) => sum + BigInt(m.allocatedAmountPaise || 0),
          0n
        );

        // Idempotent retry recovery when an identical MilestoneCreated txHash is re-sent
        if (blockchainTxHash && !isSimulated) {
          const existingByHash = existingMilestones.find(
            (m: any) =>
              m.blockchainTxHash &&
              String(m.blockchainTxHash).toLowerCase() === String(blockchainTxHash).toLowerCase()
          );
          if (existingByHash) {
            return res.json({
              success: true,
              alreadySynchronized: true,
              message: 'Milestone creation is already synchronized in PostgreSQL for this transaction.',
              data: formatMilestoneList([existingByHash], {
                projectStartDate: project.startDate,
                projectPayments: project.payments,
                includePrivateDetails: true,
              }),
            });
          }

          const existingTx = await dbStore.findBlockchainTx(String(blockchainTxHash));
          if (
            existingTx &&
            !(
              existingTx.entityType === 'Project' &&
              existingTx.entityId === project.id &&
              existingTx.methodName === 'createMilestone'
            )
          ) {
            return res.status(409).json({
              success: false,
              error: `Transaction replay rejected: ${blockchainTxHash} has already been consumed by another record.`,
            });
          }
        }

        const payloadSequences = new Set<number>();
        let newAllocationSum = 0n;
        const normalizedInputs: Array<{
          sequenceNumber: number;
          title: string;
          description: string;
          estimatedDurationDays: number;
          allocatedAmountPaise: bigint;
          onChainMilestoneId?: bigint;
          blockchainTxHash?: string;
        }> = [];

        for (let i = 0; i < milestones.length; i++) {
          const item = milestones[i];
          const title = String(item.title || '').trim();
          if (!title) {
            return res.status(400).json({
              success: false,
              error: `Milestone #${i + 1} requires a non-empty title.`,
            });
          }
          const sequenceNumber = Number(item.sequenceNumber ?? existingMilestones.length + i + 1);
          if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0) {
            return res.status(400).json({
              success: false,
              error: `Milestone "${title}" must have a positive integer sequenceNumber.`,
            });
          }
          if (payloadSequences.has(sequenceNumber) || existingSequences.has(sequenceNumber)) {
            return res.status(409).json({
              success: false,
              error: `Duplicate milestone sequenceNumber #${sequenceNumber} for contract ${project.projectCode}.`,
            });
          }
          payloadSequences.add(sequenceNumber);

          const amount = item.allocatedAmountPaise
            ? BigInt(item.allocatedAmountPaise)
            : inrToPaise(item.allocatedAmountRupees);
          if (amount <= 0n) {
            return res.status(400).json({
              success: false,
              error: `Milestone #${sequenceNumber} allocated amount must be greater than zero.`,
            });
          }
          newAllocationSum += amount;

          const itemTxHash = String(item.blockchainTxHash || blockchainTxHash || '').trim() || undefined;
          normalizedInputs.push({
            sequenceNumber,
            title,
            description: String(item.description || '').trim(),
            estimatedDurationDays: Math.max(1, Number(item.estimatedDurationDays || 30)),
            allocatedAmountPaise: amount,
            onChainMilestoneId: item.onChainMilestoneId ? BigInt(item.onChainMilestoneId) : undefined,
            blockchainTxHash: itemTxHash,
          });
        }

        const totalBudget = BigInt(project.totalBudgetPaise);
        if (existingTotal + newAllocationSum > totalBudget) {
          return res.status(400).json({
            success: false,
            error: `Cumulative milestone allocation (${formatPaiseToINR(existingTotal + newAllocationSum)}) exceeds contract budget (${formatPaiseToINR(totalBudget)}).`,
          });
        }

        const isSepoliaAnchored =
          Number(project.chainId || project.tender?.chainId) === SEPOLIA_CHAIN_ID ||
          Boolean(blockchainTxHash && !isSimulated);

        if (isSepoliaAnchored && !isSimulated && !normalizedInputs.every((m) => Boolean(m.blockchainTxHash))) {
          if (config.env === 'production') {
            return res.status(400).json({
              success: false,
              error: 'Each milestone must reference a confirmed MilestoneManagement.createMilestone transaction hash.',
            });
          }
        }

        const createdMilestones: any[] = [];
        for (const item of normalizedInputs) {
          let resolvedOnChainId = item.onChainMilestoneId;
          let resolvedChainId: number | null = project.chainId ?? project.tender?.chainId ?? null;
          let resolvedContractAddr: string | null =
            getDeployedContractAddress('MilestoneManagement')?.toLowerCase() || null;
          let verifiedBlock = 0n;
          let verifiedGas = 0n;

          if (item.blockchainTxHash && !isSimulated) {
            const existingTx = await dbStore.findBlockchainTx(item.blockchainTxHash);
            const skipReplayCheck = Boolean(
              existingTx && existingTx.entityType === 'Project' && existingTx.entityId === project.id
            );

            const verification = await blockchainSyncService.verifyMilestoneCreatedTransaction({
              txHash: item.blockchainTxHash,
              expectedOnChainProjectId: project.onChainProjectId,
              expectedSequenceNumber: item.sequenceNumber,
              expectedAllocatedAmountPaise: item.allocatedAmountPaise,
              signerAddress: req.user?.walletAddress,
              overrides: skipReplayCheck ? { skipReplayCheck: true } : undefined,
            });

            if (!verification.isValid || verification.onChainMilestoneId === undefined) {
              return res.status(400).json({
                success: false,
                error: verification.error || 'On-chain MilestoneCreated receipt verification failed.',
              });
            }

            resolvedOnChainId = verification.onChainMilestoneId;
            resolvedChainId = verification.chainId ?? SEPOLIA_CHAIN_ID;
            resolvedContractAddr = verification.contractAddress || resolvedContractAddr;
            verifiedBlock = BigInt(verification.blockNumber ?? 0);
            verifiedGas = BigInt(verification.gasUsed ?? 0);
          }

          const ms = await dbStore.createMilestone({
            projectId: project.id,
            sequenceNumber: item.sequenceNumber,
            title: item.title,
            description: item.description,
            estimatedDurationDays: item.estimatedDurationDays,
            allocatedAmountPaise: item.allocatedAmountPaise,
            onChainMilestoneId: resolvedOnChainId,
            chainId: resolvedChainId,
            contractAddress: resolvedContractAddr,
            blockchainTxHash: item.blockchainTxHash || null,
            status: 'PENDING',
          });
          createdMilestones.push(ms);

          if (item.blockchainTxHash && !dbStore.findBlockchainTx(item.blockchainTxHash)) {
            await blockchainSyncService.recordConfirmedTransaction({
              txHash: item.blockchainTxHash,
              contractName: 'MilestoneManagement',
              contractAddress: resolvedContractAddr || '0x0000000000000000000000000000000000000000',
              methodName: 'createMilestone',
              blockNumber: verifiedBlock,
              gasUsed: verifiedGas,
              isSimulated,
              entityType: 'Milestone',
              entityId: ms.id,
            });
          }
        }

        await dbStore.createAuditLog({
          userId: req.user!.id,
          userRole: req.user!.role,
          action: 'MILESTONE_CONFIGURED',
          resourceType: 'Project',
          resourceId: project.id,
          details: {
            projectCode: project.projectCode,
            count: createdMilestones.length,
            sequences: createdMilestones.map((m) => m.sequenceNumber),
          },
          ipAddress: req.ip,
        });

        return res.status(201).json({
          success: true,
          message: `${createdMilestones.length} milestone(s) successfully configured for contract ${project.projectCode}.`,
          data: formatMilestoneList(createdMilestones, {
            projectStartDate: project.startDate,
            projectPayments: project.payments,
            includePrivateDetails: true,
          }),
        });
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Idempotent recovery endpoint for a confirmed MilestoneManagement.createMilestone transaction.
   */
  static async syncMilestone(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: projectId } = req.params;
      const txHash = String(req.body?.txHash || req.body?.blockchainTxHash || '').trim();
      if (!txHash) {
        return res.status(400).json({
          success: false,
          error: 'Transaction hash (blockchainTxHash) is required to synchronize milestone.',
        });
      }

      const project = await dbStore.getProjectById(projectId);
      if (!project) {
        return res.status(404).json({ success: false, error: 'Project not found.' });
      }

      const existingByHash = (project.milestones || []).find(
        (m: any) => m.blockchainTxHash && String(m.blockchainTxHash).toLowerCase() === txHash.toLowerCase()
      );
      if (existingByHash) {
        return res.json({
          success: true,
          alreadySynchronized: true,
          message: 'Milestone is already synchronized for this Sepolia transaction.',
          data: formatMilestoneList([existingByHash], {
            projectStartDate: project.startDate,
            projectPayments: project.payments,
            includePrivateDetails: true,
          })[0],
        });
      }

      const verification = await blockchainSyncService.verifyMilestoneCreatedTransaction({
        txHash,
        expectedOnChainProjectId: project.onChainProjectId,
        signerAddress: req.user?.walletAddress,
      });

      if (!verification.isValid || verification.onChainMilestoneId === undefined) {
        return res.status(400).json({
          success: false,
          error: verification.error || 'MilestoneCreated receipt verification failed.',
        });
      }

      const ms = await dbStore.createMilestone({
        projectId: project.id,
        sequenceNumber: verification.emittedSequenceNumber || (project.milestones?.length || 0) + 1,
        title: String(req.body?.title || verification.emittedTitle || 'Configured Milestone').trim(),
        description: String(req.body?.description || '').trim(),
        estimatedDurationDays: Math.max(1, Number(req.body?.estimatedDurationDays || 30)),
        allocatedAmountPaise: verification.emittedAllocatedAmountPaise || 0n,
        onChainMilestoneId: verification.onChainMilestoneId,
        chainId: verification.chainId ?? SEPOLIA_CHAIN_ID,
        contractAddress: verification.contractAddress || null,
        blockchainTxHash: txHash,
        status: 'PENDING',
      });

      await blockchainSyncService.recordConfirmedTransaction({
        txHash,
        contractName: 'MilestoneManagement',
        contractAddress: verification.contractAddress || '0x0000000000000000000000000000000000000000',
        methodName: 'createMilestone',
        blockNumber: BigInt(verification.blockNumber ?? 0),
        gasUsed: BigInt(verification.gasUsed ?? 0),
        isSimulated: false,
        entityType: 'Milestone',
        entityId: ms.id,
      });

      return res.status(201).json({
        success: true,
        alreadySynchronized: false,
        message: 'Confirmed milestone synchronized from Sepolia into PostgreSQL.',
        data: formatMilestoneList([ms], {
          projectStartDate: project.startDate,
          projectPayments: project.payments,
          includePrivateDetails: true,
        })[0],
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
        if (
          blockchainTxHash &&
          project.budgetAllocationTxHash &&
          String(project.budgetAllocationTxHash).toLowerCase() === String(blockchainTxHash).toLowerCase()
        ) {
          return res.json({
            success: true,
            alreadySynchronized: true,
            message: 'Project budget allocation is already synchronized for this Sepolia transaction.',
            data: formatProjectFields(project),
          });
        }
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

      let verifiedBlock = 0n;
      let verifiedGas = 0n;
      let existingSameProjectTx = false;

      if (blockchainTxHash && !isSimulated) {
        const existingTx = await dbStore.findBlockchainTx(blockchainTxHash);
        if (existingTx) {
          if (
            existingTx.entityType === 'Project' &&
            existingTx.entityId === project.id &&
            existingTx.methodName === 'allocateBudget' &&
            !(existingTx as any).isSimulated
          ) {
            existingSameProjectTx = true;
          } else {
            return res.status(409).json({
              success: false,
              error: `Transaction replay rejected: ${blockchainTxHash} has already been consumed by another record.`,
            });
          }
        }

        const verification = await blockchainSyncService.verifyBudgetAllocationTransaction({
          txHash: blockchainTxHash,
          expectedOnChainProjectId: resolvedOnChainId,
          expectedBudgetPaise: totalBudgetPaise,
          signerAddress: req.user?.walletAddress,
          overrides: existingSameProjectTx ? { skipReplayCheck: true } : undefined,
        });

        if (!verification.isValid) {
          return res.status(400).json({
            success: false,
            error: verification.error || 'On-chain FundManagement.allocateBudget verification failed.',
          });
        }
        verifiedBlock = BigInt(verification.blockNumber ?? 0);
        verifiedGas = BigInt(verification.gasUsed ?? 0);
      }

      const updated = await dbStore.updateProject(project.id, {
        budgetAllocated: true,
        ...(resolvedOnChainId !== undefined ? { onChainProjectId: resolvedOnChainId } : {}),
        ...(blockchainTxHash ? { budgetAllocationTxHash: blockchainTxHash } : {}),
      });

      if (blockchainTxHash && !existingSameProjectTx) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'FundManagement',
          contractAddress: getDeployedContractAddress('FundManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'allocateBudget',
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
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
