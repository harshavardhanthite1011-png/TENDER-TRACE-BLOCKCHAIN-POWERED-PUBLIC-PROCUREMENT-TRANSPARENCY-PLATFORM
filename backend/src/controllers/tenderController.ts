import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise, TenderVerificationStatus, resolveOnChainId } from '@tendertrace/shared';
import { ethers } from 'ethers';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';
import { buildPublicVerificationMeta } from '../services/governanceHelpers';
import { formatProjectSummary } from '../services/milestoneFormatter';

function normalizePlannedMilestones(raw: any, maxBudgetPaise?: bigint): any[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  let sum = 0n;
  const seenSeq = new Set<number>();
  const normalized = raw.map((item: any, idx: number) => {
    const title = String(item?.title || '').trim();
    if (!title) {
      throw Object.assign(new Error(`Planned milestone #${idx + 1} must include a non-empty title.`), {
        statusCode: 400,
      });
    }
    const sequenceNumber = Number(item?.sequenceNumber ?? idx + 1);
    if (!Number.isInteger(sequenceNumber) || sequenceNumber <= 0 || seenSeq.has(sequenceNumber)) {
      throw Object.assign(new Error(`Invalid or duplicate planned milestone sequenceNumber #${sequenceNumber}.`), {
        statusCode: 400,
      });
    }
    seenSeq.add(sequenceNumber);
    const amount = item?.allocatedAmountPaise
      ? BigInt(item.allocatedAmountPaise)
      : item?.allocatedAmountRupees
      ? inrToPaise(item.allocatedAmountRupees)
      : 0n;
    if (amount <= 0n) {
      throw Object.assign(new Error(`Planned milestone #${sequenceNumber} amount must be greater than zero.`), {
        statusCode: 400,
      });
    }
    sum += amount;
    return {
      sequenceNumber,
      title,
      description: String(item?.description || '').trim(),
      estimatedDurationDays: Math.max(1, Number(item?.estimatedDurationDays || 30)),
      allocatedAmountPaise: amount.toString(),
    };
  });
  if (maxBudgetPaise !== undefined && sum > maxBudgetPaise) {
    throw Object.assign(
      new Error(
        `Planned milestone schedule total (${formatPaiseToINR(sum)}) exceeds tender budget (${formatPaiseToINR(maxBudgetPaise)}).`
      ),
      { statusCode: 400 }
    );
  }
  return normalized;
}

const INVALIDATED_VERIFICATION_STATES = new Set<string>([
  TenderVerificationStatus.REJECTED,
  TenderVerificationStatus.SUSPENDED,
  TenderVerificationStatus.CANCELLED,
  TenderVerificationStatus.ARCHIVED,
]);

