import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise, TenderVerificationStatus } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';
import { getDeployedContractAddress } from '../config/blockchain';
import { config } from '../config/env';
import { buildPublicVerificationMeta } from '../services/governanceHelpers';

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
      } = req.body;

      const isSimulated = Boolean(req.body.isSimulated);
      if (isSimulated && config.env === 'production') {
        return res.status(403).json({
          success: false,
          error: 'Simulated tender creation is strictly prohibited in production.',
        });
      }

      const budget = estimatedBudgetPaise ? BigInt(estimatedBudgetPaise) : inrToPaise(estimatedBudgetRupees);
      if (budget <= 0n) {
        return res.status(400).json({ success: false, error: 'Estimated budget must be greater than zero.' });
      }

      let resolvedOnChainTenderId: bigint | undefined = onChainTenderId ? BigInt(onChainTenderId) : undefined;
      if (blockchainTxHash && !isSimulated) {
        const txCheck = await blockchainSyncService.verifyTransaction(blockchainTxHash);
        if (!txCheck.isValid) {
          return res.status(400).json({
            success: false,
            error: txCheck.error || 'On-chain tender creation receipt verification failed.',
          });
        }
        const emittedTenderId = await blockchainSyncService.extractEmittedEntityId({
          txHash: blockchainTxHash,
          contractName: 'TenderManagement',
          eventName: 'TenderCreated',
          argName: 'tenderId',
        });
        if (emittedTenderId !== null) {
          resolvedOnChainTenderId = emittedTenderId;
        }
      }

      const tenderNumber = `TN/PWD/2026/${Math.floor(100 + Math.random() * 900)}`;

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
        message: 'Tender drafted successfully.',
        data: {
          ...newTender,
          estimatedBudgetPaise: newTender.estimatedBudgetPaise.toString(),
          estimatedBudgetFormatted: formatPaiseToINR(newTender.estimatedBudgetPaise),
          onChainTenderId: newTender.onChainTenderId?.toString(),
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

  static async closeTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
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
      const updated = await dbStore.updateTender(id, { status: 'EVALUATION' });

      return res.json({
        success: true,
        message: 'Bidding window closed. Tender transitioned to EVALUATION phase.',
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
}
