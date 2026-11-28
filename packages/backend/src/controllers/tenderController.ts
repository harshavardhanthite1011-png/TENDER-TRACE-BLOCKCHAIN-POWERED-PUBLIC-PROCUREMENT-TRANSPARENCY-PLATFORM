import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';

export class TenderController {
  static async listTenders(req: Request, res: Response, next: NextFunction) {
    try {
      const { status, departmentId, search } = req.query as any;
      const tenders = dbStore.getTenders({ status, departmentId, search });

      const formatted = tenders.map((t) => ({
        ...t,
        estimatedBudgetPaise: t.estimatedBudgetPaise.toString(),
        estimatedBudgetFormatted: formatPaiseToINR(t.estimatedBudgetPaise),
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
      const tender = dbStore.getTenderById(id);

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
          estimatedBudgetPaise: tender.estimatedBudgetPaise.toString(),
          estimatedBudgetFormatted: formatPaiseToINR(tender.estimatedBudgetPaise),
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

      const budget = estimatedBudgetPaise ? BigInt(estimatedBudgetPaise) : inrToPaise(estimatedBudgetRupees);
      if (budget <= 0n) {
        return res.status(400).json({ success: false, error: 'Estimated budget must be greater than zero.' });
      }

      const tenderNumber = `TN/PWD/2026/${Math.floor(100 + Math.random() * 900)}`;

      const newTender = dbStore.createTender({
        tenderNumber,
        title,
        description,
        departmentId: departmentId || req.user!.departmentId || 'dept-pwd-001',
        estimatedBudgetPaise: budget,
        category: category || 'Roads & Infrastructure',
        location: location || 'Maharashtra',
        bidOpeningDate: bidOpeningDate ? new Date(bidOpeningDate) : new Date(),
        bidClosingDate: new Date(bidClosingDate),
        onChainTenderId: onChainTenderId ? BigInt(onChainTenderId) : undefined,
        blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'TenderManagement',
          contractAddress: '0x5FbDB2315678afecb367f032d93F642f64180aa3',
          methodName: 'createTender',
        });
      }

      dbStore.createAuditLog({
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

      const tender = dbStore.getTenderById(id);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }

      const updated = dbStore.updateTender(id, {
        status: 'PUBLISHED',
        blockchainTxHash: blockchainTxHash || tender.blockchainTxHash,
      });

      dbStore.createAuditLog({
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
        data: updated,
      });
    } catch (err) {
      next(err);
    }
  }

  static async closeTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id } = req.params;
      const updated = dbStore.updateTender(id, { status: 'EVALUATION' });

      return res.json({
        success: true,
        message: 'Bidding window closed. Tender transitioned to EVALUATION phase.',
        data: updated,
      });
    } catch (err) {
      next(err);
    }
  }
}