export class TenderController {
  static async listTenders(req: Request, res: Response, next: NextFunction) {
    try {
      const { status, departmentId, search } = req.query as any;
      const tenders = await dbStore.getTenders({ status, departmentId, search });

      const formatted = tenders.map((t: any) => ({
        ...t,
        ...buildPublicVerificationMeta(t),
        estimatedBudgetPaise: t.estimatedBudgetPaise.toString(),
        estimatedBudgetFormatted: formatPaiseToINR(t.estimatedBudgetPaise),
        onChainTenderId: t.onChainTenderId !== undefined && t.onChainTenderId !== null
          ? t.onChainTenderId.toString()
          : undefined,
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

  static async getTenderById(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const tender = await dbStore.getTenderById(id);

      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }

      // Filter bids if requester is not authorized department officer/admin
      let sanitizedBids = tender.bids || [];
      const userRole = req.user?.role;
      if (userRole !== 'GOVERNMENT_ADMIN' && userRole !== 'DEPARTMENT_OFFICER') {
        sanitizedBids = sanitizedBids.map((b: any) => ({
          id: b.id,
          contractorId: b.contractorId,
          status: b.status,
          submittedAt: b.submittedAt,
          commitmentHash: b.commitmentHash,
          // Hide amount if not awarded or revealed
          bidAmountFormatted: b.status === 'ACCEPTED' ? formatPaiseToINR(b.bidAmountPaise) : 'Sealed',
        }));
      }

      return res.json({
        success: true,
        data: {
          ...tender,
          ...buildPublicVerificationMeta(tender),
          estimatedBudgetPaise: tender.estimatedBudgetPaise.toString(),
          estimatedBudgetFormatted: formatPaiseToINR(tender.estimatedBudgetPaise),
          onChainTenderId: tender.onChainTenderId !== undefined && tender.onChainTenderId !== null
            ? tender.onChainTenderId.toString()
            : undefined,
          award: tender.award
            ? {
              ...tender.award,
              awardedAmountPaise: tender.award.awardedAmountPaise.toString(),
              awardedAmountFormatted: formatPaiseToINR(tender.award.awardedAmountPaise),
            }
            : tender.award,
          project: tender.project
            ? {
              ...tender.project,
              totalBudgetPaise: BigInt(tender.project.totalBudgetPaise).toString(),
              disbursedAmountPaise: BigInt(tender.project.disbursedAmountPaise || 0n).toString(),
            }
            : tender.project,
          bids: sanitizedBids,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async getTenderMilestones(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const tender = await dbStore.getTenderById(id);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }

      const project = await dbStore.getProjectByTenderId(tender.id);
      if (!project) {
        return res.json({
          success: true,
          data: {
            tenderId: tender.id,
            tenderNumber: tender.tenderNumber,
            tenderTitle: tender.title,
            tenderStatus: tender.status,
            awarded: false,
            project: null,
            milestonesCount: 0,
            milestonesConfigured: false,
            milestones: [],
            plannedMilestones: Array.isArray((tender as any).plannedMilestones)
              ? (tender as any).plannedMilestones
              : null,
            message:
              'Tender has not been awarded yet. Contract milestone schedules are initialized only after award.',
          },
        });
      }

      if (
        req.user?.role === 'CONTRACTOR' &&
        (!req.user.contractorId || project.contractorId !== req.user.contractorId)
      ) {
        return res.status(403).json({
          success: false,
          error: 'Access denied: contractors may only inspect milestones for their own awarded contracts.',
        });
      }

      const summary = formatProjectSummary(project, Boolean(req.user));
      return res.json({
        success: true,
        data: {
          tenderId: tender.id,
          tenderNumber: tender.tenderNumber,
          tenderTitle: tender.title,
          tenderStatus: tender.status,
          awarded: true,
          project: {
            id: summary.id,
            projectCode: summary.projectCode,
            title: summary.title,
            status: summary.status,
            budgetAllocated: summary.budgetAllocated,
            totalBudgetFormatted: summary.totalBudgetFormatted,
          },
          milestonesCount: summary.milestonesCount,
          milestonesConfigured: summary.milestonesConfigured,
          milestones: summary.milestones,
          plannedMilestones: Array.isArray((tender as any).plannedMilestones)
            ? (tender as any).plannedMilestones
            : null,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async createTender(req: Request, res: Response, next: NextFunction) {
    try {
      const {
        title,
        description,
        estimatedBudgetPaise,
        estimatedBudgetRupees,
        category,
        location,
        bidOpeningDate,
        bidClosingDate,
        departmentId,
        onChainTenderId,
        blockchainTxHash,
        plannedMilestones,
      } = req.body;

      const isSimulated = Boolean(req.body.isSimulated);
      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated tender creation is strictly prohibited in production.',
        });
      }

      const budgetHint = estimatedBudgetPaise
        ? BigInt(estimatedBudgetPaise)
        : estimatedBudgetRupees
        ? inrToPaise(estimatedBudgetRupees)
        : undefined;
      const validatedPlannedMilestones = plannedMilestones
        ? normalizePlannedMilestones(plannedMilestones, budgetHint)
        : null;

      if (blockchainTxHash && !isSimulated) {
        const synced = await blockchainSyncService.synchronizeTenderFromReceipt({
          txHash: String(blockchainTxHash).trim(),
          description,
          category,
          location,
          departmentId: departmentId || req.user!.departmentId,
          createdById: req.user!.id,
          actorId: req.user!.id,
          actorRole: req.user!.role,
          auditIp: req.ip,
        });

        if (!synced.isValid || !synced.tender) {
          return res.status(synced.status === 'PENDING' ? 202 : 400).json({
            success: false,
            syncStatus: synced.status || 'FAILED',
            error: synced.error || 'On-chain tender creation receipt verification failed.',
          });
        }

        let tenderRecord = synced.tender;
        if (validatedPlannedMilestones) {
          const updatedTender = await dbStore.updateTender(tenderRecord.id, {
            plannedMilestones: validatedPlannedMilestones,
          });
          if (updatedTender) tenderRecord = updatedTender;
        }
        return res.status(synced.alreadySynced ? 200 : 201).json({
          success: true,
          alreadySynced: Boolean(synced.alreadySynced),
          syncStatus: 'SYNCED',
          message: synced.alreadySynced
            ? 'On-chain tender was already synchronized into PostgreSQL.'
            : 'Tender verified on-chain and synchronized into PostgreSQL.',
          data: {
            ...tenderRecord,
            estimatedBudgetPaise: tenderRecord.estimatedBudgetPaise.toString(),
            estimatedBudgetFormatted: formatPaiseToINR(tenderRecord.estimatedBudgetPaise),
            onChainTenderId: tenderRecord.onChainTenderId?.toString(),
            blockNumber: tenderRecord.blockNumber?.toString(),
          },
        });
      }

      if (!blockchainTxHash && !isSimulated && config.env === 'production') {
        return res.status(400).json({
          success: false,
          error: 'A confirmed Sepolia blockchainTxHash is required in production.',
        });
      }

      const budget = estimatedBudgetPaise ? BigInt(estimatedBudgetPaise) : inrToPaise(estimatedBudgetRupees);
      if (budget <= 0n) {
        return res.status(400).json({ success: false, error: 'Estimated budget must be greater than zero.' });
      }

      const resolvedOnChainTenderId: bigint | undefined = onChainTenderId ? BigInt(onChainTenderId) : undefined;
      const tenderNumber = req.body.tenderNumber || `TN/PWD/2026/${Math.floor(100 + Math.random() * 900)}`;

      const departments = await dbStore.getDepartments();
      const resolvedDepartmentId = departmentId || req.user!.departmentId || departments[0]?.id;
      if (!resolvedDepartmentId) {
        return res.status(400).json({ success: false, error: 'No government department configured.' });
      }

      const newTender = await dbStore.createTender({
        tenderNumber,
        title,
        description,
        departmentId: resolvedDepartmentId,
        estimatedBudgetPaise: budget,
        category: category || 'Roads & Infrastructure',
        location: location || 'Maharashtra',
        bidOpeningDate: bidOpeningDate ? new Date(bidOpeningDate) : new Date(),
        bidClosingDate: new Date(bidClosingDate),
        onChainTenderId: resolvedOnChainTenderId,
        blockchainTxHash,
        syncStatus: blockchainTxHash ? 'SYNCED' : 'LOCAL_ONLY',
        plannedMilestones: validatedPlannedMilestones,
        createdById: req.user!.id,
        verificationStatus: TenderVerificationStatus.PENDING_REVIEW,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'TenderManagement',
          contractAddress: getDeployedContractAddress('TenderManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'createTender',
          isSimulated,
          entityType: 'Tender',
          entityId: newTender.id,
        });
      }

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'TENDER_CREATED',
        resourceType: 'Tender',
        resourceId: newTender.id,
        details: { tenderNumber: newTender.tenderNumber, budget: formatPaiseToINR(budget) },
        ipAddress: req.ip,
      });

      return res.status(201).json({
        success: true,
        syncStatus: newTender.syncStatus || 'LOCAL_ONLY',
        message: 'Tender drafted successfully.',
        data: {
          ...newTender,
          estimatedBudgetPaise: newTender.estimatedBudgetPaise.toString(),
          estimatedBudgetFormatted: formatPaiseToINR(newTender.estimatedBudgetPaise),
          onChainTenderId: newTender.onChainTenderId?.toString(),
          blockNumber: newTender.blockNumber?.toString(),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  /**
   * Idempotent synchronization endpoint for retrying or recovering a mined TenderCreated
   * transaction without submitting a second blockchain transaction.
   */
  static async syncTender(req: Request, res: Response, next: NextFunction) {
    try {
      const txHash = String(req.body?.txHash || req.body?.blockchainTxHash || '').trim();
      if (!txHash) {
        return res.status(400).json({
          success: false,
          error: 'Transaction hash (`txHash`) is required to synchronize tender from blockchain.',
        });
      }

      const synced = await blockchainSyncService.synchronizeTenderFromReceipt({
        txHash,
        description: req.body?.description,
        category: req.body?.category,
        location: req.body?.location,
        departmentId: req.body?.departmentId || req.user?.departmentId,
        createdById: req.user?.id || null,
        actorId: req.user?.id || null,
        actorRole: req.user?.role || null,
        auditIp: req.ip,
      });

      if (!synced.isValid || !synced.tender) {
        return res.status(synced.status === 'PENDING' ? 202 : 400).json({
          success: false,
          syncStatus: synced.status || 'FAILED',
          error: synced.error || 'Blockchain synchronization failed.',
        });
      }

      const tenderRecord = synced.tender;
      return res.status(synced.alreadySynced ? 200 : 201).json({
        success: true,
        alreadySynced: Boolean(synced.alreadySynced),
        syncStatus: 'SYNCED',
        message: synced.alreadySynced
          ? 'Tender already synchronized in PostgreSQL.'
          : 'Tender verified on-chain and synchronized into PostgreSQL.',
        data: {
          ...tenderRecord,
          estimatedBudgetPaise: tenderRecord.estimatedBudgetPaise.toString(),
          estimatedBudgetFormatted: formatPaiseToINR(tenderRecord.estimatedBudgetPaise),
          onChainTenderId: tenderRecord.onChainTenderId?.toString(),
          blockNumber: tenderRecord.blockNumber?.toString(),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async publishTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const { blockchainTxHash } = req.body;
      const isSimulated = Boolean(req.body.isSimulated);

      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated tender publishing is strictly prohibited in production.',
        });
      }

      const tender = await dbStore.getTenderById(id);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }
      if (tender.isArchived || INVALIDATED_VERIFICATION_STATES.has(tender.verificationStatus)) {
        return res.status(403).json({
          success: false,
          error: `Tender is administratively marked '${tender.isArchived ? 'ARCHIVED' : tender.verificationStatus}' and cannot be published.`,
        });
      }

      if (blockchainTxHash && !isSimulated) {
        const txCheck = await blockchainSyncService.verifyTransaction(blockchainTxHash);
        if (!txCheck.isValid) {
          return res.status(400).json({
            success: false,
            error: txCheck.error || 'On-chain tender publish receipt verification failed.',
          });
        }
      }

      const updated = await dbStore.updateTender(id, {
        status: 'PUBLISHED',
        blockchainTxHash: blockchainTxHash || tender.blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'TenderManagement',
          contractAddress: getDeployedContractAddress('TenderManagement') || '0x0000000000000000000000000000000000000000',
          methodName: 'publishTender',
          isSimulated,
          entityType: 'Tender',
          entityId: id,
        });
      }

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'TENDER_PUBLISHED',
        resourceType: 'Tender',
        resourceId: id,
        details: { tenderNumber: tender.tenderNumber, status: 'PUBLISHED' },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: 'Tender published to public transparency portal.',
        data: updated
          ? {
            ...updated,
            estimatedBudgetPaise: updated.estimatedBudgetPaise.toString(),
            estimatedBudgetFormatted: formatPaiseToINR(updated.estimatedBudgetPaise),
            onChainTenderId: updated.onChainTenderId !== undefined && updated.onChainTenderId !== null
              ? updated.onChainTenderId.toString()
              : undefined,
          }
          : updated,
      });
    } catch (err) {
      next(err);
    }
  }

  static async getClosureStatus(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const tender = await dbStore.getTenderById(id);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }

      const bids = await dbStore.getBidsForTender(tender.id);
      const committedCount = bids.filter((b: any) => b.status === 'SUBMITTED_COMMITMENT').length;
      const revealedCount = bids.filter((b: any) => b.status === 'REVEALED' || b.status === 'ACCEPTED').length;
      const totalBids = bids.length;

      const isSepoliaAnchored =
        Number(tender.chainId) === 11155111 &&
        tender.onChainTenderId !== null &&
        tender.onChainTenderId !== undefined;

      const openingMs = tender.bidOpeningDate ? new Date(tender.bidOpeningDate).getTime() : NaN;
      const bidOpeningTime = Number.isFinite(openingMs) ? Math.floor(openingMs / 1000) : null;
      const openingDateIso = bidOpeningTime !== null ? new Date(bidOpeningTime * 1000).toISOString() : null;
      const dbClosingMs = tender.bidClosingDate ? new Date(tender.bidClosingDate).getTime() : NaN;
      const dbClosingTime = Number.isFinite(dbClosingMs) ? Math.floor(dbClosingMs / 1000) : null;

      if (isSepoliaAnchored) {
        const onChainState = await blockchainSyncService.getTenderOnChainClosureState(
          tender.onChainTenderId
        );

        const closureConfirmedOnChain = Boolean(onChainState.available && onChainState.closureConfirmedOnChain);
        const canRevealBids = Boolean(onChainState.available && onChainState.canRevealOnChain);
        const canCloseOnChain = Boolean(onChainState.available && onChainState.canCloseOnChain);
        const pgOutOfSync = tender.status === 'EVALUATION' && onChainState.available && !closureConfirmedOnChain;

        const effectiveClosingTime =
          onChainState.available && onChainState.bidClosingTime !== null
            ? onChainState.bidClosingTime
            : dbClosingTime;
        const effectiveBlockTimestamp =
          onChainState.available && onChainState.currentBlockTimestamp !== null
            ? onChainState.currentBlockTimestamp
            : Math.floor(Date.now() / 1000);
        const effectiveDeadlineReached = onChainState.available
          ? onChainState.deadlineReached
          : effectiveClosingTime !== null
            ? effectiveBlockTimestamp >= effectiveClosingTime
            : false;
        const effectiveSecondsRemaining = onChainState.available
          ? onChainState.secondsRemaining
          : effectiveClosingTime !== null
            ? Math.max(0, effectiveClosingTime - effectiveBlockTimestamp)
            : null;
        const openingReached =
          bidOpeningTime !== null ? effectiveBlockTimestamp >= bidOpeningTime : true;
        const canSubmitCommitment = onChainState.available
          ? onChainState.onChainStatus === 'PUBLISHED' && !effectiveDeadlineReached && openingReached
          : tender.status === 'PUBLISHED' && !effectiveDeadlineReached && openingReached;

        return res.json({
          success: true,
          data: {
            tenderId: tender.id,
            tenderNumber: tender.tenderNumber,
            onChainTenderId: tender.onChainTenderId.toString(),
            isSepoliaAnchored: true,
            pgStatus: tender.status,
            onChainStatus: onChainState.onChainStatus,
            bidOpeningTime,
            openingDateIso,
            openingReached,
            bidClosingTime: effectiveClosingTime,
            closingDateIso: effectiveClosingTime !== null ? new Date(effectiveClosingTime * 1000).toISOString() : null,
            currentBlockTimestamp: effectiveBlockTimestamp,
            secondsRemaining: effectiveSecondsRemaining,
            deadlineReached: effectiveDeadlineReached,
            canSubmitCommitment,
            canCloseOnChain,
            canRevealBids,
            closureConfirmedOnChain,
            canReviewRevealedBids: closureConfirmedOnChain && revealedCount > 0,
            canEvaluateAndAward: closureConfirmedOnChain && revealedCount > 0 && tender.status !== 'AWARDED',
            totalBids,
            committedCount,
            revealedCount,
            pgOutOfSync,
            rpcAvailable: onChainState.available,
            rpcError: onChainState.rpcError || null,
          },
        });
      }

      // Non-Sepolia legacy/local test record
      const nowSec = Math.floor(Date.now() / 1000);
      const isClosedLocally = ['EVALUATION', 'AWARDED', 'CLOSED'].includes(tender.status);
      const deadlineReached = dbClosingTime !== null ? nowSec >= dbClosingTime : false;
      const openingReached = bidOpeningTime !== null ? nowSec >= bidOpeningTime : true;
      const closureConfirmed = isClosedLocally;
      const canSubmitCommitment = tender.status === 'PUBLISHED' && !deadlineReached && openingReached;

      return res.json({
        success: true,
        data: {
          tenderId: tender.id,
          tenderNumber: tender.tenderNumber,
          onChainTenderId: tender.onChainTenderId !== undefined && tender.onChainTenderId !== null
            ? tender.onChainTenderId.toString()
            : null,
          isSepoliaAnchored: false,
          pgStatus: tender.status,
          onChainStatus: tender.status,
          bidOpeningTime,
          openingDateIso,
          openingReached,
          bidClosingTime: dbClosingTime,
          closingDateIso: dbClosingTime !== null ? new Date(dbClosingTime * 1000).toISOString() : null,
          currentBlockTimestamp: nowSec,
          secondsRemaining: dbClosingTime !== null ? Math.max(0, dbClosingTime - nowSec) : 0,
          deadlineReached,
          canSubmitCommitment,
          canCloseOnChain: tender.status === 'PUBLISHED',
          canRevealBids: isClosedLocally || deadlineReached,
          closureConfirmedOnChain: closureConfirmed,
          canReviewRevealedBids: closureConfirmed && revealedCount > 0,
          canEvaluateAndAward: closureConfirmed && revealedCount > 0 && tender.status !== 'AWARDED',
          totalBids,
          committedCount,
          revealedCount,
          pgOutOfSync: false,
          rpcAvailable: false,
          rpcError: null,
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async closeTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const blockchainTxHash = String(req.body?.blockchainTxHash || '').trim();
      const isSimulated = Boolean(req.body?.isSimulated);

      const tender = await dbStore.getTenderById(id);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }
      if (tender.isArchived || INVALIDATED_VERIFICATION_STATES.has(tender.verificationStatus)) {
        return res.status(403).json({
          success: false,
          error: `Tender is administratively marked '${tender.isArchived ? 'ARCHIVED' : tender.verificationStatus}' and cannot be closed.`,
        });
      }
      if (['AWARDED', 'CLOSED', 'CANCELLED'].includes(tender.status)) {
        return res.status(409).json({
          success: false,
          error: `Tender cannot be closed in current status '${tender.status}'.`,
        });
      }

      const isSepoliaAnchored =
        Number(tender.chainId) === 11155111 &&
        tender.onChainTenderId !== null &&
        tender.onChainTenderId !== undefined;

      if (isSimulated && (config.env === 'production' || isSepoliaAnchored)) {
        return res.status(403).json({
          success: false,
          error: isSepoliaAnchored
            ? 'Simulated closure is forbidden for Sepolia-anchored tenders. Submit a confirmed TenderManagement.closeTender() transaction hash.'
            : 'Simulated tender closure is strictly prohibited in production.',
        });
      }

      let verifiedBlock = 0n;
      let verifiedGas = 0n;

      if (!isSimulated) {
        const expectedOnChainId = BigInt(
          resolveOnChainId(tender.tenderNumber || tender.id, tender.onChainTenderId)
        );

        if (blockchainTxHash) {
          const txVerify = await blockchainSyncService.verifyTenderClosedTransaction({
            txHash: blockchainTxHash,
            expectedOnChainTenderId: expectedOnChainId,
            signerWallet: req.user?.walletAddress || null,
          });
          if (!txVerify.isValid || !txVerify.data) {
            return res.status(txVerify.status === 'PENDING' ? 409 : 400).json({
              success: false,
              txStatus: txVerify.status,
              error:
                txVerify.error ||
                'Sepolia TenderManagement.closeTender verification failed. Bidding remains open on-chain.',
            });
          }
          verifiedBlock = txVerify.data.blockNumber;
          verifiedGas = txVerify.data.gasUsed;
        } else {
          // Without a txHash, permit sync ONLY if Sepolia TenderManagement ALREADY confirms EVALUATION/closed
          const onChainState = await blockchainSyncService.getTenderOnChainClosureState(expectedOnChainId);
          if (!onChainState.available || !onChainState.closureConfirmedOnChain) {
            const closingStr = onChainState.bidClosingTime
              ? new Date(onChainState.bidClosingTime * 1000).toISOString()
              : new Date(tender.bidClosingDate).toISOString();
            return res.status(400).json({
              success: false,
              error: onChainState.available && !onChainState.deadlineReached
                ? `Cannot close bidding before on-chain bidClosingTime (${closingStr}). TenderManagement.closeTender() enforces block.timestamp >= bidClosingTime.`
                : 'Confirmed Sepolia TenderManagement.closeTender() transaction hash (blockchainTxHash) is required before PostgreSQL can transition to EVALUATION.',
            });
          }
        }
      }

      const updated = await dbStore.updateTender(id, { status: 'EVALUATION' });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'TenderManagement',
          contractAddress: getDeployedContractAddress('TenderManagement') || ethers.ZeroAddress,
          methodName: 'closeTender',
          blockNumber: verifiedBlock,
          gasUsed: verifiedGas,
          isSimulated,
          entityType: 'Tender',
          entityId: tender.id,
        });
      }

      await dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'TENDER_CLOSED',
        resourceType: 'Tender',
        resourceId: tender.id,
        previousValue: tender.status,
        newValue: 'EVALUATION',
        blockchainTxHash: blockchainTxHash || null,
        details: {
          tenderNumber: tender.tenderNumber,
          onChainVerified: !isSimulated,
        },
        ipAddress: req.ip,
      });

      return res.json({
        success: true,
        message: isSimulated
          ? 'Bidding window closed (simulated).'
          : 'Bidding closure confirmed on Sepolia and synchronized to PostgreSQL.',
        data: updated
          ? {
            ...updated,
            estimatedBudgetPaise: updated.estimatedBudgetPaise.toString(),
            estimatedBudgetFormatted: formatPaiseToINR(updated.estimatedBudgetPaise),
            onChainTenderId: updated.onChainTenderId !== undefined && updated.onChainTenderId !== null
              ? updated.onChainTenderId.toString()
              : undefined,
            closureConfirmedOnChain: !isSimulated,
          }
          : updated,
      });
    } catch (err) {
      next(err);
    }
  }
}
