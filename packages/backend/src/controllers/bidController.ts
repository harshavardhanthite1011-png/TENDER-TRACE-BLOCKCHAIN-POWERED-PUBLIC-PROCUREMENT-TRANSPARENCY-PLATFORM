import { Request, Response, NextFunction } from 'express';
import { dbStore } from '../db/prisma';
import { formatPaiseToINR, inrToPaise } from '@tendertrace/shared';
import { blockchainSyncService } from '../services/blockchainSyncService';

export class BidController {
  static async submitCommitment(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: tenderId } = req.params;
      const { commitmentHash, blockchainTxHash } = req.body;
      const contractorId = req.user!.contractorId || 'contractor-apex-001';

      if (!commitmentHash) {
        return res.status(400).json({ success: false, error: 'Cryptographic commitmentHash is required.' });
      }

      const tender = dbStore.getTenderById(tenderId);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }

      const newBid = dbStore.createBid({
        tenderId: tender.id,
        contractorId,
        commitmentHash,
        status: 'SUBMITTED_COMMITMENT',
        blockchainTxHash,
      });

      if (blockchainTxHash) {
        await blockchainSyncService.recordConfirmedTransaction({
          txHash: blockchainTxHash,
          contractName: 'BiddingSystem',
          contractAddress: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512',
          methodName: 'submitBidCommitment',
        });
      }

      dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'BID_COMMITMENT_SUBMITTED',
        resourceType: 'Bid',
        resourceId: newBid.id,
        details: { tenderNumber: tender.tenderNumber, commitmentHash },
        ipAddress: req.ip,
      });

      return res.status(201).json({
        success: true,
        message: 'Sealed bid commitment submitted securely on-chain.',
        data: newBid,
      });
    } catch (err) {
      next(err);
    }
  }

  static async revealBid(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: tenderId } = req.params;
      const { bidAmountPaise, bidAmountRupees, nonce, blockchainTxHash } = req.body;
      const contractorId = req.user!.contractorId || 'contractor-apex-001';

      const amount = bidAmountPaise ? BigInt(bidAmountPaise) : inrToPaise(bidAmountRupees);
      if (amount <= 0n) {
        return res.status(400).json({ success: false, error: 'Revealed bid amount must be > 0.' });
      }

      const bids = dbStore.getBidsForTender(tenderId);
      const existingBid = bids.find((b) => b.contractorId === contractorId);

      if (!existingBid) {
        return res.status(404).json({ success: false, error: 'No sealed commitment found for this tender.' });
      }

      const updated = dbStore.updateBid(existingBid.id, {
        bidAmountPaise: amount,
        nonce,
        status: 'REVEALED',
        revealedAt: new Date(),
        blockchainTxHash: blockchainTxHash || existingBid.blockchainTxHash,
      });

      return res.json({
        success: true,
        message: 'Bid revealed successfully.',
        data: {
          ...updated,
          bidAmountPaise: updated.bidAmountPaise.toString(),
          bidAmountFormatted: formatPaiseToINR(updated.bidAmountPaise),
        },
      });
    } catch (err) {
      next(err);
    }
  }

  static async listBids(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: tenderId } = req.params;
      const bids = dbStore.getBidsForTender(tenderId);

      const formatted = bids.map((b) => ({
        ...b,
        bidAmountPaise: b.bidAmountPaise ? b.bidAmountPaise.toString() : undefined,
        bidAmountFormatted: b.bidAmountPaise ? formatPaiseToINR(b.bidAmountPaise) : 'Sealed',
      }));

      return res.json({
        success: true,
        data: formatted,
      });
    } catch (err) {
      next(err);
    }
  }

  static async awardTender(req: Request, res: Response, next: NextFunction) {
    try {
      const { id: tenderId } = req.params;
      const { contractorId, awardedAmountPaise, awardedAmountRupees, awardReason, blockchainTxHash } = req.body;

      const tender = dbStore.getTenderById(tenderId);
      if (!tender) {
        return res.status(404).json({ success: false, error: 'Tender not found.' });
      }

      const awardedAmount = awardedAmountPaise ? BigInt(awardedAmountPaise) : inrToPaise(awardedAmountRupees);

      // 1. Create TenderAward
      const award = dbStore.createAward({
        tenderId: tender.id,
        contractorId,
        awardedAmountPaise: awardedAmount,
        awardReason: awardReason || 'Lowest qualified bidder (L1) meeting all technical specifications.',
        blockchainTxHash,
      });

      // 2. Mark Tender as AWARDED
      dbStore.updateTender(tender.id, { status: 'AWARDED' });

      // 3. Mark Winning Bid as ACCEPTED and others as REJECTED
      const bids = dbStore.getBidsForTender(tender.id);
      for (const b of bids) {
        if (b.contractorId === contractorId) {
          dbStore.updateBid(b.id, { status: 'ACCEPTED' });
        } else {
          dbStore.updateBid(b.id, { status: 'REJECTED' });
        }
      }

      // 4. Automatically initialize the Project with the awarded contractor & budget
      const projectCode = `PRJ/2026/PWD/${Math.floor(100 + Math.random() * 900)}`;
      const project = dbStore.createProject({
        projectCode,
        tenderId: tender.id,
        contractorId,
        departmentId: tender.departmentId,
        title: tender.title,
        description: tender.description,
        totalBudgetPaise: awardedAmount,
        targetCompletionDate: new Date(Date.now() + 180 * 24 * 3600 * 1000), // 6 months
      });

      dbStore.createAuditLog({
        userId: req.user!.id,
        userRole: req.user!.role,
        action: 'TENDER_AWARDED',
        resourceType: 'Tender',
        resourceId: tender.id,
        details: {
          tenderNumber: tender.tenderNumber,
          contractorId,
          awardedAmount: formatPaiseToINR(awardedAmount),
          projectCode,
        },
        ipAddress: req.ip,
      });

      return res.status(201).json({
        success: true,
        message: 'Tender successfully awarded and public project initialized.',
        data: {
          award: {
            ...award,
            awardedAmountPaise: award.awardedAmountPaise.toString(),
            awardedAmountFormatted: formatPaiseToINR(award.awardedAmountPaise),
          },
          project,
        },
      });
    } catch (err) {
      next(err);
    }
  }
}
